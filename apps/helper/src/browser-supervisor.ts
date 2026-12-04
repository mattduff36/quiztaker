import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';
import { ensureHelperDirectories, getAutomationRoot, getHelperHome } from './config.js';
import { replaceBrowserSession, rotateBrowserSession } from './browser-session.js';

interface SupervisorState {
  pid?: number;
  port: number;
}

export async function ensureBrowser(): Promise<{ connected: boolean; pid?: number }> {
  if (await cdpReady()) return { connected: true, pid: readState().pid };
  ensureHelperDirectories();
  const script = resolve(getAutomationRoot(), 'start-cdp-browser.js');
  const child = spawn(process.env.QUIZTAKER_NODE_PATH || process.execPath, [script], {
    cwd: getAutomationRoot(),
    detached: true,
    stdio: ['ignore','pipe','ignore'],
    windowsHide: false,
    env: {
      ...process.env,
      QUIZTAKER_HOME: getHelperHome(),
      CDP_PROFILE_DIR: join(getHelperHome(), 'chrome-profile'),
    },
  });
  child.unref();
  writeState({ pid: child.pid, port: cdpPort() });
  rotateBrowserSession();
  // Chromium exposes its port before Playwright finishes restoring the profile.
  // Only the launcher can confirm that the context and its first page are usable.
  const connected = await new Promise<boolean>((resolveReady) => {
    const lines = createInterface({input:child.stdout});
    let settled = false;
    const finish = (ready:boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      lines.close();
      child.stdout.resume();
      resolveReady(ready);
    };
    const timer = setTimeout(() => {
      if (child.pid && child.exitCode === null) killTree(child.pid);
      finish(false);
    }, 120_000);
    lines.on('line', line => {
      if (line === `CDP: http://127.0.0.1:${cdpPort()}`) void cdpReady().then(finish);
    });
    child.once('exit', () => finish(false));
    child.once('error', () => finish(false));
  });
  if (!connected && child.pid && child.exitCode === null) killTree(child.pid);
  return { connected, pid: child.pid };
}

export async function closeOwnedBrowser(): Promise<{ closed: boolean }> {
  const state = readState();
  // Give Chrome time to save the profile and exit before stopping its launcher.
  await runCloseScript();
  let closed = await waitForPortClosed(10);
  if (!closed && state.pid && state.port === cdpPort()) {
    killTree(state.pid);
    closed = await waitForPortClosed(10);
  }
  if (closed) {
    writeState({ port: cdpPort() });
    rotateBrowserSession();
  }
  return { closed };
}

export function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(pid);
  } catch {
    // The process has already exited.
  }
}

async function runCloseScript(): Promise<void> {
  const script = resolve(getAutomationRoot(), 'pw-close-browser.js');
  await new Promise<void>((resolvePromise) => {
    const child = spawn(process.env.QUIZTAKER_NODE_PATH || process.execPath, [script], {
      cwd: getAutomationRoot(),
      windowsHide: true,
      env: { ...process.env, PLAYWRIGHT_CDP_URL: `http://127.0.0.1:${cdpPort()}` },
    });
    const timer = setTimeout(() => {
      if (child.pid) killTree(child.pid);
      resolvePromise();
    }, 8_000);
    const finish = () => {
      clearTimeout(timer);
      resolvePromise();
    };
    child.once('close', finish);
    child.once('error', finish);
  });
}

async function waitForPortClosed(attempts: number): Promise<boolean> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!(await browserPortOpen())) return true;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  return false;
}

function browserPortOpen(): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ host: '127.0.0.1', port: cdpPort() });
    const finish = (open: boolean) => {
      socket.destroy();
      resolvePromise(open);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1500, () => finish(false));
  });
}

export async function cdpReady(): Promise<boolean> {
  try {
    const response=await fetch(`http://127.0.0.1:${cdpPort()}/json/list`,{signal:AbortSignal.timeout(2500)});
    if (!response.ok) return false;
    const targets:unknown=await response.json();
    if(!Array.isArray(targets))return false;
    const pages=targets.filter(target=>target?.type==='page'&&typeof target.webSocketDebuggerUrl==='string'
      &&typeof target.id==='string'&&/^[a-z0-9_-]{1,200}$/i.test(target.id)
      &&typeof target.title==='string'&&typeof target.url==='string');
    if(!pages.length)return false;
    replaceBrowserSession(pages.map((page,index)=>({index,title:page.title,url:page.url,cdpTargetId:page.id})));
    return true;
  } catch { return false; }
}

function cdpPort(): number {
  return Number(process.env.PLAYWRIGHT_CDP_PORT || 9222);
}

function statePath(): string {
  return join(getHelperHome(), 'browser-supervisor.json');
}

function readState(): SupervisorState {
  try {
    return JSON.parse(readFileSync(statePath(), 'utf8')) as SupervisorState;
  } catch {
    return { port: cdpPort() };
  }
}

function writeState(state: SupervisorState): void {
  ensureHelperDirectories();
  writeFileSync(statePath(), JSON.stringify(state));
}
