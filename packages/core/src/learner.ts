import { getCapability } from './capabilities.js';

export const LEARNER_MAX_STEPS = 80;
export type LearnerMode = 'read' | 'quiz';
export type LearnerIntent = 'read-and-assess' | 'coordinate';
export interface LearnerPolicy { mode: LearnerMode; intent?: LearnerIntent }

export const learnerActions = new Set([
  'click',
  'answer-select',
  'answer-text',
  'answer-group',
  'scroll',
  'find-text',
  'wait',
  'capture',
  'verify',
  'ask-user',
  'select-tab',
]);

const deniedLearnerActions = new Set(['exit', 'submit', 'launch', 'scorm-complete']);
const submitLabel = /\b(submit|finish|end test|end quiz|grade)\b/i;
const navigationLabel = /^(next(?: page| slide)?[ »›→]*|continue|back|previous(?: page| slide)?|ok|close|start(?: course| module)?|begin|launch(?: course| module)?|resume|menu|home|contents)$/i;
const assessmentStartLabel = /\b(?:(?:start|begin|launch|take|attempt)(?:\s+the)?\s+(?:test|quiz|assessment|exam)|reattempt|retake|retry)\b/i;
const openTopicLabel = /^Open topic: .{1,140}$/;
const courseInteractionLabel = /^Course interaction: \d+_\d+_click_?\d+$/;
const coursePlayerLabel = /^Course player: (?:Exit|Confirm exit|Cancel exit)$/;

export interface LearnerControl {
  id: string;
  name: string;
  kind?: 'content' | 'navigation' | 'quiz-navigation' | 'submission';
  checked?: boolean;
  selection?: { value: string; answered: boolean };
  groupId?: string;
  answerKind?: 'radio' | 'checkbox';
}

export interface LearnerSnapshot {
  title?: string;
  url?: string;
  text?: string;
  choices?: LearnerControl[];
  fields?: Array<LearnerControl & {value?:string}>;
  playback?: {provider: 'brainshark'; identity: string; slide: number | null; completed: boolean; requirements: {requiredAudio: number | null; requiredSlides: number | null; audioPercent: number | null; durationSeconds: number | null} | null};
  buttons?: LearnerControl[];
  tabs?: Array<{id: string; name: string; url: string}>;
  /** Operator resume note. At most 2000 characters. */
  guidance?: string;
  /** Bounded current-course JPEG; quiz mode captures each fresh question. */
  image?: string;
  question?: { id: string; number: number; total: number; stem: string };
  imageIdentity?: { id: string; questionId?: string };
  answerPageId?: string;
  sourceMaterials?: Array<{ title: string; url: string; text: string }>;
  sourceExtraction?: string;
  sourcePublication?: string;
  /** Observed course headings; inventory is not evidence of reading. */
  outlines?: Array<{ url: string; title: string; topics: string[] }>;
}

export type LearnerAction =
  | { action: 'click'; targetId: string }
  | { action: 'answer-select'; targetId: string }
  | { action: 'answer-text'; targetId: string; text: string }
  | { action: 'answer-group'; pageId: string; answers: Array<{ targetId: string; checked: boolean } | { targetId: string; text: string }> }
  | { action: 'select-tab'; targetId: string }
  | { action: 'scroll'; direction?: 'up' | 'down' }
  | { action: 'find-text'; text: string }
  | { action: 'wait'; ms: number }
  | { action: 'capture' }
  | { action: 'verify' }
  | { action: 'ask-user'; question: string; options?: string[] };

export function parseLearnerMode(value: unknown): LearnerMode {
  if (value == null) return 'read';
  if (value !== 'read' && value !== 'quiz') throw new Error('Learner mode is invalid');
  return value;
}
export function parseLearnerIntent(value: unknown, mode: LearnerMode): LearnerIntent | undefined {
  if (value == null) return undefined;
  if (value !== 'coordinate' && (value !== 'read-and-assess' || mode !== 'quiz')) throw new Error('Learner intent is invalid for this mode');
  return value;
}

