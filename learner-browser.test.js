const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { readSnapshot, applyAction, localActionAllowed, pageShowsPass, sameLearnerView } = require('./pw-learn-quiz');
const { recognizeQuizResult } = require('./lib/quiz-result');

async function act(page, name, mode = 'read', choice = false) {
  const view = await readSnapshot(page, mode);
  const target = (choice ? view.snapshot.choices : view.snapshot.buttons).find(control => control.name === name);
  assert.ok(target, `Observed control: ${name}`);
  const action = { action: choice ? 'answer-select' : 'click', targetId: target.id };
  assert.equal(localActionAllowed(action, view.snapshot, mode), true);
  await applyAction(page, action, view.snapshot, view.handles, mode);
  return view;
}

test('ordinary Launch course controls work while unsupported script launch links explain their blocker',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage();
  await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',body:`<title>Launch fixture</title>
   <button type="button" onclick="document.querySelector('h1').textContent='Lesson opened'">Launch course</button><h1>Course</h1>
   <a href="javascript:arbitraryLaunch()">Launch module</a><a href="javascript:arbitraryAccountAction()">Account</a>`}));
  await page.goto('https://fixture.invalid/course');
  const {readControls}=require('./pw-learn-quiz');
  const controls=await readControls(page,'button','b',true,'read');
  assert.equal(controls.listed.filter(control=>control.name==='Launch course').length,1);
  assert.ok(!controls.listed.some(control=>control.name==='Launch module'));
  assert.deepEqual(controls.unavailable,['Launch module: link format is not supported safely; open it manually, then resume.']);
  await act(page,'Launch course');assert.equal(await page.locator('h1').innerText(),'Lesson opened');
 }finally{await browser.close();}
});

test('Rise uses the current quiz card, selects labelled choices and reads the separate result', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>[role=checkbox]{display:inline-block;width:80px;height:25px}</style>
      <section class="quiz">
        <article class="quiz-card"><p>Question 1 of 23</p><button>SUBMIT</button></article>
        <article class="quiz-card quiz-card--active"><p>Question 2 of 23</p>
          <div role="checkbox" aria-labelledby="selected-label" tabindex="0" aria-checked="false"
            onkeydown="if(event.key===' ') this.setAttribute('aria-checked','true')"></div>
          <span id="selected-label">Device inventory</span>
          <button onclick="document.querySelector('.quiz-results').hidden=false">SUBMIT</button>
        </article>
        <section class="quiz-results" hidden><h2>Quiz Results</h2><p>Your score 91%</p><p>Passed</p><p>Passing</p><p>80%</p></section>
      </section>`);
    const initial = (await readSnapshot(page, 'quiz')).snapshot;
    assert.equal(initial.buttons.filter(button => button.name === 'SUBMIT').length, 1);
    assert.doesNotMatch(initial.text, /Question 1 of 23/);
    assert.equal(recognizeQuizResult(initial), null);
    await act(page, 'Device inventory', 'quiz', true);
    assert.equal((await readSnapshot(page, 'quiz')).snapshot.choices[0].checked, true);
    await act(page, 'SUBMIT', 'quiz');
    const result = recognizeQuizResult((await readSnapshot(page, 'quiz')).snapshot);
    assert.equal(result?.status, 'passed');
    assert.equal(result?.scorePercent, 91);
    assert.equal(result?.passingScorePercent, 80);
    await page.setContent(`<a class="nav-sidebar__outline-item__link" href="#lesson">Lesson</a>
      <main class="page-wrap" style="height:250px;overflow:auto"><h2>Lesson</h2><div style="height:1600px">Material</div></main>`);
    const { snapshot, handles } = await readSnapshot(page, 'read');
    await applyAction(page, { action: 'scroll', direction: 'down' }, snapshot, handles, 'read');
    assert.equal(await page.locator('.page-wrap').evaluate(el => el.scrollTop), 300);
  } finally { await browser.close(); }
});

test('Storyline matches a shadow button to the visible SVG with the same model identity', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>#group,button{position:absolute;left:10px;top:10px;width:150px;height:50px}</style>
      <button id="next" class="acc-shadow-el" data-represents="_player.slide.control12.control12" aria-label="Next"></button>
      <div class="slide-object" id="group" data-model-id="control12">
        <div class="slide-object" data-model-id="shape13"><svg width="150" height="50"><g class="eventable"><rect width="150" height="50" onclick="document.querySelector('output').textContent='Opened'"/></g></svg></div>
      </div><output></output>`);
    await act(page, 'Next');
    assert.equal(await page.locator('output').textContent(), 'Opened');
    await page.locator('button').evaluate(button => {
      button.textContent = '>';
      button.removeAttribute('aria-label');
      const duplicate = button.cloneNode(true);
      duplicate.id = 'duplicate';
      duplicate.setAttribute('data-represents', '_player.slide.alternate');
      button.before(duplicate);
    });
    assert.equal((await readSnapshot(page)).snapshot.buttons.filter(button => button.name === '>').length, 1);
    await page.locator('#group').evaluate(el => { el.dataset.modelId = 'unrelated'; });
    await page.locator('output').evaluate(el => { el.textContent = ''; });
    await assert.rejects(act(page, '>'), /Timeout/);
    assert.equal(await page.locator('output').textContent(), '');
  } finally { await browser.close(); }
});

test('Storyline uses the label beside a quiz checkbox and changes the actual selection', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>
      input,#graphic { position:absolute; margin:0; left:10px; top:10px; width:40px; height:40px }
      .acc-text { position:absolute; left:66px; top:14px; height:32px; opacity:0 }
      label { display:none }
    </style>
    <input id="choice" class="acc-shadow-el" data-represents="_player.slide.layer.answer.answer" type="checkbox">
    <label for="choice">Rectangle 24</label>
    <div class="acc-shadow-el acc-text" data-represents="_player.slide.layer.text">Poly Lens</div>
    <div id="graphic" class="slide-object" data-model-id="answer">
      <svg width="40" height="40"><g class="eventable"><rect width="40" height="40" onclick="document.querySelector('input').checked=true"/></g></svg>
    </div><script>document.querySelector('svg').addEventListener('mouseover', event => {
      const rect = event.target;
      if (!rect.matches('rect') || rect.dataset.redrawn) return;
      const fresh = rect.cloneNode(); fresh.dataset.redrawn = 'yes'; rect.replaceWith(fresh);
    });</script>`);
    await act(page, 'Poly Lens', 'quiz', true);
    assert.equal(await page.locator('#choice').isChecked(), true);
    assert.equal(await page.locator('rect').getAttribute('data-redrawn'), 'yes');
    await page.locator('label').evaluate(label => label.remove());
    const { snapshot } = await readSnapshot(page, 'quiz');
    assert.ok(snapshot.choices.some(choice => choice.name === 'Poly Lens' && choice.checked));
  } finally { await browser.close(); }
});

