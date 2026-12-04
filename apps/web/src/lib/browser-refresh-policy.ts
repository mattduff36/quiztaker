import { BROWSER_REFRESH_MS } from './operations-policy';

/** Compare target inventory on a fresh heartbeat while Task is visible and idle. */
export class BrowserRefreshGate {
  private heartbeat: string | null = null;
  private requestedToken: string | null = null;
  private requestedAt = 0;

  activate(heartbeat?: string | null) {
    this.heartbeat = heartbeat ?? null;
    this.requestedToken = null;
  }

  check(input: {paused:boolean; busy:boolean; visible:boolean; focused:boolean; heartbeat?:string; helperToken?:string; snapshotToken?:string|null}, now = Date.now()) {
    if (input.paused || input.busy || !input.visible || !input.focused || !input.helperToken) return false;
    if (input.heartbeat && input.heartbeat === this.heartbeat) return false;
    this.heartbeat = input.heartbeat ?? null;
    if (input.helperToken === input.snapshotToken) {
      this.requestedToken = null;
      return false;
    }
    if (this.requestedToken === input.helperToken && now - this.requestedAt < BROWSER_REFRESH_MS) return false;
    this.requestedToken = input.helperToken;
    this.requestedAt = now;
    return true;
  }
}
