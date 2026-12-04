import { StringDecoder } from 'node:string_decoder';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  capabilities,
  linuxPilotAllowsCapability,
  parseLearnerMode,
  normalizeProcessExitCode,
  resolveScriptArgs,
  resultEnvelope,
  verifyJob,
  type JobEnvelope,
  type JobEventInput,
} from '@quiztaker/core';
import { readBrowserSession } from './browser-session.js';
import { closeOwnedBrowser, ensureBrowser, killTree } from './browser-supervisor.js';
import { ensureHelperDirectories, getAutomationRoot, getHelperHome } from './config.js';
import { structuredResult } from './results.js';
import { rememberOutbox } from './outbox.js';

const MAX_CAPTURED_OUTPUT_CHARS = 10 * 1024 * 1024;

export interface RunningJob {
  child: ChildProcessWithoutNullStreams | null;
  completion: Promise<{ code: number | null; output: string }>;
  cancel: () => void;
}

export interface JobHooks {
  proposeLearnerStep?: (snapshot: unknown) => Promise<{ action?: unknown; stop?: boolean; error?: string }>;
  isCancellationRequested?: () => Promise<boolean>;
  onProgress?: (message: string) => void;
}

export function startJob(
  envelope: JobEnvelope,
  helperId: string,
  deviceSecret: string,
  sendEvent: (event: JobEventInput) => Promise<void>,
  hooks: JobHooks = {},
): RunningJob {
  if (envelope.payload.helperId !== helperId) throw new Error('Job targets another helper.');
  if (!verifyJob(envelope, deviceSecret)) throw new Error('Job signature or capability is invalid.');
  if (hasCompletedNonce(envelope.payload.nonce, envelope.payload.jobId)) {
    throw new Error('Job nonce has already been used.');
  }
  if (process.platform === 'linux' && !linuxPilotAllowsCapability(envelope.payload.capabilityId, envelope.payload.input)) {
    rememberNonce(envelope.payload.nonce, envelope.payload.jobId, true);
    const completion = sendEvent({ sequence: 1, event: 'failed', occurredAt: new Date().toISOString(), data: { error: 'This operation is outside the Linux pilot read-only policy.' } })
      .then(() => ({ code: 1, output: '' }));
    return { child: null, completion, cancel: () => undefined };
  }
  rememberNonce(envelope.payload.nonce, envelope.payload.jobId, false);

  const capability = capabilities.find((item) => (
    item.id === envelope.payload.capabilityId &&
    item.version === envelope.payload.capabilityVersion &&
    item.script === envelope.payload.script
  ));
  if (!capability) throw new Error('Job capability is not in the local whitelist.');

  const scriptPath = resolve(getAutomationRoot(), envelope.payload.script);
  if (!['start-browser', 'close-browser'].includes(capability.id) && !existsSync(scriptPath)) {
    throw new Error(`Executor is missing: ${capability.script}`);
  }
  ensureHelperDirectories();

  let sequence = 0;
  let output = '';
  let isOutputTruncated = false;
  let isCancelled = false;
  let eventQueue = Promise.resolve();
  let deliveryDeferred = false;
  const emit = (event: JobEventInput['event'], data: Record<string, unknown>) => {
    sequence += 1;
    const input = { sequence, event, data, occurredAt: new Date().toISOString() };
    eventQueue = eventQueue.then(async () => {
      let announceDeferred = false;
      if (!deliveryDeferred) {
        try { await sendEvent(input); return; }
        catch { deliveryDeferred = true; announceDeferred = true; }
      }
      // One failed bounded delivery defers this job's remaining events rather
      // than repeatedly blocking completion or rejecting a void callback.
      try {
        rememberOutbox(envelope.payload.jobId, input);
        if (announceDeferred) console.warn('Job reporting is unavailable. Events are saved in the local outbox for retry.');
      }
      catch { console.error('Could not save a pending job event to the local outbox.'); }
    });
    return eventQueue;
  };

  if (capability.id === 'start-browser' || capability.id === 'close-browser') {
    return runBrowserJob(capability.id, emit, envelope.payload.nonce, envelope.payload.jobId);
  }

  let scriptArgs = envelope.payload.args;
  try {
    scriptArgs = resolveScriptArgs(capability.id, envelope.payload.args, readBrowserSession());
  } catch (error) {
    void emit('failed', { error: error instanceof Error ? error.message : 'Browser target is stale' });
    rememberNonce(envelope.payload.nonce, envelope.payload.jobId, true);
    return {
      child: null,
      completion: Promise.resolve({ code: 1, output: '' }),
      cancel: () => undefined,
    };
  }

  if (capability.id === 'quiz-learn' && !hooks.proposeLearnerStep) {
    void emit('failed', { error: 'Quiz learner bridge is not available' });
    rememberNonce(envelope.payload.nonce, envelope.payload.jobId, true);
    return {
      child: null,
      completion: Promise.resolve({ code: 1, output: '' }),
      cancel: () => undefined,
    };
  }

  const targetArgument = envelope.payload.args.indexOf('--target');
  const selectedTab = targetArgument >= 0
    ? readBrowserSession()?.tabs.find(tab => tab.targetId === envelope.payload.args[targetArgument + 1]) : undefined;
  const selectedCapture = ['quick-scrape','quiz-learn','course-pdf'].includes(capability.id) ? selectedTab : undefined;
  if (capability.id === 'course-pdf' && (!selectedCapture?.cdpTargetId || !selectedCapture.url)) throw new Error('Select an open course tab.');
  const isolatedBatch = process.platform === 'linux' && capability.id === 'quiz-learn' && Boolean(envelope.payload.input?.batch);
  if (capability.id === 'quick-scrape' && !selectedCapture?.url) throw new Error('The selected course tab is no longer available.');
  const child = spawn(process.env.QUIZTAKER_NODE_PATH || process.execPath, [
    scriptPath,
    ...scriptArgs,
  ], {
    cwd: getAutomationRoot(),
    windowsHide: false,
    detached: isolatedBatch,
    env: {
      ...process.env,
      VITRIOL_CDP_TARGET_ID: selectedTab?.cdpTargetId || '',
      VITRIOL_CAPTURE_TARGET: selectedCapture?.url || '',
      VITRIOL_LEARNER_MODE: capability.id === 'quiz-learn' ? parseLearnerMode(envelope.payload.input?.mode) : 'read',
      VITRIOL_SELECTED_BATCH: capability.id === 'quiz-learn' && envelope.payload.input?.batch
        ? JSON.stringify({...envelope.payload.input.batch as object, assessmentApproved: envelope.payload.input.assessmentApproved === true}) : '',
      VITRIOL_BATCH_CHILD: '',
      VITRIOL_FAST_QUIZ: process.platform === 'linux' && capability.id === 'quiz-learn' && envelope.payload.input?.mode === 'quiz' ? '1' : '',
      VITRIOL_COORDINATE: capability.id === 'quiz-learn' && envelope.payload.input?.intent === 'coordinate' ? '1' : '',
      VITRIOL_LEARNER_INTENT: capability.id === 'quiz-learn' ? String(envelope.payload.input?.intent || '') : '',
      VITRIOL_LEARNER_CONVERSATION: capability.id === 'quiz-learn' ? String(envelope.payload.input?.conversationId || '') : '',
      VITRIOL_LEARNER_GUIDANCE: capability.id === 'quiz-learn' ? String(envelope.payload.input?.guidance || '') : '',
      QUIZTAKER_HOME: getHelperHome(),
      CDP_PROFILE_DIR: join(getHelperHome(), 'chrome-profile'),
      SABA_ATTEMPT_DIR: join(getHelperHome(), 'data', 'attempts'),
      SABA_KNOWLEDGE_DIR: join(getHelperHome(), 'data', 'knowledge'),
      SABA_ATTEMPT_ID: envelope.payload.attemptId,
      SABA_CAPABILITY_ID: envelope.payload.capabilityId,
      SABA_CAPABILITY_VERSION: String(envelope.payload.capabilityVersion),
      SABA_FINGERPRINT: envelope.payload.fingerprint || '',
    },
  });

  if (capability.id === 'quiz-learn' && hooks.proposeLearnerStep) {
    attachLearnerBridge(child, hooks.proposeLearnerStep, hooks.isCancellationRequested);
  }

  void emit('accepted', { script: capability.script, args: envelope.payload.args });
  void emit('started', { pid: child.pid });
  // Full transcripts stay on disk. Keep a bounded tail for course memory and
  // stream status separately so rapid slides cannot flood the helper outbox.
  const decoder = new StringDecoder('utf8');
  const capturedPages: string[] = [];
  let pendingLine = '';
  let recordingResult = '';
  let coursePdfOutput = '';
  let capturedCount = 0;
  function readRecordingLines(chunk: string) {
    pendingLine += chunk;
    const lines = pendingLine.split('\n');
    pendingLine = (lines.pop() || '').slice(-32000);
    for (const line of lines) {
      if (line.startsWith('QUICK_SCRAPE_PAGE ')) {
        capturedCount++;
        capturedPages.push(line.slice(0,32000));
        if (capturedPages.length > 64) capturedPages.shift();
        if (capturedCount === 1 || capturedCount % 10 === 0) void emit('stdout',{text:`Recorded ${capturedCount} page observations.\n`});
      } else if (line.startsWith('QUICK_SCRAPE_RESULT ')) {
        recordingResult = line.slice(0,4096);
      } else if (line.startsWith('QUICK_SCRAPE_READY ')) {
        void emit('stdout',{text:line.slice(0,2048)+'\n'});
      }
    }
  }
  const completion = new Promise<{ code: number | null; output: string }>((resolvePromise, reject) => {
    function reportOutput(text: string) {
      if (!text) return;
      ({ output, isOutputTruncated } = appendOutput(output, text, isOutputTruncated));
      void emit('stdout', { text });
    }
    function readLearnerOutput(chunk: string) {
      const lines = (pendingLine + chunk).split('\n');
      pendingLine = lines.pop() || '';
      for (const line of lines) if (!line.startsWith('LEARNER_SNAPSHOT ')) {
        if(line.startsWith('LEARNER_PROGRESS ')) {
          try {
            const message=JSON.parse(line.slice('LEARNER_PROGRESS '.length)).message;
            if(typeof message==='string' && message.trim() && message.length<=240 && !/[\r\n\x00-\x1f]/.test(message)) hooks.onProgress?.(message);
          } catch { /* A malformed progress message never interrupts the job. */ }
        }
        reportOutput(`${line}\n`);
      }
    }
    child.stdout.on('data', (value: Buffer) => {
      if (capability.id === 'course-pdf') {
        if (coursePdfOutput.length < 1_500_000) coursePdfOutput += decoder.write(value);
        return;
      }
      if (capability.id === 'quick-scrape') { readRecordingLines(decoder.write(value)); return; }
      if (capability.id === 'quiz-learn') { readLearnerOutput(decoder.write(value)); return; }
      reportOutput(value.toString());
    });
    child.stderr.on('data', (value: Buffer) => {
      const text = value.toString();
      ({ output, isOutputTruncated } = appendOutput(output, text, isOutputTruncated));
      void emit('stderr', { text });
    });
    child.on('error', (error) => {
      void emit('failed', { error: error.message });
      reject(error);
    });
    child.on('close', (rawCode) => {
      if (capability.id === 'quiz-learn') readLearnerOutput(decoder.end() + '\n');
      if (capability.id === 'quick-scrape') {
        readRecordingLines(decoder.end() + '\n');
        output = [output.slice(-8000), ...capturedPages, recordingResult].join('\n');
      }
      const code = normalizeProcessExitCode(rawCode);
      if (code !== rawCode) {
        const text = `Executor exited with Windows status 0x${Number(rawCode).toString(16).toUpperCase()} (${rawCode}; signed ${code}).\n`;
        ({ output, isOutputTruncated } = appendOutput(output, text, isOutputTruncated));
        void emit('stderr', {text});
      }
      const event = isCancelled ? 'cancelled' : code === 0 ? 'completed' : 'failed';
      const result = structuredResult(capability.id, capability.id === 'course-pdf' ? coursePdfOutput + decoder.end() : output, code);
      const data = isCancelled
        ? { requestedAt: new Date().toISOString(), code, output, result, ...(code !== rawCode ? {rawCode} : {}) }
        : { code, output, result, ...(code !== rawCode ? {rawCode} : {}) };
      rememberNonce(envelope.payload.nonce, envelope.payload.jobId, true);
      void emit(event, data).finally(() => resolvePromise({ code, output }));
    });
  });

  return {
    child,
    completion,
    cancel: () => {
      if (isCancelled || child.exitCode !== null) return;
      if (capability.id === 'quick-scrape' && child.stdin.writable) {
        // Finish the recording before the helper reports its terminal result.
        if (child.stdin.writableEnded) return;
        child.stdin.on('error', () => {});
        child.stdin.end('finish\n');
        const deadline = setTimeout(() => { if (child.exitCode === null && child.pid) killTree(child.pid); }, 12_000);
        deadline.unref();
        child.once('close', () => clearTimeout(deadline));
        return;
      }
      isCancelled = true;
      if (child.pid && isolatedBatch) {
        try { process.kill(-child.pid, 'SIGTERM'); }
        catch { /* The isolated batch has already exited. */ }
      } else if (child.pid) killTree(child.pid);
      child.kill();
    },
  };
}