test('Storyline exposes a visible tab label while acting on the matching rectangle only', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>button, .slide-object { position:absolute; left:10px; top:10px; width:150px; height:50px }
      .acc-text { position:absolute; left:20px; top:21px; opacity:0 }</style>
      <button id="tab" class="acc-shadow-el" data-represents="_player.slide.layer.tab">Rectangle 6</button>
      <div class="acc-text" data-represents="_player.slide.layer.label">VESA mounting kit</div>
      <div class="slide-object" data-model-id="tab"><svg width="150" height="50"><g class="eventable">
        <rect width="150" height="50" onclick="document.querySelector('output').textContent='Opened'"/>
      </g></svg></div><output></output>`);
    await act(page, 'VESA mounting kit');
    assert.equal(await page.locator('output').textContent(), 'Opened');
  } finally { await browser.close(); }
});

test('Storyline verifies the displayed score against its passing threshold on the results slide', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<div id="slide-label" hidden>slide: Results Slide</div>
      <div class="slide-layer base-layer shown"><p>Your Score:</p><p id="score">100% (100 points)</p><p>Passing Score:</p><p>80% (80 points)</p></div>`);
    assert.equal(recognizeQuizResult((await readSnapshot(page, 'quiz')).snapshot).status, 'passed');
    await page.locator('#score').evaluate(el => { el.textContent = '70% (70 points)'; });
    assert.equal(recognizeQuizResult((await readSnapshot(page, 'quiz')).snapshot).status, 'failed');
    await page.locator('#slide-label').evaluate(el => { el.textContent = 'slide: Introduction'; });
    assert.equal(recognizeQuizResult((await readSnapshot(page, 'quiz')).snapshot), null);
  } finally { await browser.close(); }
});

test('Canon overlay identifies the sole hotspot without confusing navigation or ambiguous targets', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>.screenElement{width:260px;height:100px}button{width:40px;height:30px}</style>
      <div id="1_110_slide" class="screenElement image"><button class="invisibutton"></button></div>
      <div id="1_110_click1" class="screenElement box"><button class="invisibutton" onclick="document.querySelector('.instructionText').innerHTML='Scan and Store material opened'"></button></div>
      <div id="1_110_instruction_panel" class="screenElement box instructionpanel"><p class="instructionText">Take a look at <b>Scan and Store</b> by selecting it.</p>
      <div id="1_110_nextbtn" class="screenElement box nextbtn"><button class="invisibutton"></button></div></div>
      <div hidden><div id="1_110_click2" class="screenElement box"><button class="invisibutton"></button></div></div>`);
    const first = await readSnapshot(page);
    assert.match(first.snapshot.text, /Take a look at/);
    assert.ok(first.snapshot.buttons.some(b=>b.name==='Open topic: Scan and Store'));
    assert.ok(first.snapshot.buttons.some(b=>b.name==='Next'));
    assert.equal(first.snapshot.buttons.length,2);
    await page.locator('[hidden]').evaluate(el=>el.hidden=false);
    assert.ok(!(await readSnapshot(page)).snapshot.buttons.some(b=>b.name==='Open topic: Scan and Store'));
    await page.locator('[id="1_110_click2"]').evaluate(el=>el.parentElement.hidden=true);
    await act(page,'Open topic: Scan and Store');
    assert.match((await readSnapshot(page)).snapshot.text,/Scan and Store material opened/);
  } finally { await browser.close(); }
});

test('Canon visible result recognition ignores hidden, reverse-side and stale course evidence', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1000,height:850}});
    const summary = '<h1>Test Results - Example Learner</h1><table><tr><td>Questions on Test</td><td>20</td></tr><tr><td>Questions Correct</td><td>15</td></tr><tr><td>Questions Incorrect</td><td>5</td></tr><tr><td>Percent Correct</td><td>75%</td></tr><tr><td>Passing Score</td><td>70%</td></tr><tr><td>Pass/Fail:</td><td>Passed</td></tr><tr><td>Overall Score</td><td>75%(15 out of20)</td></tr></table>';
    await page.setContent(`<h1>Current course</h1><div hidden>${summary}</div><div style="transform:rotateY(180deg);backface-visibility:hidden">${summary}</div><div style="opacity:0">${summary}</div>`);
    let {snapshot} = await readSnapshot(page,'quiz');
    snapshot.text += '\nRetained memory: You passed this quiz';
    assert.equal(recognizeQuizResult(snapshot),null);
    await page.setContent('<iframe style="width:900px;height:700px"></iframe>');
    await page.frames()[1].setContent(summary);
    snapshot = (await readSnapshot(page,'quiz')).snapshot;
    assert.equal(pageShowsPass(snapshot),true);
    assert.equal(recognizeQuizResult(snapshot).scorePercent,75);
    assert.equal(recognizeQuizResult(snapshot).questionsCorrect,15);
    assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(snapshot)),'resultViews'),false);
    await page.frames()[1].locator('td').filter({hasText:/^Passed$/}).evaluate(el=>el.textContent='Failed');
    assert.equal(recognizeQuizResult((await readSnapshot(page,'quiz')).snapshot).status,'failed');
    await page.locator('iframe').evaluate(el=>el.style.cssText+=';transform:rotateY(180deg);backface-visibility:hidden');
    assert.equal(recognizeQuizResult((await readSnapshot(page,'quiz')).snapshot),null);
    await page.locator('iframe').evaluate(el=>el.style.cssText='width:900px;height:700px;opacity:0');
    assert.equal(recognizeQuizResult((await readSnapshot(page,'quiz')).snapshot),null);
  } finally { await browser.close(); }
});

test('learner process recognizes results and returns a resume prompt at the step limit', async () => {
  const net = require('node:net');
  const {spawn} = require('node:child_process');
  const server = net.createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port = server.address().port;
  await new Promise(resolve=>server.close(resolve));
  const browser = await chromium.launch({channel:'chrome',headless:true,args:[`--remote-debugging-port=${port}`]});
  try {
    const page = await browser.newPage();
    for (const status of ['Passed','Failed']) {
      await page.setContent(`<h1>Test Results</h1><p>Pass/Fail: ${status}</p><p>Percent Correct75%</p><p>Passing Score70%</p><button onclick="document.body.textContent='UNEXPECTED RETRY'">Retake quiz</button>`);
      const run = await new Promise((resolve,reject)=>{
        const child=spawn(process.execPath,['pw-learn-quiz.js','0'],{cwd:__dirname,env:{...process.env,VITRIOL_LEARNER_MODE:'quiz',PLAYWRIGHT_CDP_URL:`http://127.0.0.1:${port}`},stdio:['pipe','pipe','pipe']});
        let output='';let error='';
        const timer=setTimeout(()=>{child.kill();reject(new Error('Terminal result waited for a model response'));},15000);
        child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>error+=chunk);
        child.on('error',reject);child.on('exit',code=>{clearTimeout(timer);resolve({code,output,error});});
      });
      assert.equal(run.code,status==='Passed'?0:1,run.error);
      assert.doesNotMatch(run.output,/LEARNER_SNAPSHOT|LEARNER_QUESTION|repeated unchanged/);
      const payload=JSON.parse(run.output.match(/^AUTOMATION_RESULT (.+)$/m)[1]);
      assert.equal(payload.quizResult.status,status.toLowerCase());
      assert.equal(payload.quizResult.scorePercent,75);
      assert.equal(payload.completed,status==='Passed'?1:0);
      assert.match(await page.locator('body').innerText(),/Test Results/);
    }
    const courseUrl = `https://example.invalid/course?launch=${'a'.repeat(1100)}`;
    await page.route(courseUrl, route => route.fulfill({ contentType: 'text/html', body: '<h1>Course activity</h1><p>Read this slide, then continue.</p><button>Next</button>' }));
    await page.goto(courseUrl);
    const paused = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['pw-learn-quiz.js', '0'], {
        cwd: __dirname, env: { ...process.env, VITRIOL_LEARNER_MODE: 'quiz', PLAYWRIGHT_CDP_URL: `http://127.0.0.1:${port}` },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '', error = '';
      let sent = false;
      const timer = setTimeout(() => { child.kill(); reject(new Error('No step-limit pause')); }, 15000);
      child.stdout.on('data', chunk => {
        output += chunk;
        if (!sent && /^LEARNER_SNAPSHOT /m.test(output)) {
          sent = true;
          child.stdin.write('LEARNER_STOP Learner step cap reached\n');
        }
      });
      child.on('error', reject);
      child.stderr.on('data', chunk => {error += chunk;});
      child.on('exit', code => { clearTimeout(timer); resolve({ code, output, error }); });
    });
    assert.equal(paused.code, 1);
    assert.match(paused.output,/^LEARNER_QUESTION (.+)$/m,paused.error);
    const question = JSON.parse(paused.output.match(/^LEARNER_QUESTION (.+)$/m)[1]);
    assert.deepEqual(question.options, ['Resume from this page']);
    assert.equal(question.url, courseUrl);
  } finally {await browser.close();}
});

