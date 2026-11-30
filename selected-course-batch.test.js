const assert = require('node:assert/strict');
const test = require('node:test');
const {chromium} = require('playwright');
const {runSelectedBatch} = require('./lib/selected-course-batch');
const {fastQuizAdvance} = require('./pw-learn-quiz');

test('selected batches use visible normal launches and require fresh roster completion', async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const origin = 'https://hpi-external.sabacloud.com';
  try {
    for (const kind of ['certification','class']) {
      const context = await browser.newContext();
      const address = origin + (kind === 'certification' ? '/me/ledetail/crtfyfixture' : '/me/learningeventdetail/coursfixture');
      const completed = new Set(['Intro']);
      const opened = [];
      const titles = ['Intro','Lesson','Quiz','Unselected'];
      await context.route('**/*', route => {
        const roster = titles.map(title => {
          const done = completed.has(title);
          const label = kind === 'certification'
            ? `${done ? 'Print certificate for' : 'Launch WBT'} ${title}`
            : `${done ? 'View results' : 'Launch'} for ${title}`;
          const status = done ? 'Successful' : 'Registered';
          return `<section><p>${title} ${status} ${title === 'Quiz' ? 'Exam/Test' : ''}</p>
            <button title="${label}" aria-label="${label}" onclick="location.href='${origin}/fixture/${title}'">${done ? 'Print certificate' : 'Launch'}</button></section>`;
        }).join('');
        return route.fulfill({contentType:'text/html',body:route.request().url() === address ? roster : '<h1>Learning activity</h1>'});
      });
      const page = await context.newPage();
      await page.goto(address);
      const runModule = async modulePage => {
        const title = modulePage.url().split('/').at(-1);
        opened.push(title);
        completed.add(title);
        await modulePage.goto(address);
        return {code:0,result:{total:1,completed:1}};
      };
      const reading = await runSelectedBatch(page,{kind,titles:['Intro','Lesson','Quiz'],assessmentApproved:false},{runModule});
      assert.deepEqual(opened,['Lesson']);
      assert.equal(reading.completed,2);
      assert.equal(reading.failures[0].title,'Quiz');
      const approved = await runSelectedBatch(page,{kind,titles:['Intro','Lesson','Quiz'],assessmentApproved:true},{runModule});
      assert.deepEqual(opened,['Lesson','Quiz']);
      assert.equal(approved.completed,3);
      await context.close();
    }
  } finally { await browser.close(); }
});

test('fast quiz navigation needs an exact previously checked radio and an intermediate Next', () => {
  const radio = {id:'c1',name:'Observed option',answerKind:'radio',groupId:'group',checked:true};
  const answer = {questionId:'question',targetId:radio.id,name:radio.name,groupId:radio.groupId};
  const view = {question:{id:'question',number:1,total:2},choices:[radio,{...radio,id:'c2',checked:false}],
    buttons:[{id:'b1',name:'Next',kind:'quiz-navigation'}]};
  assert.deepEqual(fastQuizAdvance(view,answer),{action:'click',targetId:'b1'});
  assert.equal(fastQuizAdvance(view,null),null);
  assert.equal(fastQuizAdvance({...view,question:{...view.question,number:2}},answer),null);
  assert.equal(fastQuizAdvance({...view,buttons:[{id:'b2',name:'Submit',kind:'submission'}]},answer),null);
  assert.equal(fastQuizAdvance({...view,choices:[{...radio,checked:false}]},answer),null);
  const choices = [
    {id:'c1',name:'First',groupId:'group',answerKind:'checkbox',checked:true},
    {id:'c2',name:'Second',groupId:'group',answerKind:'checkbox',checked:false},
  ];
  const verified = {questionId:view.question.id,groupId:'group',checkboxes:choices};
  const moodle = {...view,choices,buttons:[{id:'b1',name:'Next page',kind:'quiz-navigation'}]};
  assert.deepEqual(fastQuizAdvance(moodle,verified),{action:'click',targetId:'b1'});
  assert.equal(fastQuizAdvance({...moodle,choices:[choices[0],{...choices[1],checked:true}]},verified),null);
  assert.equal(fastQuizAdvance(moodle,{...verified,checkboxes:[choices[0]]}),null);
});
