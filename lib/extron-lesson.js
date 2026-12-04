'use strict';

const rosterUrl = /^https:\/\/www\.extron\.com\/Training\/MyTraining\/Lessons\/(?:[?#]|$)/i;
const playerUrl = /^https:\/\/core-extron\.bravais\.com\/api\/dynamic\/preview\/\d+(?:[?#]|$)/i;
const contentUrl = /^https:\/\/core-extron\.bravais\.com\/api\/dynamic\/documentVersions\/\d+\/files\/\d+\/index\.html(?:[?#]|$)/i;
const launcherUrl = /^https:\/\/svc\.extron\.com\/training\/scorm\/resource\/[\w-]+\/crs-lms\.htm(?:[?#]|$)/i;
const assessmentLaunch = /^javascript:\s*openLearningObject\(\s*'(https:\/\/svc\.extron\.com\/training\/scorm\/assessment\/[0-9]+)'\s*,\s*'toolbar=0,statusbar=0,menubar=0,left=20,top=20,resizable=1,scrollbars=0,height=600,width=789'\s*\)\s*;?$/;

function authorizedExtronPopup(source, destination) {
  return (rosterUrl.test(source) && (launcherUrl.test(destination) || playerUrl.test(destination)))
    || (launcherUrl.test(source) && playerUrl.test(destination));
}

async function matchingRow(roster, title) {
  const row = roster.getByRole('row').filter({ has: roster.getByText(title, { exact: true }) });
  return await row.count() === 1 && await row.isVisible() ? row : null;
}

async function extronCheckpoint(page) {
  if (!playerUrl.test(page.url())) return null;
  const refresh = page.getByText('Refresh my session', {exact: true});
  if (await page.getByText('Your session has expired', {exact:true}).isVisible().catch(() => false)
    && await refresh.isVisible().catch(() => false)) {
    return {question:'Extron says your session has expired. Choose Refresh my session in the course browser, complete any sign-in, then resume from My Training.'};
  }
  const frame = page.frames().find(candidate => contentUrl.test(candidate.url()));
  if (!frame || !await frame.getByText('End of Lesson', {exact:true}).filter({visible:true}).count()) return null;
  // An open navigation menu also contains End of Lesson. Require the actual
  // final slide, including its instruction or a disabled Next control.
  const text = (await frame.locator('body').innerText()).replace(/\s+/g, ' ');
  const next = frame.getByRole('button', {name:'Next', exact:true}).filter({visible:true});
  const finalInstruction = /last slide of the lesson.{0,80}exit button/i.test(text);
  const heading = frame.getByRole('heading',{name:'End of Lesson',exact:true}).filter({visible:true});
  if (!finalInstruction && !(await heading.count() === 1 && await next.count() === 1 && await next.isDisabled())) return null;
  const title = (await page.title()).replace(/\s*-\s*CDS Classic-English\s*$/i,'').trim();
  if (!title) return null;
  const rosters = [];
  for (const candidate of page.context().pages()) {
    if (rosterUrl.test(candidate.url()) && await matchingRow(candidate,title)) rosters.push(candidate);
  }
  if (rosters.length !== 1) return {question:'Audio course reached End of Lesson. Open its My Training roster so the lesson result can be verified before advancing.'};
  const roster = rosters[0], address = roster.url();
  const button = frame.getByRole('button', {name:'Exit', exact:true}).filter({visible:true});
  const exit = await button.count() === 1 ? button : frame.getByText('Exit',{exact:true}).filter({visible:true});
  if (await exit.count() !== 1 || !await exit.isEnabled()) return {question:'Extron reached its last slide. Use the Exit button at the bottom right so the result can be checked in My Training.'};
  await exit.click({timeout:5000});
  const completed = async () => {
    if (roster.isClosed() || roster.url() !== address) return false;
    const row = await matchingRow(roster,title);
    return Boolean(row && await row.getByText('Complete',{exact:true}).isVisible().catch(()=>false));
  };
  for (let attempt=0; attempt<12; attempt++) {
    if (await completed()) return {verified:true,title,roster};
    if (attempt===5 && !roster.isClosed() && roster.url()===address) await roster.reload({waitUntil:'domcontentloaded',timeout:15000}).catch(()=>{});
    await new Promise(resolve=>setTimeout(resolve,750));
  }
  return {question:`Extron's My Training roster has not confirmed ${title} as Complete after Exit. Check its status and use Continue if offered.`,roster};
}

module.exports = {authorizedExtronPopup, extronCheckpoint, rosterUrl, playerUrl, assessmentLaunch};
