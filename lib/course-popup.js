'use strict';

const {publicationRoot} = require('./authored-material');
const {sabaAddress} = require('./course-launch');
const {authorizedExtronPopup,rosterUrl,playerUrl} = require('./extron-lesson');
const EXTRON_LAUNCH_TIMEOUT_MS = 45_000;

// CDP-attached Playwright can report a null page.opener() even when Chrome
// retains the exact target/opener IDs. Scope every lookup to this context.
async function targetIdentity(page) {
  const session = await page.context().newCDPSession(page);
  try {
    const {targetInfo} = await session.send('Target.getTargetInfo');
    return {id:targetInfo.targetId,opener:targetInfo.openerId};
  } finally {await session.detach().catch(()=>{});}
}

async function watchExtronAssessment(roster,assessment) {
  const context=roster.context(), address=roster.url();
  const root=await targetIdentity(roster);
  const initial=new Set(context.pages()), changed=new Set(), identities=new Map(), listeners=[];
  for(const page of initial) {
    if(page===roster)continue;
    const navigate=frame=>{if(frame===page.mainFrame())changed.add(page);};
    page.on('framenavigated',navigate);
    listeners.push(()=>page.off('framenavigated',navigate));
  }
  async function eligible() {
    if(roster.isClosed() || roster.url()!==address)return [];
    const pages=context.pages().filter(page=>!page.isClosed() && (!initial.has(page)||changed.has(page))
      && (page.url()===assessment || playerUrl.test(page.url())));
    for(const page of pages) {
      if(!identities.has(page)) {
        const identity=await targetIdentity(page).catch(()=>null);
        if(identity)identities.set(page,identity);
      }
    }
    const wrappers=pages.filter(page=>page.url()===assessment && identities.get(page)?.opener===root.id);
    if(wrappers.length>1)throw Error('Ambiguous Extron launch windows; inspect the intended page');
    if(!wrappers.length)return [];
    const wrapper=wrappers[0];
    const players=pages.filter(page=>playerUrl.test(page.url()) && identities.get(page)?.opener===identities.get(wrapper).id);
    if(players.length)return players;
    const placeholder=await wrapper.getByText(/keep this window open/i).first().isVisible().catch(()=>false);
    const choices=wrapper.locator('input[type=radio],input[type=checkbox],[role=radio],[role=checkbox]').filter({visible:true});
    return !placeholder && await choices.count().catch(()=>0) ? [wrapper] : [];
  }
  return {
    async resolve(timeoutMs=EXTRON_LAUNCH_TIMEOUT_MS) {
      const deadline=Date.now()+timeoutMs;
      try {
        while(Date.now()<deadline) {
          const candidates=await eligible();
          if(candidates.length>1)throw Error('Ambiguous Extron course players; inspect the intended page');
          if(candidates.length===1) {
            const candidate=candidates[0];
            await candidate.waitForLoadState('domcontentloaded',{timeout:Math.max(1,deadline-Date.now())});
            const fresh=await eligible();
            if(fresh.length===1 && fresh[0]===candidate)return candidate;
          }
          await new Promise(resolve=>setTimeout(resolve,200));
        }
        return null;
      } finally {this.close();}
    },
    close(){for(const remove of listeners.splice(0))remove();},
  };
}

function authorizedCoursePopup(source, destination) {
  if (authorizedExtronPopup(source, destination)) return true;
  if (sabaAddress(source) && sabaAddress(destination)) return true;
  try {
    const from = new URL(source), to = new URL(destination);
    return from.origin === 'https://canon-europe.csod.com' && to.origin === from.origin
      && !to.username && !to.password && Boolean(publicationRoot(destination))
      && /\/(?:index\.htm|lib_[a-z]{2}\/templates\/master\.htm)$/i.test(to.pathname);
  } catch { return false; }
}

// Existing named windows do not emit "popup". Only children of the exact
// selected opener which actually navigate during this action can be rebound.
async function watchCoursePopup(page, expectedAssessment) {
  const source = page.url(), existing = new Map(), changed = new Set(), listeners = [];
  const assessment = rosterUrl.test(source) && /^https:\/\/svc\.extron\.com\/training\/scorm\/assessment\/[0-9]+$/.test(expectedAssessment || '') ? expectedAssessment : null;
  if(assessment)return watchExtronAssessment(page,assessment);
  for (const candidate of page.context().pages()) {
    if (candidate === page || candidate.isClosed() || await candidate.opener() !== page) continue;
    existing.set(candidate, candidate.url());
    const observe = frame => {
      if (frame === candidate.mainFrame() && (candidate.url() !== existing.get(candidate) || rosterUrl.test(source))) changed.add(candidate);
    };
    candidate.on('framenavigated', observe);
    listeners.push(() => candidate.off('framenavigated', observe));
  }
  const opened = [];
  const onPopup = popup => {
    opened.push(popup);
    if (rosterUrl.test(source)) {
      popup.on('popup', onPopup);
      listeners.push(() => popup.off('popup', onPopup));
    }
  };
  if (rosterUrl.test(source)) for (const child of existing.keys()) {
    child.on('popup', onPopup);
    listeners.push(() => child.off('popup', onPopup));
  }
  page.on('popup', onPopup);
  return {
    async resolve(timeoutMs = 2500, acceptSameTab) {
      const until = Date.now() + timeoutMs;
      try {
        while (Date.now() < until) {
          let candidates = [...new Set([...opened, ...changed])].filter(candidate => !candidate.isClosed()
            && authorizedCoursePopup(source, candidate.url()));
          if (rosterUrl.test(source)) {
            candidates = candidates.filter(candidate => playerUrl.test(candidate.url()));
          }
          if (candidates.length > 1) throw new Error('Ambiguous course windows opened; inspect the intended page');
          if (candidates.length === 1) {
            const candidate = candidates[0];
            await candidate.waitForLoadState('domcontentloaded', {timeout:10_000});
            // Navigation may have redirected during loading.
            if (!authorizedCoursePopup(source, candidate.url())) throw new Error('Course popup left the authorized course hosts');
            return candidate;
          }
          if (acceptSameTab && !page.isClosed() && page.url() !== source && acceptSameTab(page.url())) return page;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return null;
      } finally { this.close(); }
    },
    close() { page.off('popup', onPopup); for (const remove of listeners) remove(); },
  };
}

module.exports = {authorizedCoursePopup, watchCoursePopup};