function attachLearnerBridge(
  child: ChildProcessWithoutNullStreams,
  propose: (snapshot: unknown) => Promise<{ action?: unknown; stop?: boolean; error?: string }>,
  isCancellationRequested?: () => Promise<boolean>,
): void {
  let buffer = '';
  const decoder = new StringDecoder('utf8');
  child.stdout.on('data', (value: Buffer) => {
    buffer += decoder.write(value);
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('LEARNER_SNAPSHOT ')) void answerSnapshot(line.slice('LEARNER_SNAPSHOT '.length));
      newline = buffer.indexOf('\n');
    }
  });

  async function answerSnapshot(json: string): Promise<void> {
    try {
      if (await isCancellationRequested?.()) {
        writeLearnerLine(child, 'LEARNER_STOP cancelled');
        return;
      }
      const decision = await propose(JSON.parse(json) as unknown);
      // The operator may pause/finish while the hosted model is answering.
      if (await isCancellationRequested?.()) {
        writeLearnerLine(child, 'LEARNER_STOP cancelled');
        return;
      }
      if (!decision.action || decision.stop) {
        writeLearnerLine(child, `LEARNER_STOP ${oneLine(decision.error || 'stopped')}`);
        return;
      }
      writeLearnerLine(child, `LEARNER_ACTION ${JSON.stringify(decision.action)}`);
    } catch (error) {
      writeLearnerLine(child, `LEARNER_STOP ${oneLine(error instanceof Error ? error.message : 'proposal failed')}`);
    }
  }
}

