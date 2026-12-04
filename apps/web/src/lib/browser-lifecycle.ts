export type BrowserStage = 'starting' | 'connecting' | 'discovering' | 'ready' | 'closing' | 'closed' | 'disconnected' | 'failed';
export type BrowserOperation = 'start-browser' | 'close-browser';

export interface BrowserLifecycle {
  id: string;
  operation: BrowserOperation;
  status: string;
  requestedAt: string;
  acknowledgedAt: string | null;
  finishedAt: string | null;
  confirmedClosed: boolean;
  connected: boolean;
  discoveredAt: string | null;
}

export interface BrowserIntent {
  operation: BrowserOperation;
  previous: string | null;
  time: number;
  id: string;
}

export const browserStageLabel: Record<BrowserStage, string> = {
  starting: 'Starting the VM browser…',
  connecting: 'Browser started. Connecting the live view…',
  discovering: 'Finding your course tabs…',
  ready: 'Browser ready',
  closing: 'Closing the VM browser…',
  closed: 'Browser closed',
  disconnected: 'Connection lost. Reconnecting…',
  failed: 'Browser request failed',
};

export function browserStage(
  value: BrowserLifecycle | null | undefined, intent: BrowserIntent | null,
  imageAt: number | null, lost: boolean, closed: boolean, now: number,
): BrowserStage {
  // A new ledger entry supersedes the local click in every viewer.
  if (intent && now - intent.time < 90_000 && (!value || intent.previous === value.id)) {
    return intent.operation === 'start-browser' ? 'starting' : 'closing';
  }
  if (value && ['queued', 'dispatched', 'running'].includes(value.status)) {
    return value.operation === 'start-browser' ? 'starting' : 'closing';
  }
  if (closed || value?.confirmedClosed) return 'closed';
  if (!imageAt && value && ['failed', 'cancelled', 'expired'].includes(value.status)) return 'failed';
  if (lost) return 'disconnected';
  if (!imageAt && value?.operation === 'start-browser' && !value.connected
    && now - Date.parse(value.finishedAt || value.requestedAt) > 20_000) return 'disconnected';
  if (!imageAt) return 'connecting';
  if (value && !value.discoveredAt) return 'discovering';
  return 'ready';
}

export function signalBrowserIntent(helper: string, operation: BrowserOperation, previous: string | null) {
  const intent: BrowserIntent = { operation, previous, time: Date.now(), id: crypto.randomUUID() };
  const key = 'vitriol.browser-intent.' + helper;
  // Storage notifies other local tabs. The initiating tab receives its own event.
  try { localStorage.setItem(key, JSON.stringify(intent)); } catch {}
  window.dispatchEvent(new CustomEvent(key, { detail: intent }));
  return () => {
    try {
      const raw = localStorage.getItem(key);
      if (raw && JSON.parse(raw).id !== intent.id) return;
      localStorage.removeItem(key);
    } catch {}
    window.dispatchEvent(new CustomEvent(key, { detail: null }));
  };
}
