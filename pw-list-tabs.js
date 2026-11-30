/**
 * List all open tabs across every browser context connected via CDP.
 *
 *   node pw-list-tabs.js
 *
 * Prints index, title, url, contextIdx, focus state and live CDP target identity.
 * If a renderer stalls, loopback Chromium inventory supplies target identities
 * without renderer-derived focus or context details.
 */
const { chromium } = require('playwright');
const { listBrowserTabs } = require('./lib/browser-tabs');

const CDP_URL = process.env.PLAYWRIGHT_CDP_URL || 'http://127.0.0.1:9222';

async function main() {
  let tabs, browser, deadline;
  try {
    browser = await chromium.connectOverCDP(CDP_URL, {timeout: 3500});
    tabs = await Promise.race([
      listBrowserTabs(browser),
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('A course tab was slow to respond')), 2500);
      }),
    ]);
  } catch (error) {
    const inventory = new URL('/json/list', CDP_URL);
    if (inventory.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(inventory.hostname)) throw error;
    const response = await fetch(inventory, {signal: AbortSignal.timeout(2500), redirect: 'error'});
    if (!response.ok) throw error;
    const targets = await response.json();
    if (!Array.isArray(targets)) throw error;
    // The browser process can list target identities even when a renderer
    // cannot answer. Targeted jobs still have to verify the live target ID.
    tabs = targets.filter(target => target.type === 'page' && /^[a-z0-9_-]{1,200}$/i.test(target.id)
      && typeof target.url === 'string' && typeof target.title === 'string')
      .map((target, idx) => ({idx, title: target.title, url: target.url, cdpTargetId: target.id}));
  } finally {
    clearTimeout(deadline);
    await browser?.close().catch(() => {});
  }
  console.log(JSON.stringify(tabs, null, 2));
}

main().catch((e) => {
  console.error(String(e && e.message ? e.message : e));
  process.exit(1);
});
