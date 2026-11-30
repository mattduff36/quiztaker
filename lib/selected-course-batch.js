// Runs an explicitly selected Saba roster using normal browser controls.
const {readCourseList} = require('./cert-status');
const {readClassActivities} = require('./class-status');
const {certificationAddress,runLearnerModule,returnFromAssessment} = require('./certification-learning');
const {protectSabaPopups,sabaAddress} = require('./course-launch');
const {watchCoursePopup} = require('./course-popup');

const assessmentLabel = /\b(?:quiz|exam|assessment|test|knowledge check)\b/i;
const complete = row => /^(Successful|Completed(?: Successfully)?)$/i.test(row.status);

function batchPage(url, kind) {
  if (kind === 'certification') return certificationAddress(url);
  return /^https:\/\/hpi-external\.sabacloud\.com\/[^?#]*\/learningeventdetail[;/]/i.test(url);
}

async function runSelectedBatch(parent, batch, {runModule = runLearnerModule} = {}) {
  const {kind, titles, assessmentApproved} = batch;
  const address = parent.url();
  if (!batchPage(address, kind)) throw Error('Select the original Saba roster tab.');
  const certification = kind === 'certification';
  const readRoster = page => (certification ? readCourseList : readClassActivities)(page,{strict:true});
  const matched = new Set();
  const failures = [];
  const total = titles.length;
  const result = () => ({completed: matched.size, total, failures});
  const fail = (title, reason) => { failures.push({title, reason}); return result(); };
  const onRoster = () => !parent.isClosed() && parent.url() === address;
  const progress = message => console.log(`LEARNER_PROGRESS ${JSON.stringify({message:message.slice(0,240)})}`);
  const rowFor = (roster, title) => {
    const candidates = roster.filter(row => row.title === title);
    return candidates.length === 1 ? candidates[0] : null;
  };
  for (let iteration=0; iteration<total; iteration++) {
    if (!onRoster()) return fail('Roster', 'roster-changed');
    const roster = await readRoster(parent);
    const pending = [];
    for (const title of titles) {
      const row = rowFor(roster, title);
      if (!row) return fail(title, 'row-missing-or-ambiguous');
      if (complete(row)) matched.add(title);
      else if (matched.has(title)) return fail(title, 'verified-status-changed');
      else pending.push(row);
    }
    if (!pending.length) return result();
    const next = pending.find(row => !row.isBlocked && (row.action === 'LAUNCH' || certification && row.action === 'VIEW' && ['wbt','assessment'].includes(row.targetKind))
      && (assessmentApproved || (row.targetKind !== 'assessment' && !assessmentLabel.test(row.title))));
    if (!next) {
      for (const row of pending) fail(row.title, row.blockedReason || 'prerequisite-or-approval-required');
      return result();
    }
    const controls = certification ? parent.locator('button[title]').filter({visible:true}) : parent.getByRole('button').filter({visible:true});
    const matching = [];
    for (const control of await controls.all()) {
      const label = certification ? await control.getAttribute('title')
        : (await control.getAttribute('aria-label') || await control.getAttribute('title'));
      if (label?.trim() === (next.buttonTitle || next.buttonLabel)) matching.push(control);
    }
    if (matching.length !== 1 || !await matching[0].isEnabled()) return fail(next.title, 'launch-unavailable');
    await protectSabaPopups(parent);
    const popup = await watchCoursePopup(parent);
    try { await matching[0].click({timeout:5000}); }
    catch { popup.close(); return fail(next.title, 'launch-did-not-respond'); }
    const child = await popup.resolve(8000, url => sabaAddress(url) && !batchPage(url, 'certification')) || parent;
    await child.waitForLoadState('domcontentloaded',{timeout:5000}).catch(() => {});
    if (child.url() === address || !sabaAddress(child.url()) || batchPage(child.url(), 'certification')) {
      return fail(next.title, 'learning-page-unavailable');
    }
    progress(`Working on ${next.title} (${matched.size+1} of ${total}).`);
    const outcome = await runModule(child, {selectedBatch:true});
    const quizPassed = assessmentApproved && outcome.result?.quizResult?.status === 'passed';
    if (quizPassed && !child.isClosed() && child.url() !== address && sabaAddress(child.url())) {
      await returnFromAssessment(child);
    }
    const needsInput = outcome.code !== 0 || !outcome.result?.total || outcome.result.completed !== outcome.result.total;
    const deadline = Date.now()+(needsInput && !quizPassed ? 500 : 12_000);
    while (Date.now()<deadline && !parent.isClosed()) {
      if (onRoster() && complete(rowFor(await readRoster(parent), next.title) || {})) {
        matched.add(next.title);
        progress(`Verified ${next.title} in the roster (${matched.size} of ${total}).`);
        break;
      }
      await new Promise(resolve => setTimeout(resolve,350));
    }
    if (!matched.has(next.title)) return fail(next.title, outcome.result?.failures?.[0]?.reason ||
      (needsInput && !quizPassed ? 'completion-unverified' : 'roster-completion-unverified'));
  }
  return result();
}

module.exports = {batchPage,runSelectedBatch};
