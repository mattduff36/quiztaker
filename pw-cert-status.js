#!/usr/bin/env node
// pw-cert-status.js
//
// Prints the current certification landing page's roster as JSON, without
// running the batch. Used by the dashboard (GET /api/cert) and handy from the
// terminal to see "where am I / what's left".
//
// Output shape:
//   { certId, certTitle, pathPct, url, courses: [{ title, status, action }] }
// If no ledetail tab is open, prints { certId: null } so callers can show an
// empty state rather than erroring.
//
// Usage: node pw-cert-status.js

const { chromium } = require('playwright');
const { browserTargetId, selectBrowserPage } = require('./lib/browser-tabs');
const { readClassActivities, readClassMeta } = require('./lib/class-status');
const {
  extractCertId,
  getLandingTab,
  readCourseList,
  readCertMeta,
} = require('./lib/cert-status');

const CDP_URL = process.env.PLAYWRIGHT_CDP_URL || 'http://127.0.0.1:9222';

async function main() {
  const browser = await chromium.connectOverCDP(CDP_URL);
  try {
    const ctx = browser.contexts()[0];
    if (!ctx || ctx.pages().length === 0) {
      console.log(JSON.stringify({ certId: null, reason: 'no-pages' }));
      return;
    }
    const landing = process.argv[2] || process.env.VITRIOL_CDP_TARGET_ID
      ? await selectBrowserPage(browser.contexts().flatMap(context => context.pages()), Number(process.argv[2] || 0))
      : getLandingTab(ctx);
    const url = landing.url();
    if (/^https:\/\/hpi-external\.sabacloud\.com\/[^?#]*\/learningeventdetail[;/]/i.test(url)) {
      const [meta, activities] = await Promise.all([readClassMeta(landing),readClassActivities(landing,{strict:true})]);
      console.log(JSON.stringify({...meta,url,cdpTargetId:await browserTargetId(landing),activities}));
      return;
    }
    const certId = extractCertId(url);
    if (!certId || !/ledetail/i.test(url)) {
      console.log(JSON.stringify({ certId: null, reason: 'no-ledetail-tab', url }));
      return;
    }
    const courses = await readCourseList(landing,{strict:process.platform === 'linux'});
    const meta = await readCertMeta(landing);
    console.log(JSON.stringify({
      certId,
      certTitle: meta.certTitle,
      pathPct: meta.pathPct,
      url,
      cdpTargetId: await browserTargetId(landing),
      courses,
    }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(String(e && e.message ? e.message : e));
  process.exit(1);
});
