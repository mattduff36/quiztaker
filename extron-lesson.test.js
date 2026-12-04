const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {extronCheckpoint,authorizedExtronPopup} = require('./lib/extron-lesson');
const {watchCoursePopup} = require('./lib/course-popup');
const {readSnapshot,applyAction} = require('./pw-learn-quiz');

const rosterUrl='https://www.extron.com/Training/MyTraining/Lessons/?cour=audio';
const playerUrl='https://core-extron.bravais.com/api/dynamic/preview/1162';
const frameUrl='https://core-extron.bravais.com/api/dynamic/documentVersions/2312/files/59805/index.html';

test('Extron assessment Start is quiz-only, clicks the observed link and verifies the exact assessment popup',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const context=await browser.newContext();
    const roster=await context.newPage();
    const url='https://svc.extron.com/training/scorm/assessment/5760613';
    const href=`javascript:openLearningObject('${url}', 'toolbar=0,statusbar=0,menubar=0,left=20,top=20,resizable=1,scrollbars=0,height=600,width=789')`;
    const row=(link,title,disabled=false)=>`<tr><th data-label="Lesson Name">${title}</th><td class="js-status" data-label="Status">Not Started</td><td class="js-type" data-label="Action"><a class="link-primary ei-link-btn link-more js-button-type${disabled?' disabled':''}" href="${link}">Start</a></td></tr>`;
    await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:route.request().url()===rosterUrl ?
      `<table>${row(href,'Switching')}${row("javascript:openLearningObject('', '')",'Signal Processing',true)}
       ${[href.replace('svc.extron.com','other.invalid'),href.replace('5760613','5760613?extra=1'),href+';other()'].map(link=>row(link,'Unsupported link')).join('')}</table>
       <script>function openLearningObject(url,features){window.open(url,'ExtronAssessment',features)}</script>` : '<h1>Training assessment</h1><label><input type="radio">Answer</label>'}));
    await roster.goto(rosterUrl);
    assert.equal((await readSnapshot(roster,'read')).snapshot.buttons.filter(b=>/^Start/.test(b.name)).length,0);
    const {snapshot,handles}=await readSnapshot(roster,'quiz');
    const starts=snapshot.buttons.filter(b=>/^Start/.test(b.name));
    assert.equal(starts.length,1);
    assert.equal(starts[0].name,'Start lesson: Switching');
    const warnings=snapshot.text.split('\n').find(line=>line.startsWith('Unavailable course controls:'));
    assert.match(warnings,/Unsupported link/);
    assert.doesNotMatch(warnings,/Switching|Signal Processing|\bStart: link format/);
    assert.equal(starts[0].kind,'quiz-navigation');
    const watcher=await watchCoursePopup(roster,url);
    await applyAction(roster,{action:'click',targetId:starts[0].id},snapshot,handles,'quiz');
    const fresh=await watcher.resolve();
    assert.equal(fresh?.url(),url);
    assert.equal(await fresh.opener(),roster);
  } finally {await browser.close();}
});

test('Extron launch follows only known portal and player paths',()=>{
  assert.equal(authorizedExtronPopup(rosterUrl,playerUrl),true);
  assert.equal(authorizedExtronPopup(rosterUrl,playerUrl.replace('bravais.com','bravais.com.invalid')),false);
  assert.equal(authorizedExtronPopup('https://www.extron.com/other',playerUrl),false);
});

test('Extron waits for the delayed player opened through its assessment launcher, ignoring an older player of the same name',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const context=await browser.newContext();
    const roster=await context.newPage();
    const launcher='https://svc.extron.com/training/scorm/assessment/5760621';
    await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:route.request().url()===launcher ? '<p>Keep this window open</p>' : '<title>Switching</title>'}));
    await roster.goto(rosterUrl);
    const old=await context.newPage();
    await old.goto(playerUrl);
    const watcher=await watchCoursePopup(roster,launcher);
    const unrelated=await context.newPage();
    await unrelated.goto(playerUrl);
    const child=roster.waitForEvent('popup',{timeout:5000});
    await roster.evaluate(url=>window.open(url,'ExtronLaunch'),launcher);
    const launchPage=await child;
    await launchPage.waitForLoadState();
    // Production opened Switching 11.198s after its launcher. Its CDP opener
    // ID was intact even though Playwright returned null for wrapper.opener().
    launchPage.opener=async()=>null;
    await launchPage.evaluate(url=>setTimeout(()=>window.open(url,'ExtronPlayer'),11200),playerUrl);
    const fresh=await watcher.resolve();
    assert.equal(fresh.url(),playerUrl);
    assert.notEqual(fresh,old);
    assert.notEqual(fresh,unrelated);
  } finally {await browser.close();}
});

test('Extron finalization distinguishes a menu entry and session expiry, and verifies the exact roster row',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const context=await browser.newContext();
    const roster=await context.newPage();
    const page=await context.newPage();
    let exited=false;
    await context.route('**/*',route=>{
      const url=route.request().url();
      const body=url===rosterUrl ? `<table><tr><td>Another lesson</td><td>Complete</td></tr>
        <tr><td>Audio Signals</td><td>${exited?'Complete':'Incomplete'}</td><td><a href="javascript:openLesson()">Continue</a></td></tr></table>`
        :url===playerUrl ? `<title>Audio Signals - CDS Classic-English</title><iframe src="${frameUrl}"></iframe>`
        :'<main><div class="menu">End of Lesson</div><div role="tab"><button>Line Level</button></div><button>Next</button><button>Exit</button></main>';
      return route.fulfill({contentType:'text/html',body});
    });
    await roster.goto(rosterUrl);
    const launch=await readSnapshot(roster,'quiz');
    assert.equal(launch.snapshot.buttons.find(b=>b.name==='Continue')?.kind,'quiz-navigation');
    assert.equal((await readSnapshot(roster,'read')).snapshot.buttons.some(b=>b.name==='Continue'),false);
    await page.goto(playerUrl);
    assert.equal(await extronCheckpoint(page),null);
    const lesson=await readSnapshot(page,'read');
    assert.equal(lesson.snapshot.buttons.filter(b=>b.name==='Line Level').length,1);
    await page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<div>Your session has expired</div><button>Refresh my session</button>'));
    assert.match((await extronCheckpoint(page)).question,/session has expired/);
    await page.reload();
    const frame=page.frames().find(f=>f.url()===frameUrl);
    await frame.locator('main').evaluate(el=>el.prepend('This is the last slide of the lesson. Please click the Exit button.'));
    await page.exposeFunction('exited',()=>{exited=true;});
    await frame.getByText('Exit',{exact:true}).evaluate(el=>el.onclick=()=>window.exited());
    const completed=await extronCheckpoint(page);
    assert.equal(completed.verified,true);
    assert.equal(completed.roster,roster);
    assert.equal(completed.title,'Audio Signals');
  } finally {await browser.close();}
});