export function learnerConstraints(mode: LearnerMode = 'read', value?: unknown) {
  const intent = parseLearnerIntent(value, mode);
  return { mode, ...(intent ? { intent } : {}), maxSteps: LEARNER_MAX_STEPS, submissionAuthorized: mode === 'quiz', allowedActions: [...learnerActions] };
}
/** Trust only stored plan input and server-derived constraints, never page fields. */
export function storedLearnerPolicy(input: { mode?: unknown; intent?: unknown } | null, constraints: { mode?: unknown; intent?: unknown; submissionAuthorized?: unknown } | null): LearnerPolicy {
  const mode = parseLearnerMode(input?.mode);
  if (mode === 'quiz' && (constraints?.mode !== 'quiz' || constraints.submissionAuthorized !== true)) throw new Error('Quiz submission is not authorized by this plan');
  if (mode === 'read' && constraints?.submissionAuthorized === true) throw new Error('Learner plan mode does not match');
  const intent = parseLearnerIntent(input?.intent, mode);
  if (intent !== (constraints?.intent ?? undefined)) throw new Error('Learner plan intent does not match');
  return intent ? { mode, intent } : { mode };
}
const unsafeLabel = /\b(log\s*out|sign\s*out|sign\s*in|log\s*in|password|account|payment|purchase|buy|delete|remove|unsubscribe|exit|close browser)\b/i;
const courseExitLabel = /^(?:close\s+(?:module|player)|exit(?:\s+(?:course|module|and\s+finish))?)$/i;
export function learnerControlAllowed(target: LearnerControl, policy: LearnerPolicy = { mode: 'read' }): boolean {
  const label = target.name.trim();
  // These IDs are assigned only to observed Saba matching controls/options.
  // Repair answer text can legitimately contain words such as "Remove".
  if (/^m\d+$/.test(target.id) && target.kind === 'quiz-navigation') return Boolean(label) && policy.mode === 'quiz';
  if (coursePlayerLabel.test(label) && target.kind === 'content') return true;
  if (!label || unsafeLabel.test(label) || courseExitLabel.test(label)) return false;
  if (assessmentStartLabel.test(label)) return policy.mode === 'quiz';
  if (target.kind === 'submission' || submitLabel.test(label)) return policy.mode === 'quiz';
  if (target.kind === 'quiz-navigation') return policy.mode === 'quiz';
  return target.kind === 'content' || target.kind === 'navigation' || navigationLabel.test(label) || openTopicLabel.test(label) || courseInteractionLabel.test(label);
}

export function confirmShortcutAllowed(capabilityId: string): boolean {
  const capability = getCapability(capabilityId);
  return Boolean(capability && !capability.mutatesCourse);
}

export function learnerOfferedFor(detected: string | null | undefined, mode: LearnerMode = 'read'): boolean {
  return ['unknown', 'document-wbt', 'none', 'csod-curriculum', 'csod-learning', 'scorm-player', 'container', 'slickquiz-exam', 'class-detail', 'cert-landing'].includes(detected ?? '') || (mode === 'quiz' && detected === 'server-assessment');
}

