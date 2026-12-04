/** Read a selected tab's observed same-origin course PDFs using its signed-in session. */
'use strict';
const { chromium } = require('playwright');
const { selectBrowserPage } = require('./lib/browser-tabs');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, open, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const run = promisify(execFile);

async function discover(page, signedUrl) {
  if (page.url() !== signedUrl) throw Error('The course page changed. Find PDFs again.');
  const links = await page.evaluate(() => [...document.querySelectorAll('a[href], embed[src], object[data]')].map(el => ({
    href: el.href || el.src || el.data, title: (el.innerText || el.title || el.getAttribute('aria-label') || '').trim().slice(0,200),
    type: el.type || ''
  })));
  links.unshift({href:signedUrl,title:await page.title(),type:''});
  const resources = new Map();
  for (const link of links) {
    let url;
    try { url = new URL(link.href, signedUrl); } catch { continue; }
    if (!['http:','https:'].includes(url.protocol) || url.origin !== new URL(signedUrl).origin || url.username || url.password) continue;
    if (!/\.pdf$/i.test(url.pathname) && !/\/mod\/resource\/view\.php$/i.test(url.pathname) && link.type !== 'application/pdf') continue;
    url.hash = '';
    const id = createHash('sha256').update(JSON.stringify([signedUrl,url.href])).digest('hex');
    if (resources.has(id) && !link.title) continue;
    resources.set(id,{id,title:(link.title || url.pathname.split('/').pop()).replace(/\s+/g,' ').slice(0,200),url:url.href});
  }
  return [...resources.values()].slice(0,100);
}

async function download(page, signedUrl, resource, path) {
  const stream = await page.evaluateHandle(async ({signedUrl,url}) => {
    if (location.href !== signedUrl) throw Error('The course page changed.');
    const signal = AbortSignal.timeout(90000);
    const get = url => fetch(url,{credentials:'same-origin',mode:'same-origin',signal});
    let res = await get(url);
    if (res.ok && /text\/html/i.test(res.headers.get('content-type') || '')) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let html = '', size = 0;
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        if ((size += value.length) > 1024*1024) { await reader.cancel(); throw Error('Course resource page too large.'); }
        html += decoder.decode(value,{stream:true});
      }
      const doc = new DOMParser().parseFromString(html + decoder.decode(),'text/html');
      const nodes = [...doc.querySelectorAll('object[data],embed[src],iframe[src],a[href]')];
      const next = nodes.map(el => new URL(el.getAttribute('data') || el.getAttribute('src') || el.getAttribute('href'),res.url))
        .find(u => u.origin === location.origin && (/\.pdf$/i.test(u.pathname) || /\/pluginfile\.php\//.test(u.pathname)));
      if (!next) throw Error('No readable PDF was linked from this course resource.');
      res = await get(next.href);
    }
    if (!res.ok || !res.body || Number(res.headers.get('content-length')) > 128*1024*1024) throw Error('Could not download the course PDF.');
    return res.body.getReader();
  },{signedUrl,url:resource.url});
  const file = await open(path,'wx',0o600);
  try {
    let size = 0;
    while (true) {
      const chunk = await stream.evaluate(async reader => {
        const {done,value} = await reader.read();
        if (done) return null;
        let out = '';
        for (let i=0;i<value.length;i+=16384) out += String.fromCharCode(...value.subarray(i,i+16384));
        return btoa(out);
      });
      if (chunk === null) break;
      const bytes = Buffer.from(chunk,'base64');
      if ((size += bytes.length) > 128*1024*1024) throw Error('The course PDF exceeds 128 MB.');
      await file.writeFile(bytes);
    }
  } finally {
    await file.close();
    await stream.evaluate(reader => reader.cancel()).catch(()=>{});
    await stream.dispose();
  }
}

async function extract(path, resource) {
  const env = {...process.env,LC_ALL:'C'};
  const {stdout:info} = await run('pdfinfo',[path],{env,timeout:30000});
  const pageCount = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
  if (!pageCount) throw Error('The selected resource is not a readable PDF.');
  const pages = [];
  let remaining = 200000, truncated = pageCount > 500;
  for (let first=1;first<=Math.min(500,pageCount) && remaining;first+=10) {
    const last = Math.min(first+9,500,pageCount);
    const {stdout} = await run('pdftotext',['-f',String(first),'-l',String(last),'-enc','UTF-8',path,'-'],{env,timeout:30000,maxBuffer:8*1024*1024});
    const parts = stdout.split('\f');
    for (let i=first;i<=last;i++) {
      const original = (parts[i-first] || '').replace(/\x00/g,'').trim();
      const text = original.slice(0,Math.min(32000,remaining));
      if (text.length < original.length) truncated = true;
      if (text) pages.push({pageNumber:i,text});
      remaining -= text.length;
      if (!remaining && i<pageCount) truncated = true;
    }
  }
  if (!pages.length) throw Error('This PDF has no selectable text.');
  const url = new URL(resource.url);
  const id = url.searchParams.get('id');
  url.search = ''; url.hash = '';
  if (/\/mod\/resource\/view\.php$/.test(url.pathname) && /^\d+$/.test(id || '')) url.searchParams.set('id',id);
  return {resourceId:resource.id,title:resource.title,sourceUrl:url.href,pageCount,importedPages:pages.length,truncated,pages};
}

async function main() {
  const signedUrl = process.env.VITRIOL_CAPTURE_TARGET;
  if (!signedUrl || !process.env.VITRIOL_CDP_TARGET_ID) throw Error('Select an open course tab.');
  const browser = await chromium.connectOverCDP(process.env.PLAYWRIGHT_CDP_URL || 'http://127.0.0.1:9222');
  try {
    const page = await selectBrowserPage(browser.contexts().flatMap(c => c.pages()),Number(process.argv[2]));
    const resources = await discover(page,signedUrl);
    const flag = process.argv.indexOf('--resource');
    if (flag < 0) return {resources:resources.map(({id,title})=>({id,title}))};
    const resource = resources.find(r => r.id === process.argv[flag+1]);
    if (!resource) throw Error('The selected PDF is no longer on the course page.');
    const dir = await mkdtemp(join(tmpdir(),'vitriol-course-pdf-'));
    try {
      const path = join(dir,'document.pdf');
      await download(page,signedUrl,resource,path);
      return await extract(path,resource);
    } finally { await rm(dir,{recursive:true,force:true}); }
  } finally { await browser.close(); }
}

if (require.main === module) main().then(data=>console.log(JSON.stringify(data))).catch(error=>{
  const message = String(error.message);
  const known = ['The selected PDF is no longer','This PDF has no selectable text','The course page changed','Select an open course tab','The course PDF exceeds'];
  console.error(known.some(start=>message.startsWith(start)) ? message : 'Could not read this course PDF. Check the course session and select a downloadable PDF.');
  process.exitCode=1;
});
module.exports = {discover,download,extract};