function writeLearnerLine(child: ChildProcessWithoutNullStreams, line: string): void {
  if (!child.stdin.writable) return;
  child.stdin.write(`${line}\n`);
}

function oneLine(value: string): string {
  return value.replace(/[\r\n]/g, ' ').slice(0, 300);
}

function appendOutput(output: string, text: string, isTruncated: boolean) {
  if (isTruncated) return { output, isOutputTruncated: true };
  const remaining = MAX_CAPTURED_OUTPUT_CHARS - output.length;
  if (text.length <= remaining) return { output: output + text, isOutputTruncated: false };
  return {
    output: `${output}${text.slice(0, Math.max(0, remaining))}\n[output truncated]\n`,
    isOutputTruncated: true,
  };
}

function runBrowserJob(
  capabilityId: string,
  emit: (event: JobEventInput['event'], data: Record<string, unknown>) => Promise<void>,
  nonce: string,
  jobId: string,
): RunningJob {
  const completion = (async () => {
    await emit('accepted', { script: capabilityId === 'start-browser' ? 'start-cdp-browser.js' : 'pw-close-browser.js', args: [] });
    const value = capabilityId === 'start-browser' ? await ensureBrowser() : await closeOwnedBrowser();
    const code = ('connected' in value ? value.connected : value.closed) ? 0 : 1;
    const output = JSON.stringify(value);
    const session = readBrowserSession();
    const result = resultEnvelope(capabilityId, code === 0, {
      ...value,
      ...(session ? { browserSession: { ...session, cdpConnected: capabilityId === 'start-browser' && code === 0 } } : {}),
    });
    rememberNonce(nonce, jobId, true);
    await emit(code === 0 ? 'completed' : 'failed', { code, output, result });
    return { code, output };
  })();
  return { child: null, completion, cancel: () => undefined };
}

function nonceFile(): string {
  return join(getHelperHome(), 'used-job-nonces.jsonl');
}

function hasCompletedNonce(nonce: string, jobId: string): boolean {
  return readNonces().some((item) => item.nonce === nonce && (item.jobId !== jobId || item.terminal));
}

function rememberNonce(nonce: string, jobId: string, terminal: boolean): void {
  ensureHelperDirectories();
  const entries = readNonces().filter((item) => item.nonce !== nonce);
  entries.push({ nonce, jobId, terminal });
  writeNonceFile(entries);
}

function readNonces(): Array<{ nonce: string; jobId: string; terminal: boolean }> {
  try {
    return readFileSync(nonceFile(), 'utf8').split('\n').filter(Boolean).map((line) => {
      if (line.startsWith('{')) return JSON.parse(line) as { nonce: string; jobId: string; terminal: boolean };
      return { nonce: line.trim(), jobId: '', terminal: true };
    });
  } catch {
    return [];
  }
}

function writeNonceFile(entries: Array<{ nonce: string; jobId: string; terminal: boolean }>): void {
  writeFileSync(nonceFile(), entries.map((entry) => JSON.stringify(entry)).join('\n') + (entries.length ? '\n' : ''));
}