export function parseLearnerAction(
  value: unknown,
  snapshot: LearnerSnapshot,
  policy: LearnerPolicy = { mode: 'read' },
): { ok: true; action: LearnerAction } | { ok: false; error: string } {
  if (!value || typeof value !== 'object') return { ok: false, error: 'Learner action is missing' };
  const record = normalizeLearnerActionRecord(value as Record<string, unknown>);
  const name = typeof record.action === 'string' ? record.action : '';
  if (deniedLearnerActions.has(name) || !learnerActions.has(name)) {
    return { ok: false, error: 'Learner action is not allowed' };
  }
  if (name === 'answer-group') {
    if (policy.mode !== 'quiz' || !snapshot.answerPageId || !/^[a-f0-9]{64}$/.test(snapshot.answerPageId) || record.pageId !== snapshot.answerPageId
      || !Array.isArray(record.answers) || record.answers.length < 1 || record.answers.length > 8) {
      return { ok: false, error: 'Grouped answers require quiz mode, the current answerPageId and 1 to 8 observed answers' };
    }
    const answers: Extract<LearnerAction, {action:'answer-group'}>['answers'] = [];
    const seen = new Set<string>(), radios = new Set<string>();
    for (const item of record.answers) {
      if (!item || typeof item !== 'object') return {ok:false,error:'Grouped answer is invalid'};
      const entry = item as Record<string, unknown>, id = entry.targetId;
      if (typeof id !== 'string' || seen.has(id)) return {ok:false,error:'Grouped answer targets must be unique'};
      seen.add(id);
      const choice = snapshot.choices?.find(control => control.id === id);
      const field = snapshot.fields?.find(control => control.id === id);
      if (choice && typeof entry.checked === 'boolean' && entry.text == null && choice.answerKind && choice.groupId) {
        if (choice.answerKind === 'radio' && (!entry.checked || radios.has(choice.groupId))) return {ok:false,error:'Select only one answer per radio question'};
        if (choice.answerKind === 'radio') radios.add(choice.groupId);
        answers.push({targetId:id,checked:entry.checked});
      } else if (field && entry.checked == null && typeof entry.text === 'string' && entry.text.trim() && entry.text.length <= 2000) {
        answers.push({targetId:id,text:entry.text});
      } else return {ok:false,error:'Grouped answers must use observed answer controls, never navigation or submission'};
    }
    return {ok:true,action:{action:'answer-group',pageId:snapshot.answerPageId,answers}};
  }
  if (name === 'select-tab') {
    const targetId = typeof record.targetId === 'string' ? record.targetId : '';
    const tab = snapshot.tabs?.find(item => item.id === targetId);
    if (!/^t\d{1,3}$/.test(targetId) || !tab || unsafeLabel.test(tab.name)) return {ok:false,error:'Learner tab is not on the page'};
    try {
      const current = new URL(snapshot.url || '');
      const target = new URL(tab.url);
      if (!/^https?:$/.test(current.protocol) || current.origin !== target.origin) throw new Error();
    } catch { return {ok:false,error:'Learner tab must belong to the same course website'}; }
    return {ok:true,action:{action:'select-tab',targetId}};
  }
  if (name === 'click' || name === 'answer-select') {
    const targetId = typeof record.targetId === 'string' ? record.targetId : '';
    if (!/^[a-z]\d{1,3}$/.test(targetId)) return { ok: false, error: 'Learner target is invalid' };
    const pool = name === 'click' ? snapshot.buttons : snapshot.choices;
    const target = (pool ?? []).find((item) => item.id === targetId);
    if (!target) return { ok: false, error: 'Learner target is not on the page' };
    if (name === 'click' && !learnerControlAllowed(target, policy)) return { ok: false, error: 'Learner cannot submit the quiz or use this control in the selected mode' };
    if (name === 'answer-select' && target.checked === true) return {ok:false,error:'This answer is already selected. Inspect checked states and choose Next or a different answer.'};
    const radios = (snapshot.choices ?? []).filter(choice => /^c\d+$/.test(choice.id));
    if (name === 'click' && policy.mode === 'quiz' && /^(?:(?:go to )?next(?: question| page| slide)?[ »›→]*|submit|finish|end test)$/i.test(target.name.trim())
      && snapshot.buttons?.some(control => control.selection?.answered === false)) {
      return {ok:false,error:'Select a value for every matching field before continuing.'};
    }
    if (name === 'click' && policy.mode === 'quiz' && /^(?:go to )?next(?: question| page| slide)?[ »›→]*$/i.test(target.name.trim())
      && /\bQuestion\s+\d+\s+of\s+\d+\b/i.test(snapshot.text ?? '') && radios.length > 0 && radios.every(choice => choice.checked === false)) {
      return {ok:false,error:'Select an answer on this question before choosing Next.'};
    }
    return { ok: true, action: { action: name, targetId } };
  }
  if (name === 'answer-text') {
    const targetId = typeof record.targetId === 'string' ? record.targetId : '';
    const text = typeof record.text === 'string' ? record.text : '';
    if (policy.mode !== 'quiz' || !/^f\d{1,3}$/.test(targetId) || !snapshot.fields?.some(field=>field.id===targetId)
      || !text.trim() || text.length>2000) return {ok:false,error:'Written answers require an observed response field in quiz mode'};
    return {ok:true,action:{action:'answer-text',targetId,text}};
  }
  if (name === 'ask-user') return parseAskUser(record);
  if (name === 'wait') {
    const requested = typeof record.ms === 'number' && Number.isFinite(record.ms) ? record.ms : 500;
    return { ok: true, action: { action: 'wait', ms: Math.max(0, Math.min(1000, Math.floor(requested))) } };
  }
  if (name === 'verify') return { ok: true, action: { action: 'verify' } };
  if (name === 'scroll') {
    if (record.direction != null && record.direction !== 'up' && record.direction !== 'down') return {ok:false,error:'Scroll direction must be up or down'};
    return {ok:true,action:{action:'scroll',...(record.direction ? {direction:record.direction as 'up' | 'down'} : {})}};
  }
  if (name === 'find-text') {
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    if (!text || text.length > 160) return {ok:false,error:'Find text must contain 1 to 160 characters'};
    return {ok:true,action:{action:'find-text',text}};
  }
  if (name === 'capture') return {ok:true,action:{action:'capture'}};
  return { ok: false, error: 'Learner action is not allowed' };
}

export function decideLearnerStep(
  modelText: string,
  snapshot: LearnerSnapshot,
  policy: LearnerPolicy = { mode: 'read' },
): { ok: true; action: LearnerAction } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJson(modelText));
  } catch {
    return { ok: false, error: 'Learner response was not JSON' };
  }
  return parseLearnerAction(parsed, snapshot, policy);
}

function normalizeLearnerActionRecord(record: Record<string, unknown>): Record<string, unknown> {
  const wrapped = record.action;
  if (!wrapped || typeof wrapped !== 'object' || Array.isArray(wrapped)) return record;
  const inner = wrapped as Record<string, unknown>;
  if (typeof inner.action !== 'string') return record;
  const siblings = { ...record };
  delete siblings.action;
  return { ...siblings, ...inner };
}

function parseAskUser(
  record: Record<string, unknown>,
): { ok: true; action: LearnerAction } | { ok: false; error: string } {
  const question = typeof record.question === 'string' ? record.question.trim() : '';
  if (!question || question.length > 500) return { ok: false, error: 'Learner question is invalid' };
  const action: Extract<LearnerAction, { action: 'ask-user' }> = { action: 'ask-user', question };
  if (record.options == null) return { ok: true, action };
  if (!Array.isArray(record.options) || record.options.length > 3) {
    return { ok: false, error: 'Learner question options are invalid' };
  }
  const options: string[] = [];
  for (const option of record.options) {
    if (typeof option !== 'string') return { ok: false, error: 'Learner question options are invalid' };
    const text = option.trim();
    if (!text || text.length > 120) return { ok: false, error: 'Learner question options are invalid' };
    options.push(text);
  }
  if (options.length) action.options = options;
  return { ok: true, action };
}

function extractJson(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) return trimmed;
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('Learner response was not JSON');
  return trimmed.slice(start, end + 1);
}