test('real browser reads nested course cards, collapse panels, icon modals and later long-page material', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 650 } });
    const inner = `<style>body{margin:0}#panel,#modal{display:none}</style><h1>Paper course</h1>
      <a href="#panel" onclick="document.querySelector('#panel').style.display='block'">GET THE STORY: TYPES OF PAPER</a>
      <a href="#panel" data-toggle="collapse" onclick="document.querySelector('#panel').style.display='block'">Getting the right paper</a>
      <div id="panel">Retained paper fact from an opened panel.</div>
      <button title="Paper quality" onclick="document.querySelector('#modal').style.display='block'"><img alt="Paper quality"></button>
      <div id="modal" role="dialog">Modal material about grain.<button onclick="this.parentElement.style.display='none'">Close</button></div>
      <a href="/logout">Log out</a>`;
    await page.setContent('<iframe style="width:950px;height:600px"></iframe>');
    const outer = page.frames()[1];
    await outer.setContent('<iframe style="width:900px;height:550px"></iframe>');
    await page.frames()[2].setContent(inner);
    let view = await readSnapshot(page);
    assert.ok(!view.snapshot.buttons.some(control => /log out/i.test(control.name)));
    assert.ok(!view.snapshot.text.includes('Retained paper fact'));
    await act(page, 'GET THE STORY: TYPES OF PAPER');
    view = await readSnapshot(page);
    assert.match(view.snapshot.text, /Retained paper fact/);
    await act(page, 'Getting the right paper');
    await act(page, 'Paper quality');
    assert.match((await readSnapshot(page)).snapshot.text, /Modal material about grain/);
    await act(page, 'Close');
    assert.doesNotMatch((await readSnapshot(page)).snapshot.text, /Modal material about grain/);

    await page.setContent(`<style>p{height:300px}</style><h1>Long lesson</h1>${Array.from({length:14}, (_, i) => `<p>Section ${i}: ${'introductory words '.repeat(70)}</p>`).join('')}<p>FINAL UNIQUE MATERIAL beyond the first six thousand characters.</p>`);
    const first = await readSnapshot(page);
    assert.doesNotMatch(first.snapshot.text, /FINAL UNIQUE/);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const later = await readSnapshot(page);
    assert.match(later.snapshot.text, /FINAL UNIQUE MATERIAL/);
    assert.equal(sameLearnerView(first.snapshot, later.snapshot), false);
    assert.match(later.snapshot.text, /Source:.*Long lesson/);
  } finally { await browser.close(); }
});

