const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {extronCheckpoint,authorizedExtronPopup} = require('./lib/extron-lesson');
const {watchCoursePopup} = require('./lib/course-popup');
const {readSnapshot} = require('./pw-learn-quiz');

const rosterUrl='https://www.extron.com/Training/MyTraining/Lessons/?cour=audio';
const playerUrl='https://core-extron.bravais.com/api/dynamic/preview/1162';
const frameUrl='https://core-extron.bravais.com/api/dynamic/documentVersions/2312/files/59805/index.html';

test('Extron launch follows only known portal and player paths',()=>{
  assert.equal(authorizedExtronPopup(rosterUrl,playerUrl),true);
  assert.equal(authorizedExtronPopup(rosterUrl,playerUrl.replace('bravais.com','bravais.com.invalid')),false);
  assert.equal(authorizedExtronPopup('https://www.extron.com/other',playerUrl),false);
});

test('Extron follows the new player opened through its launcher, ignoring an older player of the same name',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const context=await browser.newContext();
    const roster=await context.newPage();
    const launcher='https://svc.extron.com/training/scorm/resource/LRNO123/crs-lms.htm';
    await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<title>Audio Signals</title>'}));
    await roster.goto(rosterUrl);
    const old=await context.newPage();
    await old.goto(playerUrl);
    const watcher=await watchCoursePopup(roster);
    const child=roster.waitForEvent('popup',{timeout:5000});
    await roster.evaluate(url=>window.open(url,'ExtronLaunch'),launcher);
    const launchPage=await child;
    await launchPage.waitForLoadState();
    await launchPage.evaluate(url=>window.open(url,'ExtronPlayer'),playerUrl);
    const fresh=await watcher.resolve();
    assert.equal(fresh.url(),playerUrl);
    assert.notEqual(fresh,old);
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
