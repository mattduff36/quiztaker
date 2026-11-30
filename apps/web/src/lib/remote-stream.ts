import { Client } from '@neondatabase/serverless';
import { getServerEnv } from '@/lib/env';

const encoder = new TextEncoder();

export function relayChannel(side: 'h' | 'v', id: string): string {
  const compact = id.replaceAll('-', '').toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(compact)) throw new Error('Invalid private relay channel');
  return `vt_${side}_${compact}`;
}

function directDatabaseUrl(): string {
  if (process.env.DATABASE_URL_UNPOOLED) return process.env.DATABASE_URL_UNPOOLED;
  const url = new URL(getServerEnv().DATABASE_URL);
  if (url.hostname.endsWith('.neon.tech')) url.hostname = url.hostname.replace(/-pooler(?=\.)/, '');
  return url.href;
}

/** One short-lived dedicated listener. Polling remains available if it drops. */
export function relayStream(request: Request, channel: string, snapshot: (client: Client) => Promise<unknown>): Response {
  // Postgres LISTEN identifiers cannot be query parameters.
  if (!/^vt_[hv]_[a-f0-9]{32}$/.test(channel)) throw new Error('Invalid private relay channel');
  const client = new Client({ connectionString: directDatabaseUrl(), connectionTimeoutMillis: 3500 });
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let stopTimer: ReturnType<typeof setTimeout>;
  let keepAlive: ReturnType<typeof setInterval>;
  let closed = false, listening = false, dirty = true, reading = false;

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(stopTimer);
    clearInterval(keepAlive);
    request.signal.removeEventListener('abort', close);
    try { controller.close(); } catch { /* The reader already cancelled. */ }
    void client.end().catch(() => {});
  }

  async function flush() {
    if (closed || !listening || reading || !dirty || (controller.desiredSize ?? 0) <= 0) return;
    dirty = false;
    reading = true;
    try {
      const state = await snapshot(client);
      if (closed) return;
      if (state === null) { close(); return; }
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(state)}\n\n`));
    } catch {
      close();
    } finally {
      reading = false;
      if (dirty) void flush();
    }
  }

  async function connect() {
    try {
      await client.connect();
      if (closed) return;
      await client.query(`listen ${channel}`);
      listening = true;
      await flush();
    } catch {
      close();
    }
  }

  return new Response(new ReadableStream<Uint8Array>({
    start(stream) {
      controller = stream;
      if (request.signal.aborted) { close(); return; }
      stopTimer = setTimeout(close, 22_000);
      keepAlive = setInterval(() => {
        if ((controller.desiredSize ?? 0) > 0) controller.enqueue(encoder.encode(': keepalive\n\n'));
      }, 5000);
      request.signal.addEventListener('abort', close, { once: true });
      client.on('error', close);
      client.on('notification', () => { dirty = true; void flush(); });
      controller.enqueue(encoder.encode('retry: 300\n\n'));
      void connect();
    },
    pull: flush,
    cancel: close,
  }), {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'private, no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