test('hidden persistent slides cannot starve later controls or misattribute the active topic', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1000,height:800}});
    await page.setContent('<iframe style="width:950px;height:750px"></iframe>');
    const frame = page.frames()[1];
    await frame.setContent(`<style>.card{position:relative;width:240px;height:80px;transform-style:preserve-3d}.card.flipped{transform:rotateY(180deg)}.face{position:absolute;inset:0;backface-visibility:hidden}.back{transform:rotateY(180deg)}</style>
      <section hidden><h1>GET INVOLVED: PROBLEMS WITH PRINTING</h1>${Array.from({length:150},(_,i)=>`<button>Hidden old control ${i}</button>`).join('')}</section>
      <h1 style="position:absolute;left:-5000px;top:0">GET INVOLVED: OLD OFFSCREEN TOPIC</h1>
      <h1>GET THE STORY: TYPES OF PAPER</h1>
      <div class="card"><div class="face front" role="button" onclick="this.parentElement.classList.add('flipped')">Open paper card</div><div class="face back" role="button" onclick="this.parentElement.classList.remove('flipped')">Paper card back: Reverse-side material</div></div>
      <a href="javascript:;" onclick="document.querySelector('#panel').hidden=false">Getting the right paper</a><div id="panel" hidden>Opened accordion material</div>
      <a href="javascript:;" onclick="document.querySelector('#status').textContent='Next lesson selected'">Next</a><output id="status"></output>
      <div id="speech" class="dki-element-content speech-bubble" tabindex="1" style="cursor:pointer">Sarah: hear about paper quality</div><output id="speech-status"></output>
      <img id="quality-icon" class="dki-element-content pngFix hasRollover" tabindex="-1" alt="" width="32" height="32" style="cursor:pointer">
      <img class="dki-element-content hasRollover" alt="Not interactive" width="32" height="32" style="cursor:auto">
      <div id="quality-modal" hidden>Modal fact about paper quality retained for later questions.<button type="button" onclick="this.parentElement.hidden=true">Close</button></div>
      <a href="javascript:alert('bad')">Unsafe script link</a><a href="javascript:;alert('bad')">Unsafe appended script</a>
      ${Array.from({length:45},(_,i)=>`<button type="button">Extra course control ${i}</button>`).join('')}`);
    await frame.evaluate(() => {
      document.querySelector('#speech').addEventListener('click',() => document.querySelector('#speech-status').textContent='Sarah speech bubble opened');
      document.querySelector('#quality-icon').addEventListener('click',() => document.querySelector('#quality-modal').hidden=false);
    });
    const before = await readSnapshot(page);
    assert.equal(before.snapshot.buttons.length,40);
    assert.ok(before.snapshot.buttons.some(control=>control.name==='Next'));
    assert.ok(before.snapshot.buttons.some(control=>control.name==='Getting the right paper'));
    assert.ok(before.snapshot.buttons.some(control=>control.name==='Open paper card'));
    assert.ok(before.snapshot.buttons.some(control=>control.name==='Sarah: hear about paper quality'));
    assert.ok(before.snapshot.buttons.some(control=>control.name==='Course information icon 1'));
    assert.ok(!before.snapshot.buttons.some(control=>control.name==='Not interactive'));
    assert.ok(!before.snapshot.buttons.some(control=>/Hidden old|Paper card back|Unsafe/.test(control.name)));
    assert.match(before.snapshot.text,/Source:.*GET THE STORY: TYPES OF PAPER/);
    assert.doesNotMatch(before.snapshot.text,/GET INVOLVED|Reverse-side material/);
    await act(page,'Open paper card');
    const flipped = await readSnapshot(page);
    assert.ok(!flipped.snapshot.buttons.some(control=>control.name==='Open paper card'));
    assert.ok(flipped.snapshot.buttons.some(control=>control.name==='Paper card back: Reverse-side material'));
    assert.match(flipped.snapshot.text,/Reverse-side material/);
    await act(page,'Getting the right paper');
    assert.match((await readSnapshot(page)).snapshot.text,/Opened accordion material/);
    await act(page,'Next');
    assert.match((await readSnapshot(page)).snapshot.text,/Next lesson selected/);
    await act(page,'Sarah: hear about paper quality');
    assert.match((await readSnapshot(page)).snapshot.text,/Sarah speech bubble opened/);
    await act(page,'Course information icon 1');
    const capturedModal = (await readSnapshot(page)).snapshot;
    assert.match(capturedModal.text,/Modal fact about paper quality retained for later questions/);
    await act(page,'Close');
    assert.doesNotMatch((await readSnapshot(page)).snapshot.text,/Modal fact about paper quality retained for later questions/);
    assert.match(capturedModal.text,/Modal fact about paper quality retained for later questions/);
  } finally { await browser.close(); }
});

test('DKI rollover icons activate without hover and keep a stable logical name after an actual hover swap', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:900,height:600}});
    await page.setContent(`<h1>Paper quality</h1><div id="icon-box" style="position:relative;width:64px;height:64px"><img id="content_148383" class="dki-element-content pngFix hasRollover" alt="" tabindex="-1" width="64" height="64" style="cursor:pointer"></div>
      <img id="content_999" class="dki-element-content hasRollover" alt="Hidden unrelated icon" width="64" height="64" style="cursor:pointer;display:none">
      <img id="orphan_rollover" class="dki-element-content dki-image-rollover" data-id="888" width="32" height="32">
      <div id="modal" hidden>Captured paper-quality modal facts.<button type="button" onclick="this.parentElement.hidden=true">Close</button></div>`);
    await page.evaluate(() => {
      window.hoverCount=0;window.hiddenClicks=0;
      const base=document.querySelector('#content_148383');
      const open=()=>document.querySelector('#modal').hidden=false;
      base.addEventListener('click',open);
      document.querySelector('#content_999').addEventListener('click',()=>window.hiddenClicks++);
      base.addEventListener('mouseover',()=>{
        window.hoverCount++;
        let clone=document.querySelector('#content_148383_rollover');
        if(!clone){
          clone=document.createElement('img');clone.id='content_148383_rollover';clone.className='dki-element-content pngFix dki-image-rollover';clone.dataset.id='148383';clone.width=64;clone.height=64;clone.style.cssText='position:absolute;inset:0;cursor:pointer';
          clone.addEventListener('click',open);document.querySelector('#icon-box').append(clone);
        }
        base.style.display='none';
      });
    });
    const initial=await readSnapshot(page);
    assert.deepEqual(initial.snapshot.buttons.map(control=>control.name),['Course information icon 1']);
    await act(page,'Course information icon 1');
    assert.equal(await page.evaluate(()=>window.hoverCount),0,'activation must avoid the pointer hover that replaces the base image');
    assert.match((await readSnapshot(page)).snapshot.text,/Captured paper-quality modal facts/);
    await act(page,'Close');
    const box=await page.locator('#content_148383').boundingBox();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.locator('#content_148383_rollover').waitFor({state:'visible'});
    assert.equal(await page.locator('#content_148383').isVisible(),false);
    const hovered=await readSnapshot(page);
    assert.deepEqual(hovered.snapshot.buttons,initial.snapshot.buttons);
    assert.equal(sameLearnerView(hovered.snapshot,initial.snapshot),true);
    await assert.rejects(applyAction(page,{action:'click',targetId:initial.snapshot.buttons[0].id},initial.snapshot,initial.handles),/target changed/);
    await applyAction(page,{action:'click',targetId:hovered.snapshot.buttons[0].id},hovered.snapshot,hovered.handles);
    assert.match((await readSnapshot(page)).snapshot.text,/Captured paper-quality modal facts/);
    await act(page,'Close');
    assert.doesNotMatch((await readSnapshot(page)).snapshot.text,/Captured paper-quality modal facts/);
    assert.equal(await page.evaluate(()=>window.hiddenClicks),0);
  } finally {await browser.close();}
});

