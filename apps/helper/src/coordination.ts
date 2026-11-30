import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseLearnerAction, type LearnerAction, type LearnerMode, type LearnerSnapshot } from '@quiztaker/core';
import { sanitizeLogValue } from './terminal-ui.js';
import type { ControlPlaneClient } from './client.js';

interface Connection {
  id: string;
  expiresAt: number;
}

export type LearnerDecision = { action?: unknown; stop?: boolean; error?: string };

export async function askHostedCoordinator(
  client: ControlPlaneClient,
  jobId: string,
  snapshot: LearnerSnapshot,
  reason: string,
  mode: LearnerMode,
  cancelled: () => boolean,
  showExchange: (line: string) => void,
): Promise<LearnerAction | undefined> {
  const requestId = randomUUID();
  const binding = { jobId, requestId };
  const expiresAt = Date.now() + 70_000;
  // Share only visible course material and observation-bound identifiers.
  const controls = (items: LearnerSnapshot['buttons']) =>
    items?.slice(0, 120).map(({ id, name, kind }) => ({ id, name: name.slice(0, 180), kind }));
  const observation = sanitizeLogValue({
    mode, reason: reason.slice(0, 500), title: snapshot.title?.slice(0, 300),
    text: snapshot.text?.slice(0, 10_000),
    question: snapshot.question && { ...snapshot.question, stem: snapshot.question.stem.slice(0, 2_000) },
    buttons: controls(snapshot.buttons), choices: controls(snapshot.choices),
    fields: snapshot.fields?.slice(0, 30).map(({ id, name }) => ({ id, name: name.slice(0, 180) })),
    answerPageId: snapshot.answerPageId,
  });
  try {
    const state = await client.exchangeCoordination({ kind: 'request', ...binding, observation });
    if (!state.connected) return;
    showExchange('Vitriol sent a request to Codex.');
    while (Date.now() < expiresAt && !cancelled()) {
      const reply = await client.exchangeCoordination({ kind: 'poll', ...binding });
      if (!reply.connected) return;
      if (reply.action && !cancelled() && Date.now() < expiresAt) {
        const parsed = parseLearnerAction(reply.action, snapshot, { mode });
        if (!parsed.ok) return;
        showExchange(`Codex replied · ${describeReply(parsed.action, snapshot)}`);
        return parsed.action;
      }
      await delay(1_500);
    }
  } catch {
    showExchange('Codex coordination is unavailable.');
  } finally {
    await client.exchangeCoordination({ kind: 'close', ...binding }).catch(() => {});
  }
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

function describeReply(action: LearnerAction, snapshot: LearnerSnapshot): string {
  switch (action.action) {
    case 'click': return `Click ${snapshot.buttons?.find(button => button.id === action.targetId)?.name ?? 'the course control'}.`;
    case 'answer-select': return `Select ${snapshot.choices?.find(choice => choice.id === action.targetId)?.name ?? 'the answer'}.`;
    case 'answer-text': return 'Enter the answer in the observed course response field.';
    case 'answer-group': return `Set and verify ${action.answers.length} answers on the current page without navigation or submission.`;
    case 'select-tab': return 'Switch to the selected course tab.';
    case 'scroll': return `Scroll ${action.direction === 'up' ? 'up' : 'down'}.`;
    case 'find-text': return 'Find the requested text on the page.';
    case 'capture': return 'Capture the current course screen.';
    case 'verify': return 'Check the visible course result.';
    case 'wait': return 'Wait for the page to respond.';
    case 'ask-user': return action.question;
  }
}

/** Exchange one time-limited, observation-bound request with the active local Codex chat. */
export async function askCoordinator(
  home: string,
  jobId: string,
  snapshot: LearnerSnapshot,
  reason: string,
  timeoutMs = 70_000,
  cancelled?: () => boolean,
  showExchange?: (line: string) => void,
  mode: LearnerMode = 'quiz',
): Promise<LearnerAction | undefined> {
  const directory = join(home, 'coordination');
  const connection = await readJson(join(directory, 'connection.json')) as Connection | null;
  if (typeof connection?.id !== 'string' || !(connection.expiresAt > Date.now())) {
    showExchange?.('ChatGPT is not connected. Pausing on the current page; connect your active chat or choose Work independently.');
    return;
  }
  const id = randomUUID();
  const request = join(directory, `${id}.request.json`);
  const reply = join(directory, `${id}.reply.json`);
  const temporary = `${request}.tmp`;
  const expiresAt = Math.min(connection.expiresAt, Date.now() + timeoutMs);
  const { title, url, text, buttons, choices, fields, playback, tabs, outlines, question, imageIdentity, answerPageId, sourceExtraction } = snapshot;
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(temporary, JSON.stringify({
      id, connectionId: connection.id, expiresAt, jobId,
      reason: sanitizeLogValue(reason.slice(0, 500)),
      snapshot: sanitizeLogValue({ title, url, text, buttons, choices, fields, playback, tabs, outlines, question, imageIdentity, answerPageId, sourceExtraction }),
    }), { flag: 'wx' });
    await rename(temporary, request);
    showExchange?.(`Vitriol → ChatGPT · ${reason}`);
    while (Date.now() < expiresAt && !cancelled?.()) {
      const value = await readJson(reply) as { id?: string; connectionId?: string; action?: unknown } | null;
      if (value?.id === id && value.connectionId === connection.id && Date.now() < expiresAt && !cancelled?.()) {
        const checked = parseLearnerAction(value.action, snapshot, { mode });
        if (checked.ok) {
          showExchange?.(`ChatGPT → Vitriol · ${describeReply(checked.action, snapshot)}`);
          return checked.action;
        }
        await rm(reply, { force: true });
      }
      await delay(350);
    }
    if (!cancelled?.()) showExchange?.('ChatGPT coordination timed out or disconnected. Pausing on the current page; resume without restarting the attempt.');
  } finally {
    await Promise.allSettled([request, reply, temporary].map(path => rm(path, { force: true })));
  }
}

