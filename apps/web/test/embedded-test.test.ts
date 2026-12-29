import assert from 'node:assert/strict';
import test from 'node:test';
import { focusEmbeddedTest } from '../src/lib/embedded-test.js';

const page = {
  url: 'https://ipeople.csod.com/ui/training/app/',
  text: 'Curriculum\nQuestion 1 of 20\nFirst prompt\nA\nB\nMark for follow up\nQuestion 2 of 20\nSecond prompt\nC\nD',
  buttons: [{id:'b1',name:'Training materials'}, {id:'b2',name:'Submit Test'}],
  choices: [
    {id:'k1',name:'Q1: A',checked:false}, {id:'k2',name:'Q1: B',checked:false},
    {id:'k3',name:'Q1: Mark for follow up',checked:true}, {id:'k4',name:'Q2: C',checked:false},
    {id:'k5',name:'Q2: D',checked:false}, {id:'k6',name:'Q3: E',checked:false},
  ],
};

test('embedded questions retain real option ids and suppress unrelated controls', () => {
  const one = focusEmbeddedTest(page,'quiz');
  assert.equal(one.question?.stem,'First prompt');
  assert.deepEqual(one.choices?.map(c=>c.id),['k1','k2']);
  assert.deepEqual(one.buttons,[]);
  const two = focusEmbeddedTest({...page, choices:page.choices.map(c=>({...c,checked:c.id==='k2'}))},'quiz');
  assert.equal(two.question?.number,2);
  assert.notEqual(two.question?.id, one.question?.id);
  assert.deepEqual(two.choices?.map(c=>c.id),['k4','k5']);
  assert.equal(page.choices.length,6);
});

test('checked groups can review without using the curriculum sidebar', () => {
  const review = focusEmbeddedTest({...page,choices:page.choices.map(c=>({...c,checked:true}))},'quiz');
  assert.deepEqual(review.buttons,[]);
  const end = focusEmbeddedTest({...page,text:page.text.replaceAll('of 20','of 2'),choices:page.choices.map(c=>({...c,checked:true}))},'quiz');
  assert.deepEqual(end.buttons?.map(c=>c.id),['b2']);
  assert.equal(review.choices?.length,4);
});

test('no invented controls, and ambiguous unnumbered answers stay excluded', () => {
  const result = focusEmbeddedTest({...page,choices:[{id:'k1',name:'A'},{id:'k2',name:'A'}]},'quiz');
  assert.deepEqual(result.choices,[]);
  assert.deepEqual(result.buttons,[]);
  assert.deepEqual(focusEmbeddedTest({...page,choices:[]},'quiz').buttons,[]);
  assert.equal(focusEmbeddedTest({...page,choices:[{id:'k1',name:'A'}]},'quiz').choices?.[0]?.id,'k1');
});

test('reading mode, other sites and non-test pages are unchanged', () => {
  assert.equal(focusEmbeddedTest(page,'read'),page);
  for (const view of [{...page,url:'https://ipeople.csod.com.example.org/'},{...page,text:'Course overview'}]) {
    assert.equal(focusEmbeddedTest(view,'quiz'),view);
  }
});