test('curriculum scrolling offers later modules before the control caps and ignores passive cso-frame containers', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:900,height:400}});
    await page.setContent(`<style>body{margin:0}a.module{display:block;height:28px;line-height:28px}header{position:fixed;top:0;right:0;background:white}</style><header><output id="selected">No module chosen</output></header>
      <div data-toggle="cso-frame" class="treeRoot"><h1>Long curriculum</h1>
      ${Array.from({length:160},()=>'<div data-toggle="cso-frame" class="cso-placeholder">100%</div>').join('')}
      <button type="button" data-toggle="cso-frame" onclick="document.querySelector('#selected').textContent='Overview opened'">Course overview</button>
      ${Array.from({length:150},(_,i)=>`<a class="module" href="javascript:;" onclick="document.querySelector('#selected').textContent='Module ${i+1} opened'">Open module ${String(i+1).padStart(3,'0')}</a>`).join('')}</div>`);
    const before = await readSnapshot(page);
    assert.equal(before.snapshot.buttons.length,40);
    assert.ok(before.snapshot.buttons.some(control=>control.name==='Course overview'),'a real cso-frame button must remain actionable');
    assert.ok(before.snapshot.buttons.some(control=>control.name==='Open module 001'));
    assert.ok(!before.snapshot.buttons.some(control=>control.name==='Open module 150'));
    assert.ok(before.snapshot.buttons.every(control=>control.name==='Course overview'||/^Open module \d{3}$/.test(control.name)),'passive progress/tree containers must not consume controls');
    assert.equal(sameLearnerView(before.snapshot,(await readSnapshot(page)).snapshot),true);
    for(let index=0;index<30;index+=1) await applyAction(page,{action:'scroll'},before.snapshot,before.handles);
    const after = await readSnapshot(page);
    assert.equal(after.snapshot.buttons.length,40);
    assert.ok(after.snapshot.buttons.some(control=>control.name==='Open module 150'),'viewport priority must run before both the 120-candidate and 40-control caps');
    assert.ok(after.snapshot.buttons.some(control=>control.name==='Open module 001'),'offscreen course controls remain a fallback');
    assert.equal(sameLearnerView(after.snapshot,(await readSnapshot(page)).snapshot),true);
    await act(page,'Open module 150');
    assert.equal(await page.locator('#selected').textContent(),'Module 150 opened');
  } finally {await browser.close();}
});

