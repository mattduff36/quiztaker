const test = require('node:test');
const assert = require('node:assert/strict');
const { recognizeQuizResult, quizResultPayload } = require('./lib/quiz-result');

const canon = 'Test Results\nQuestions on Test20\nQuestions Correct15\nQuestions Incorrect5\nPercent Correct75%\nPassing Score70%\nPass/Fail: Passed\nOverall Score75%(15 out of20)';

test('NETGEAR recognises only a finished review grade and preserves partial scores', () => {
  const url = 'https://academy.netgear.com/mod/quiz/review.php?attempt=123';
  const text = 'Module 2 Quiz\nStatus\nFinished\nMarks\n3.00/3.00\nGrade\n10.00 out of 10.00 (100%)';
  assert.equal(recognizeQuizResult({url,text}).status,'passed');
  const partial = recognizeQuizResult({url,text:text.replace('10.00 out of 10.00 (100%)','6.67 out of 10.00 (67%)')});
  assert.equal(partial.status,'graded');
  assert.equal(partial.scorePercent,67);
  assert.equal(quizResultPayload(partial).failures[0].reason,'quiz-grade-recorded');
  assert.equal(recognizeQuizResult({url:url.replace('review.php','attempt.php'),text}),null);
  assert.equal(recognizeQuizResult({url,text:text.replace('Finished','In progress')}),null);
});

test('Saba native result recognizes split labels, actual score, status and threshold without a Results heading',()=>{
  const text='Congratulations, you passed the assessment\nTest score\n100%\nTest status\nPass\nPassing threshold\n80%';
  const result=recognizeQuizResult({resultViews:[text]});
  assert.equal(result.status,'passed');assert.equal(result.scorePercent,100);assert.equal(result.passingScorePercent,80);
  assert.equal(recognizeQuizResult({text:text.replace('100%','70%')}).status,'failed');
  assert.equal(recognizeQuizResult({text:'Test score 65%\nTest status Fail\nPassing threshold 80%'}).status,'failed');
  assert.equal(recognizeQuizResult({text:'Test score 100%'}),null);
});

test('Canon summary preserves actual result, score, counts and pass threshold', () => {
  const result = recognizeQuizResult({text: canon});
  assert.deepEqual(result, {status:'passed', evidence:[canon], scorePercent:75, passingScorePercent:70, questionsTotal:20, questionsCorrect:15, questionsIncorrect:5});
  assert.deepEqual(quizResultPayload(result), {completed:1,total:1,quizResult:result});
  assert.equal(recognizeQuizResult({text:canon.replace('Test Results','Test Results - Example Learner')}).status,'passed');
  const splitLabels = canon.replace(/(Test|Correct|Incorrect)(\d)/g,'$1\n$2').replace('Pass/Fail: Passed','Pass/Fail:\nPassed');
  assert.equal(recognizeQuizResult({text:splitLabels}).scorePercent,75);
});

test('failed results and negative contradictions win and use existing failure contract', () => {
  for (const text of [canon.replace('Passed','Failed'), canon.replace('75%','65%'), `${canon}\nStatus: Failed`, 'Quiz result\nYou have not passed. Your score: 100%']) {
    const result = recognizeQuizResult({text});
    assert.equal(result.status,'failed');
    assert.equal(quizResultPayload(result).completed,0);
    assert.equal(quizResultPayload(result).failures[0].reason,'quiz-failed');
    assert.deepEqual(quizResultPayload(result).failures[0].evidence,result.evidence);
  }
  assert.equal(recognizeQuizResult({resultViews:[canon,'Quiz result\nYou did not pass.']}).status,'failed');
});

test('instruction, review, active questions, page titles and retained memory cannot prove a result', () => {
  for (const snapshot of [
    {text:'You will see:\nYou passed this quiz'},
    {text:'Instructions\nTest Results\nStatus: Passed'},
    {text:`Previous results\n${canon}`},
    {text:`Review questions\n${canon}`},
    {text:`Question 4 of 20\n${canon}`},
    {text:canon,choices:[{id:'c1',name:'Passed'}]},
    {title:'You passed this quiz',text:'Current lesson'},
    {text:'Your score: 100%'},
    {text:canon,resultViews:['Current lesson'],outlines:[{topics:[canon]}]},
    {text:'Passing score: 70%'},
  ]) assert.equal(recognizeQuizResult(snapshot),null,JSON.stringify(snapshot));
  assert.equal(recognizeQuizResult({text:'Quiz result\nYou passed this quiz. Your score: 75%'}).scorePercent,75);
  assert.equal(recognizeQuizResult({text:'Test Results\nOverall Score75%(15 out of20)\nStatus: Passed'}).questionsCorrect,15);
});

test('Canon split text-node summary verifies the actual score for pass and fail', () => {
  const form='Test Results -\nExample Learner\nQuestions on Test:\n20\nQuestions Correct:\n14\nQuestions Incorrect:\n6\nPercent Correct:\n70\n%\nPassing Score:\n75\n%\nPass/Fail:\nFailed';
  const fail=recognizeQuizResult({resultViews:[form]});
  assert.equal(fail.status,'failed');
  assert.equal(fail.scorePercent,70);
  assert.equal(fail.questionsCorrect,14);
  const pass=recognizeQuizResult({resultViews:[form.replace('Failed','Passed').replace('70','80').replace('14','16').replace('Incorrect:\n6','Incorrect:\n4')]});
  assert.equal(pass.status,'passed');
  assert.equal(pass.questionsCorrect,16);
});
