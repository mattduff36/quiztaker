'use strict';

const {publicationRoot} = require('./authored-material');
const {sabaAddress} = require('./course-launch');
const {authorizedExtronPopup,rosterUrl,playerUrl} = require('./extron-lesson');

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
            && (authorizedCoursePopup(source, candidate.url()) || candidate.url() === assessment));
          if (rosterUrl.test(source)) {
            const players = candidates.filter(candidate => playerUrl.test(candidate.url()));
            candidates = players;
            if (!players.length && assessment) {
              // The numbered assessment URL can be a "Keep this window open"
              // launcher. Its DOM loads before the separately opened CDS player.
              const direct = [...new Set([...opened, ...changed])].filter(candidate => !candidate.isClosed() && candidate.url() === assessment);
              for (const candidate of direct) {
                const placeholder = await candidate.getByText(/keep this window open/i).first().isVisible().catch(()=>false);
                const choices = candidate.locator('input[type=radio],input[type=checkbox],[role=radio],[role=checkbox]').filter({visible:true});
                if (!placeholder && await choices.count().catch(()=>0)) candidates.push(candidate);
              }
            }
          }
          if (candidates.length > 1) throw new Error('Ambiguous course windows opened; inspect the intended page');
          if (candidates.length === 1) {
            const candidate = candidates[0];
            await candidate.waitForLoadState('domcontentloaded', {timeout:10_000});
            // Navigation may have redirected during loading.
            if (!authorizedCoursePopup(source, candidate.url()) && candidate.url() !== assessment) throw new Error('Course popup left the authorized course hosts');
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
