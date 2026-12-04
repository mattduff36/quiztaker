import type { RunOutcome } from './types.js';
import { getCapabilityForRun } from './capabilities.js';

interface StructuredFailure {
  title: string;
  reason: string;
  artifact?: string;
  evidence?: string[];
}

interface AutomationResult {
  completed: number;
  total: number;
  failures?: StructuredFailure[];
}

export function parseAutomationResult(output = ''): AutomationResult | null {
  const matches = [...String(output).matchAll(/^AUTOMATION_RESULT\s+(.+)$/gm)];
  const value = matches.at(-1)?.[1];
  if (!value) return null;
  try {
    return JSON.parse(value) as AutomationResult;
  } catch {
    return null;
  }
}

export function classifyOutcome(input: {
  script: string;
  code: number | null;
  output?: string;
}): RunOutcome {
  const text = String(input.output ?? '');
  const structured = parseAutomationResult(text);
  const capture = text.match(/"dir"\s*:\s*"([^"]+)"/i)?.[1]?.replace(/\\\\/g, '/');
  const artifacts = [
    ...(capture ? [capture] : []),
    ...(structured?.failures ?? []).flatMap((failure) => failure.artifact ? [failure.artifact] : []),
  ];

  if (input.script === 'pw-learn-quiz.js' && structured?.failures?.some((failure) => failure.reason === 'needs-user-input')) {
    try {
      const marker = [...text.matchAll(/^LEARNER_QUESTION (.+)$/gm)].at(-1)?.[1];
      const question = marker ? JSON.parse(marker) : null;
      if (typeof question?.question === 'string' && question.question.trim() && question.question.length <= 500) {
        return { outcome: 'partial', verified: false, status: 'needs-user-input', artifacts };
      }
    } catch { /* Invalid question evidence remains a failed run. */ }
  }

  if (input.code !== 0) {
    const signature = text.match(/SCORM API not found|no-api|no-player-tab|button-not-found|TimeoutError|ECONNREFUSED/i)?.[0]
      ?? `exit-${input.code}`;
    return {
      outcome: 'failure',
      verified: false,
      status: `exit ${input.code}`,
      failureSignature: signature.toLowerCase(),
      artifacts,
    };
  }

  // The packaged helper's browser supervisor returns JSON, not a course result.
  // Require its positive connection observation; exit code zero alone is not proof.
  if (input.script === 'start-cdp-browser.js') {
    let connected = false;
    try { connected = JSON.parse(text)?.connected === true; } catch { /* No connection evidence. */ }
    return connected
      ? { outcome: 'success', verified: true, status: 'browser-connected', artifacts }
      : { outcome: 'failure', verified: false, status: 'browser-not-connected', failureSignature: 'cdp-not-connected', artifacts };
  }

  if (input.script === 'pw-quick-scrape.js') {
    const recording = quickScrapeResult(text);
    return recording ? { outcome: 'success', verified: true, status: 'recording-saved', artifacts: [] }
      : { outcome: 'failure', verified: false, status: 'recording-missing', failureSignature: 'recording-missing', artifacts: [] };
  }

  if (input.script === 'pw-tab-inspect.js') {
    let captured = false;
    try {
      const result = JSON.parse(text);
      captured = result?.ok === true && typeof result.text === 'string' && result.text.length > 0
        && Number.isInteger(result.bytes) && result.bytes > 0;
    } catch { /* Missing inspection evidence. */ }
    return captured
      ? { outcome: 'success', verified: true, status: 'inspection-written', artifacts }
      : { outcome: 'failure', verified: false, status: 'inspection-missing', failureSignature: 'inspection-missing', artifacts };
  }

  if (structured) {
    const isComplete = structured.total > 0 && structured.completed === structured.total;
    const result: RunOutcome = {
      outcome: isComplete ? 'success' : 'failure',
      verified: isComplete,
      status: `${structured.completed}/${structured.total} completed`,
      artifacts: [...new Set(artifacts)],
    };
    if (!isComplete) result.failureSignature = structured.failures?.[0]?.reason ?? 'partial-completion';
    return result;
  }

  if (input.script === 'pw-learn-capture.js') {
    if (capture && /"ok"\s*:\s*true/i.test(text) && /"fingerprint"\s*:\s*"[^"]+"/i.test(text)) {
      return { outcome: 'success', verified: true, status: 'capture-written', artifacts };
    }
    return { outcome: 'failure', verified: false, status: 'capture-missing', failureSignature: 'capture-missing', artifacts };
  }
  if (/(\d+)\/\1\s+confirmed (?:Successful|complete)/i.test(text)) {
    return { outcome: 'success', verified: true, status: 'all-targets-complete', artifacts };
  }
  if (
    /"lesson_status"\s*:\s*"passed"/i.test(text) ||
    (/"completion"\s*:\s*"completed"/i.test(text) && /"success"\s*:\s*"passed"/i.test(text))
  ) return { outcome: 'success', verified: true, status: 'passed', artifacts };
  if (/Dry run:|Course roster:/i.test(text)) {
    return { outcome: 'success', verified: true, status: 'dry-run', artifacts };
  }
  const capability = getCapabilityForRun(input.script);
  if (capability?.verifier === 'process-exit') {
    return { outcome: 'success', verified: true, status: 'process-exit-0', artifacts };
  }
  return { outcome: 'success', verified: false, status: 'process-exit-0', artifacts };
}

export function quickScrapeResult(output: string): {folder:string; pages:number; frames:number; reason:string} | null {
  const line = output.split('\n').reverse().find(row => row.startsWith('QUICK_SCRAPE_RESULT '));
  if (!line) return null;
  try {
    const result = JSON.parse(line.slice('QUICK_SCRAPE_RESULT '.length));
    if (typeof result.folder !== 'string' || !result.folder || !Number.isSafeInteger(result.frames) || result.frames < 1 ||
        !Number.isSafeInteger(result.pages) || result.pages < 0) return null;
    return {folder:result.folder.slice(0,1024), pages:result.pages, frames:result.frames, reason:String(result.reason || '').slice(0,120)};
  } catch { return null; }
}