export async function coordinateDecision(
  decide: (snapshot: unknown) => Promise<LearnerDecision>,
  ask: (snapshot: LearnerSnapshot, reason: string) => Promise<LearnerAction | undefined>,
  snapshot: LearnerSnapshot & { blockedControl?: boolean; screenshotBlocked?: boolean; coordinationStart?: boolean; unchangedAction?: boolean },
): Promise<LearnerDecision> {
  const { blockedControl, screenshotBlocked, coordinationStart, unchangedAction, ...observation } = snapshot;
  if (unchangedAction === true) {
    const action = await ask(observation, 'Repeated actions left this question unchanged. Inspect the fresh question and controls and propose a different next step.');
    return {action:action ?? {action:'ask-user',question:'The page is unchanged and coordination is unavailable. Check the current question, then resume without restarting the attempt.',options:['Done, resume now']}};
  }
  if (screenshotBlocked === true) {
    const action = await ask(observation, 'Another screenshot would show the unchanged page. Can you identify the next step from the visible course controls?');
    return { action: action ?? { action: 'ask-user', question: 'Another screenshot would show the same page. Can you identify the next course step?' } };
  }
  if (blockedControl === true) {
    const action = await ask(observation, 'The previous course control did not respond as expected. Inspect the fresh observation and suggest a different next step.');
    return { action: action ?? { action: 'ask-user', question: 'A course control was blocked. Can you open the next page in the helper browser?' } };
  }
  const decision = await decide(observation);
  if (!decision.stop && (coordinationStart === true || (decision.action as { action?: string } | undefined)?.action === 'ask-user')) {
    const question = (decision.action as { question?: string } | undefined)?.question;
    const action = await ask(observation, typeof question === 'string' ? question : 'Review the starting page and propose the next course step.');
    return { action: action ?? {action:'ask-user',question:'Codex is not connected or did not respond. Connect your active Codex chat, then resume from this page, or choose Work independently.'} };
  }
  return decision;
}
