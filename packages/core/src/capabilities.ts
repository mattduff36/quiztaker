import type { Capability } from './types.js';

const capabilityPolicy: Record<string, {
  effect: Capability['effect'];
  requiresConfirmation: boolean;
}> = {
  'start-browser': { effect: 'browser-state', requiresConfirmation: true },
  'fit-tab': { effect: 'browser-state', requiresConfirmation: true },
  'close-browser': { effect: 'browser-state', requiresConfirmation: true },
  'open-url': { effect: 'browser-state', requiresConfirmation: true },
  'cert-batch': { effect: 'course-state', requiresConfirmation: true },
  'class-batch': { effect: 'course-state', requiresConfirmation: true },
  'scorm-complete': { effect: 'course-state', requiresConfirmation: true },
  'container-batch': { effect: 'course-state', requiresConfirmation: true },
  'slickquiz-solve': { effect: 'course-state', requiresConfirmation: true },
  'quiz-learn': { effect: 'course-state', requiresConfirmation: true },
};

export const capabilities: readonly Capability[] = [
  capability('start-browser', 1, 'start-cdp-browser.js', 'Start CDP browser', 'Launch Chrome with loopback remote debugging.', 'low', false, 'cdp-connected', { card: true, refreshAfter: 'tabs' }),
  capability('list-tabs', 1, 'pw-list-tabs.js', 'List tabs', 'Refresh tabs in the attached browser.', 'none', false, 'process-exit', { card: true, refreshAfter: 'tabs' }),
  capability('fit-tab', 1, 'pw-fit-tab.js', 'Fit tab', 'Fit a selected tab to its browser window.', 'none', false, 'process-exit'),
  capability('cert-status', 1, 'pw-cert-status.js', 'Certification status', 'Read the current certification roster.', 'none', false, 'process-exit', { card: true, refreshAfter: 'cert' }),
  capability('cert-batch', 2, 'pw-cert-batch.js', 'Complete selected certification courses', 'Complete selected unfinished certification courses.', 'medium', true, 'cert-roster-successful', { card: true, picker: 'cert-courses', refreshAfter: 'cert', dryRunArgs: ['--dry'] }),
  capability('cert-dry-run', 1, 'pw-cert-batch.js', 'Dry-run certification', 'Show which certification courses would be attempted.', 'none', false, 'process-exit', { card: true, args: ['--dry'] }),
  capability('class-batch', 1, 'pw-class-batch.js', 'Complete selected class activities', 'Complete selected unfinished class activities.', 'medium', true, 'class-activity-completed', { picker: 'class-activities', refreshAfter: 'tabs', dryRunArgs: ['--dry'] }),
  capability('scorm-complete', 2, 'pw-scorm-complete.js', 'Complete active SCORM content', 'Set passed and score 100 through the available SCORM API.', 'medium', true, 'scorm-commit-and-status', { card: true, refreshAfter: 'cert', dryRunArgs: ['--dry'] }),
  capability('container-batch', 3, 'pw-container-batch.js', 'Complete container activities', 'Complete unfinished SCORM activities in the current container.', 'medium', true, 'container-activities-completed', { card: true, refreshAfter: 'cert', dryRunArgs: ['--dry'] }),
  capability('slickquiz-solve', 1, 'pw-slickquiz-solve.js', 'Solve SlickQuiz from embedded key', 'Use the embedded quiz answer key and verify completion.', 'high', true, 'quiz-result-passed', { dryRunArgs: ['--dry'] }),
  capability('learn-capture', 2, 'pw-learn-capture.js', 'Capture page for learning', 'Save a normalized page capture for later review.', 'none', false, 'capture-written', { card: true }),
  capability('tab-inspect', 1, 'pw-tab-inspect.js', 'Inspect tab', 'Capture a read-only screenshot and text dump.', 'none', false, 'capture-written'),
  capability('cdp-check', 1, 'pw-cdp-check.js', 'Check browser connection', 'Check whether the CDP browser is connected.', 'none', false, 'process-exit'),
  capability('detect', 2, 'pw-detect.js', 'Detect current learning context', 'Probe the selected tab and build a ranked plan.', 'none', false, 'process-exit'),
  capability('close-browser', 1, 'pw-close-browser.js', 'Close CDP browser', 'Close the attached automation browser.', 'low', false, 'process-exit'),
  capability('open-url', 1, 'pw-open-url.js', 'Open URL', 'Open an allowed URL in a new browser tab.', 'low', false, 'process-exit'),
  capability('course-pdf', 1, 'pw-course-pdf.js', 'Course PDFs', 'Find or read a PDF resource on the selected course page.', 'low', false, 'process-exit'),
  capability('quick-scrape', 1, 'pw-quick-scrape.js', 'Quick scrape', 'Record a course as you click through it.', 'low', false, 'capture-written'),
  capability('quiz-learn', 7, 'pw-learn-quiz.js', 'Learn this quiz', 'Read course material or take its quiz using the selected intent.', 'high', true, 'quiz-result-passed', { dryRunArgs: ['--dry'] }),
] as const;

export const safeActions = new Set([
  'probe',
  'click',
  'launch',
  'wait',
  'scroll',
  'scorm-complete',
  'answer-select',
  'exit',
  'verify',
  'capture',
]);

interface CapabilityOptions {
  args?: string[];
  dryRunArgs?: string[];
  card?: boolean;
  picker?: string;
  refreshAfter?: string;
}

function capability(
  id: string,
  version: number,
  script: string,
  label: string,
  description: string,
  risk: Capability['risk'],
  mutatesCourse: boolean,
  verifier: string,
  options: CapabilityOptions = {},
): Capability {
  const policy = capabilityPolicy[id] ?? { effect: 'observe' as const, requiresConfirmation: false };
  return { id, version, script, label, description, risk, mutatesCourse, verifier, ...policy, ...options };
}

export function capabilityManifest(): Array<{
  id: string;
  version: number;
  effect: Capability['effect'];
  requiresConfirmation: boolean;
}> {
  return capabilities.map((item) => ({
    id: item.id,
    version: item.version,
    effect: item.effect,
    requiresConfirmation: item.requiresConfirmation,
  }));
}

export function getCapability(id: string): Capability | null {
  return capabilities.find((item) => item.id === id) ?? null;
}

const linuxPilotCapabilities = new Set([
  'start-browser', 'close-browser', 'open-url', 'list-tabs', 'cdp-check',
  'detect', 'tab-inspect', 'learn-capture', 'quiz-learn', 'quick-scrape', 'course-pdf', 'cert-status', 'fit-tab',
]);

export function linuxPilotAllowsCapability(id: string, input?: Record<string, unknown>): boolean {
  return linuxPilotCapabilities.has(id)
    && (id !== 'quiz-learn' || (input?.mode === 'read' && (input.intent == null || input.intent === 'coordinate'))
      || (input?.mode === 'quiz' && input.assessmentApproved === true));
}

export function getCapabilityForRun(script: string, args: string[] = []): Capability | null {
  const matches = capabilities.filter((item) => item.script === script);
  return matches.find((item) => (
    item.args?.length === args.length &&
    item.args.every((arg, index) => arg === args[index])
  )) ?? matches.find((item) => !item.args) ?? null;
}

export function isMutatingRun(script: string, args: string[] = []): boolean {
  const capabilityValue = getCapabilityForRun(script, args);
  if (!capabilityValue) return false;
  if (capabilityValue.dryRunArgs?.every((arg) => args.includes(arg))) return false;
  return capabilityValue.mutatesCourse;
}