test('real answer, form Next, final Submit and visible pass; old mode cannot submit', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<h1>Quiz question</h1><form onsubmit="event.preventDefault();if(this.choice.value==='correct'){document.querySelector('#question').hidden=true;document.querySelector('#summary').hidden=false}">
      <div id="question"><label><input type="radio" name="choice" value="correct">Correct material answer</label><label><input type="radio" name="choice" value="wrong">Other answer</label><input type="submit" value="Next »"></div></form>
      <div id="summary" hidden><p>Summary</p><button onclick="document.body.innerHTML='<h1>Quiz result</h1><p>You passed this quiz. Your score: 100%</p>'">Submit quiz</button></div>`);
    let view = await readSnapshot(page, 'quiz');
    const next = view.snapshot.buttons.find(control => control.name === 'Next »');
    assert.equal(next.kind, 'quiz-navigation');
    assert.equal(localActionAllowed({action:'click', targetId: next.id}, view.snapshot), false);
    assert.equal((await readSnapshot(page)).snapshot.buttons.some(control => control.name === 'Next »'), false);
    await act(page, 'Correct material answer', 'quiz', true);
    await act(page, 'Next »', 'quiz');
    view = await readSnapshot(page, 'quiz');
    const submit = view.snapshot.buttons.find(control => control.name === 'Submit quiz');
    assert.equal(submit.kind, 'submission');
    assert.equal(localActionAllowed({action:'click',targetId:submit.id}, {...view.snapshot, mode:'quiz', submissionAuthorized:true}), false);
    assert.equal(pageShowsPass(view.snapshot), false);
    await act(page, 'Submit quiz', 'quiz');
    assert.equal(pageShowsPass((await readSnapshot(page, 'quiz')).snapshot), true);
    await page.setContent('<h1>Quiz result</h1><p>You have not passed. Your score: 100%</p>');
    assert.equal(pageShowsPass((await readSnapshot(page, 'quiz')).snapshot), false);
  } finally { await browser.close(); }
});

test('radio snapshots expose checked state so a model selects once then advances', async () => {
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent(`<h1>Question 1 of 20</h1><label><input type="radio" name="answer" value="a">Answer A</label><label><input type="radio" name="answer" value="b">Answer B</label><button type="button" onclick="document.querySelector('h1').textContent='Question 2 of 20'">Next »</button><button type="button"><input type="checkbox" checked>Choice wrapper</button>`);
    let view=await readSnapshot(page,'quiz');
    assert.deepEqual(view.snapshot.choices.filter(choice=>choice.id.startsWith('c')).map(choice=>choice.checked),[false,false]);
    assert.equal(view.snapshot.buttons.find(control=>control.name==='Choice wrapper').checked,true);
    const next=view.snapshot.buttons.find(control=>control.name==='Next »');
    assert.equal(localActionAllowed({action:'click',targetId:next.id},view.snapshot,'quiz'),false);
    const model=snapshot=>snapshot.choices.some(choice=>choice.id.startsWith('c')&&choice.checked===true)?{action:'click',targetId:snapshot.buttons.find(control=>control.name==='Next »').id}:{action:'answer-select',targetId:snapshot.choices.find(choice=>choice.name==='Answer A').id};
    await applyAction(page,model(view.snapshot),view.snapshot,view.handles,'quiz');
    view=await readSnapshot(page,'quiz');
    assert.equal(view.snapshot.choices.find(choice=>choice.name==='Answer A').checked,true);
    assert.equal(localActionAllowed({action:'answer-select',targetId:view.snapshot.choices.find(choice=>choice.name==='Answer A').id},view.snapshot,'quiz'),false);
    await applyAction(page,model(view.snapshot),view.snapshot,view.handles,'quiz');
    assert.match((await readSnapshot(page,'quiz')).snapshot.text,/Question 2 of 20/);
    await page.setContent('<h1>Question 2 of 20</h1><div role="radio">Unknown custom choice state</div><button type="button">Next</button>');
    const legacy=await readSnapshot(page,'quiz');
    assert.equal(legacy.snapshot.choices[0].checked,undefined);
    assert.equal(localActionAllowed({action:'click',targetId:legacy.snapshot.buttons[0].id},legacy.snapshot,'quiz'),true);
  } finally {await browser.close();}
});

test('scroll directions and literal find-text inspect rendered course text with nonfatal missing feedback', async () => {
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:900,height:400}});
    await page.setContent(`<h1>Opening overview</h1>${'<p style="height:100px">Earlier lesson material</p>'.repeat(18)}<p>Needle caliper material</p>${'<p style="height:100px">Later lesson material</p>'.repeat(8)}`);
    const initial=await readSnapshot(page);
    await applyAction(page,{action:'find-text',text:'Needle caliper material'},initial.snapshot,initial.handles);
    const found=await readSnapshot(page);
    assert.match(found.snapshot.text,/Found rendered text: Needle caliper material/);
    const position=await page.evaluate(()=>scrollY);
    assert.ok(position>0);
    await applyAction(page,{action:'scroll',direction:'up'},found.snapshot,found.handles);
    const up=await page.evaluate(()=>scrollY);assert.ok(up<position);
    await applyAction(page,{action:'scroll'},found.snapshot,found.handles);
    assert.ok(await page.evaluate(()=>scrollY)>up);
    await applyAction(page,{action:'find-text',text:'javascript:window.unwantedExecution=true'},found.snapshot,found.handles);
    assert.match((await readSnapshot(page)).snapshot.text,/Text was not found in rendered course content/);
    assert.equal(await page.evaluate(()=>window.unwantedExecution),undefined);
  } finally {await browser.close();}
});

test('capture attaches one bounded viewport JPEG and skips visible password/auth forms', async () => {
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:800,height:400}});
    await page.setContent('<h1>Course diagram</h1><p>A visible diagram explanation.</p>');
    let captures=0,oversize=false,captured;
    const context=page.context(),createSession=context.newCDPSession.bind(context);
    context.newCDPSession=async target=>{
      const session=await createSession(target),send=session.send.bind(session);
      session.send=async(method,params)=>{
        assert.ok(!/setDeviceMetricsOverride|setPageScaleFactor/.test(method));
        if(method!=='Page.captureScreenshot')return send(method,params);
        captures++;
        if(oversize)return{data:Buffer.concat([Buffer.from(captured,'base64'),Buffer.alloc(900_000)]).toString('base64')};
        const result=await send(method,params);captured=result.data;return result;
      };
      return session;
    };
    const initial=await readSnapshot(page);assert.equal(captures,0);
    await applyAction(page,{action:'capture'},initial.snapshot,initial.handles);
    const first=await readSnapshot(page);const second=await readSnapshot(page);
    assert.match(first.snapshot.image,/^data:image\/jpeg;base64,/);
    assert.ok(first.snapshot.image.length<=900_000);
    assert.equal(Buffer.from(first.snapshot.image.split(',')[1],'base64').readUInt16BE(0),0xffd8);
    assert.equal(second.snapshot.image,undefined);assert.equal(captures,1);
    assert.equal(sameLearnerView(first.snapshot,second.snapshot),true);
    assert.equal(sameLearnerView(first.snapshot,{...second.snapshot,text:'Changed course content'}),false);
    await applyAction(page,{action:'capture'},second.snapshot,second.handles);
    const repeated = await readSnapshot(page);
    assert.equal(repeated.snapshot.screenshotBlocked,true);
    assert.match(repeated.snapshot.text,/visible course page is unchanged/);
    assert.equal(captures,1);
    await page.setContent('<form><label>Password<input type="password" value="fixture-only-secret"></label></form>');
    const login = await readSnapshot(page);
    await applyAction(page,{action:'capture'},login.snapshot,login.handles);
    const blocked=await readSnapshot(page);assert.equal(blocked.snapshot.image,undefined);assert.equal(captures,1);
    assert.match(blocked.snapshot.text,/Screenshot skipped/);
    assert.doesNotMatch(blocked.snapshot.text,/fixture-only-secret/);
    await page.setContent('<h1>Course view</h1>');
    oversize=true;
    const changed = await readSnapshot(page);
    await applyAction(page,{action:'capture'},changed.snapshot,changed.handles);
    const oversized=await readSnapshot(page);assert.equal(oversized.snapshot.image,undefined);assert.match(oversized.snapshot.text,/exceeds the size limit/);
  } finally {await browser.close();}
});

test('outlines inventory hidden topics with concrete canonical source URLs without claiming they were read', async () => {
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const context=await browser.newContext();
    await context.route('https://course.invalid/**',route=>{
      const url=new URL(route.request().url());
      const body=url.pathname.endsWith('LMS3.aspx')?`<h1>Generic course wrapper</h1>${['2427/PaperTheory.html','2428/Chapter.html','2429/Chapter.html','2430/Chapter.html','2431/Chapter.html'].map(path=>`<iframe src="/content/${path}?session=fixture#topic" style="width:500px;height:200px"></iframe>`).join('')}`
        :url.pathname.includes('EvalLaunch')?'<h1>Question 1 of 20</h1><h2>Assessment only</h2>'
        :`<title>Actual course source</title><h1>Paper theory</h1><section hidden><h2>Hidden unvisited topic</h2></section>${Array.from({length:70},(_,i)=>`<h2>Topic ${i}</h2>`).join('')}`;
      return route.fulfill({contentType:'text/html',body});
    });
    const page=await context.newPage();await page.goto('https://course.invalid/lms/scorm/clientLMS/LMS3.aspx?token=fixture');
    const view=await readSnapshot(page);
    assert.equal(view.snapshot.outlines.length,4);
    assert.equal(view.snapshot.outlines[0].url,'https://course.invalid/content/2427/PaperTheory.html');
    assert.ok(view.snapshot.outlines.every(outline=>!/[?#]/.test(outline.url)&&outline.topics.length<=60&&outline.topics.every(topic=>topic.length<=160)));
    assert.ok(view.snapshot.outlines[0].topics.includes('Hidden unvisited topic'));
    assert.doesNotMatch(view.snapshot.text,/Hidden unvisited topic/);
    await page.goto('https://course.invalid/EvalLaunch.aspx');
    const assessment=await readSnapshot(page,'quiz');assert.equal(assessment.snapshot.outlines,undefined);assert.match(assessment.snapshot.text,/Question 1 of 20/);
  } finally {await browser.close();}
});

test('observed WebForms assessment anchors navigate only in quiz mode and reject arbitrary script or external actions', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    const options = target => `javascript:WebForm_DoPostBackWithOptions(new WebForm_PostBackOptions("${target}", "", true, "", "", false, true));`;
    await page.setContent(`<h1 id="question">Question 1</h1><label><input type="radio" name="answer" value="correct">Correct answer</label><label><input type="radio" name="answer" value="other">Other answer</label>
      <a role="button" href="javascript:__doPostBack('ac$SaveButton','')" onclick="javascript:stopCountdown();">Save / Return Later</a>
      <a role="button" href='${options('ac$ReviewButton')}'>Summary</a><a role="button" href='${options('ac$NextButton')}'>Next »</a>
      <a role="button" href="javascript:alert(1)">Arbitrary script</a>
      <a role="button" href=" &#x09;javascript:alert(1)">Whitespace script</a>
      <a role="button" href='${options('ac$NextButton')}alert(1)'>Appended script</a>
      <a role="button" href='javascript:WebForm_DoPostBackWithOptions(new WebForm_PostBackOptions("ac$NextButton", "", true, "", "https://evil.invalid/submit", false, true));'>External action</a>
      <a role="button" href="javascript:__doPostBack('ac$DeleteAccountButton','')">Misleading target</a>
      <a role="button" href="javascript:__doPostBack('ac$NextButton','nonempty')">Nonempty argument</a>
      <a href='${options('ac$NextButton')}'>Missing button role</a>`);
    await page.evaluate(() => {
      window.stopCountdown = () => {window.countdownStopped=true;};
      window.WebForm_PostBackOptions = function(eventTarget,eventArgument,validation,validationGroup,actionUrl,trackFocus,clientSubmit) {Object.assign(this,{eventTarget,eventArgument,validation,validationGroup,actionUrl,trackFocus,clientSubmit});};
      window.__doPostBack = target => {
        if(target==='ac$NextButton' && document.querySelector('input[value=correct]').checked) document.querySelector('#question').textContent='Question 2';
        if(target==='ac$ReviewButton') document.querySelector('#question').textContent='Quiz summary';
        if(target==='ac$SaveButton') document.querySelector('#question').textContent='Quiz saved';
      };
      window.WebForm_DoPostBackWithOptions = options => window.__doPostBack(options.eventTarget);
    });
    const quiz = await readSnapshot(page,'quiz');
    assert.deepEqual(quiz.snapshot.buttons.map(control=>control.name),['Save / Return Later','Summary','Next »']);
    for(const target of quiz.snapshot.buttons) {
      assert.equal(target.kind,'quiz-navigation');
      assert.equal(localActionAllowed({action:'click',targetId:target.id},quiz.snapshot),false);
    }
    assert.deepEqual((await readSnapshot(page,'read')).snapshot.buttons,[]);
    await act(page,'Correct answer','quiz',true);
    await act(page,'Next »','quiz');
    await page.waitForFunction(expected=>document.querySelector('#question')?.textContent===expected,'Question 2',{timeout:5000});
    assert.equal(await page.locator('#question').textContent(),'Question 2');
    await act(page,'Summary','quiz');
    await page.waitForFunction(expected=>document.querySelector('#question')?.textContent===expected,'Quiz summary',{timeout:5000});
    assert.equal(await page.locator('#question').textContent(),'Quiz summary');
    await act(page,'Save / Return Later','quiz');
    await page.waitForFunction(expected=>document.querySelector('#question')?.textContent===expected,'Quiz saved',{timeout:5000});
    assert.equal(await page.locator('#question').textContent(),'Quiz saved');
    assert.equal(await page.evaluate(()=>window.countdownStopped),true);
  } finally {await browser.close();}
});

test('stale observed target cannot be clicked after its label changes', async () => {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  try {
    const page = await browser.newPage();
    await page.setContent('<button>Open topic</button>');
    const view = await readSnapshot(page);
    await page.locator('button').evaluate(el => el.textContent = 'Delete account');
    await assert.rejects(applyAction(page, {action:'click',targetId:view.snapshot.buttons[0].id}, view.snapshot, view.handles), /changed/);
    await page.setContent('<a href="https://academy.netgear.com/mod/url/view.php?id=36">Module lesson</a>');
    const lesson = await readSnapshot(page);
    assert.ok(lesson.snapshot.buttons.some(control=>control.name==='Module lesson'));
    await page.getByRole('link').evaluate(el => el.href='https://academy.netgear.com/mod/quiz/view.php?id=36');
    await assert.rejects(applyAction(page, {action:'click',targetId:lesson.snapshot.buttons[0].id}, lesson.snapshot, lesson.handles), /cannot open an assessment/);
    assert.deepEqual((await readSnapshot(page)).snapshot.buttons,[]);
  } finally { await browser.close(); }
});

test('NETGEAR attempts use the visible response form and the page counter', async () => {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  try {
    const page = await browser.newPage();
    await page.route('https://academy.netgear.com/**',route=>route.fulfill({contentType:'text/html',body:`
      <title>Module 3 Quiz (page 2 of 3) | NETGEAR Academy</title>
      <button>Unrelated menu</button>
      <form id="responseform"><div class="que">
        <div class="qtext">Select the supported connection.</div>
        <label><input type="radio" name="answer">First option</label>
        <label><input type="radio" name="answer">Second option</label>
      </div><input type="submit" value="Next page"></form>
    `}));
    await page.goto('https://academy.netgear.com/mod/quiz/attempt.php?attempt=123&page=1');
    const {snapshot} = await readSnapshot(page,'quiz');
    assert.equal(snapshot.question.number,2);
    assert.equal(snapshot.question.total,3);
    assert.equal(snapshot.question.stem,'Select the supported connection.');
    assert.deepEqual(snapshot.buttons.map(button=>button.name),['Next page']);
    assert.equal(snapshot.choices.length,2);
  } finally { await browser.close(); }
});

test('observed existing course tabs can be selected and revisited; unrelated origins and stale tabs are refused', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const context = await browser.newContext();
    await context.route('**/*',route=>{ const path = new URL(route.request().url()).pathname; return route.fulfill({contentType:'text/html',body:`<title>${path.includes('/lms/scorm/')?'':path.includes('quiz')?'Paper assessment':'Paper course curriculum'}</title><p>Course page material</p>`}); });
    const course = await context.newPage(); await course.goto('https://course.invalid/learning');
    const quiz = await context.newPage(); await quiz.goto('https://course.invalid/quiz');
    const unrelated = await context.newPage(); await unrelated.goto('https://other.invalid/quiz');
    const lesson = await context.newPage(); await lesson.goto('https://course.invalid/lms/scorm/clientLMS/LMS3.aspx?lesson=paper');
    const observed = await readSnapshot(course,'quiz');
    assert.equal(observed.snapshot.tabs.length,2);
    assert.ok((await readSnapshot(course,'read')).snapshot.tabs.every(tab=>!tab.url.endsWith('/quiz')));
    assert.equal(observed.snapshot.tabs[0].name,'Paper assessment');
    const action = {action:'select-tab',targetId:observed.snapshot.tabs[0].id};
    assert.equal(await applyAction(course,action,observed.snapshot,observed.handles,'quiz'),quiz);
    const back = await readSnapshot(quiz,'quiz');
    const lessonTab = back.snapshot.tabs.find(tab=>tab.url.includes('/lms/scorm/clientLMS/LMS3.aspx'));
    assert.equal(lessonTab.name,'Course page');
    assert.equal(await applyAction(quiz,{action:'select-tab',targetId:lessonTab.id},back.snapshot,back.handles,'quiz'),lesson);
    assert.equal(await applyAction(quiz,{action:'select-tab',targetId:back.snapshot.tabs[0].id},back.snapshot,back.handles,'quiz'),course);
    assert.equal(localActionAllowed(action,{...observed.snapshot,tabs:[{...observed.snapshot.tabs[0],url:'https://other.invalid/quiz'}]},'quiz'),false);
    await quiz.goto('https://course.invalid/changed');
    await assert.rejects(applyAction(course,action,observed.snapshot,observed.handles,'quiz'),/tab changed/);
  } finally { await browser.close(); }
});

test('answer labels remain selectable; Home is course navigation and read mode excludes attempt controls', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    const attempts = ['Start Quiz','Begin the Test','Launch Assessment','Retake','Retry quiz'];
    await page.setContent(`<button type="button">Home</button><button type="button">Delete account</button>${attempts.map(name=>`<button type="button">${name}</button>`).join('')}${['Password','Delete','Exit','Account'].map((name,i)=>`<label><input type="checkbox" id="c${i}">${name}</label>`).join('')}`);
    const read = await readSnapshot(page);
    assert.ok(read.snapshot.buttons.some(control=>control.name==='Home'));
    assert.ok(!read.snapshot.buttons.some(control=>attempts.includes(control.name)||control.name==='Delete account'));
    const quiz = await readSnapshot(page,'quiz');
    for(const name of attempts) {
      const target = quiz.snapshot.buttons.find(control=>control.name===name);
      assert.equal(target.kind,'quiz-navigation');
      assert.equal(localActionAllowed({action:'click',targetId:target.id},quiz.snapshot),false);
      assert.equal(localActionAllowed({action:'click',targetId:target.id},quiz.snapshot,'quiz'),true);
    }
    for(const name of ['Password','Delete','Exit','Account']) await act(page,name,'quiz',true);
    await act(page,'Home');
  } finally { await browser.close(); }
});

test('observed no-op JavaScript anchors open course panels and popups; arbitrary JavaScript links stay excluded', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const context = await browser.newContext();
    await context.route('https://course.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<h1>Course lesson</h1>'}));
    const page = await context.newPage();
    await page.setContent(`<a href="javascript:void(0);" onclick="document.querySelector('#panel').hidden=false">Open curriculum</a><div id="panel" hidden>Opened course material</div>
      <a href="javascript: void( 0 )" onclick="window.open('https://course.invalid/lesson','_blank')">Open lesson</a>
      <a href="javascript:alert('bad')">Run arbitrary script</a><a href="javascript:void(1)">Not a no-op</a><a href="javascript:void(0);">Delete account</a>`);
    const observed = await readSnapshot(page);
    assert.deepEqual(observed.snapshot.buttons.map(control=>control.name),['Open curriculum','Open lesson']);
    await act(page,'Open curriculum');
    assert.match((await readSnapshot(page)).snapshot.text,/Opened course material/);
    const popup = page.waitForEvent('popup');
    await act(page,'Open lesson');
    const lesson = await popup;
    await lesson.waitForURL('https://course.invalid/lesson');
    await lesson.waitForLoadState('domcontentloaded');
    assert.equal(lesson.url(),'https://course.invalid/lesson');
  } finally { await browser.close(); }
});

test('a failed result preserves feedback and refuses automatic retake', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    await page.setContent(`<h1>Quiz result</h1><p>You did not pass. Review feedback: use the retained amber calibration fact.</p><button onclick="document.body.textContent='Unexpected retake'">Retake quiz</button>`);
    const view = await readSnapshot(page,'quiz');
    const target=view.snapshot.buttons.find(control=>control.name==='Retake quiz');
    const action={action:'click',targetId:target.id};
    assert.equal(recognizeQuizResult(view.snapshot).status,'failed');
    assert.match(recognizeQuizResult(view.snapshot).evidence[0],/amber calibration fact/);
    assert.equal(localActionAllowed(action,view.snapshot,'quiz'),false);
    await assert.rejects(applyAction(page,action,view.snapshot,view.handles,'quiz'),/not allowed/);
    assert.match(await page.locator('body').innerText(),/did not pass/);
  } finally {await browser.close();}
});

test('mixed Canon answers share forty slots with visible radios and checkboxes first', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:900,height:600}});
    await page.setContent('<style>label{display:block;height:50px}</style>'+Array.from({length:83},(_,i)=>
      `<label><input type="${i<47?'radio':'checkbox'}">Answer ${i}</label>`).join(''));
    await page.evaluate(()=>scrollTo(0,45*50));
    const view=await readSnapshot(page,'quiz');
    const visible=await page.locator('input').evaluateAll(els=>els.filter(el=>{
      const r=el.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight;
    }).map(el=>el.parentElement.textContent));
    assert.equal(view.snapshot.choices.length,40);
    assert.deepEqual(view.snapshot.choices.slice(0,visible.length).map(c=>c.name),visible);
    const target=view.snapshot.choices.find(c=>c.name==='Answer 48');
    assert.match(target.id,/^k/);
    await applyAction(page,{action:'answer-select',targetId:target.id},view.snapshot,view.handles,'quiz');
    assert.equal(await page.getByLabel('Answer 48',{exact:true}).isChecked(),true);
  } finally { await browser.close(); }
});
