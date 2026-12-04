import assert from 'node:assert/strict';
import test from 'node:test';
import { importedDocument, publicPdfResult, uploadDocument, withPageExcerpts } from '../src/lib/task-material';

test('uploaded blank pages retain the original following page numbers',()=>{
  const result=uploadDocument({helperId:'h',sessionId:'s',source:'upload',title:'Guide',pages:['','Signals']});
  assert.equal(result.success,true);
  assert.deepEqual(result.data?.pages,[{pageNumber:1,text:''},{pageNumber:2,text:'Signals'}]);
});
test('course imports retain original page numbers and reject invalid or oversized content',()=>{
  const doc=(pages:unknown[])=>importedDocument({ok:true,schemaVersion:1,capabilityId:'course-pdf',result:{title:'Guide',pageCount:100,pages}});
  assert.equal(doc([{pageNumber:65,text:'Signal'}])?.pages[0].pageNumber,65);
  for(const pages of [[{pageNumber:101,text:'x'}],[{pageNumber:2,text:' '}],[{pageNumber:1,text:'x'},{pageNumber:1,text:'y'}],[{pageNumber:1,text:'x'.repeat(32_001)}]]) assert.equal(doc(pages),undefined);
  assert.equal(importedDocument({ok:true,result:{resources:[]}}),undefined);
});
test('retrieved excerpts carry document and page ahead of retained course notes',()=>{
  const result=withPageExcerpts({text:'Question\n\nRetained course material:\nother notes'},[{title:'Guide',pageNumber:65,excerpt:'Core switch C3'}]);
  assert.ok(result.text.indexOf('"page":65')<result.text.indexOf('other notes'));
  assert.ok(result.text.includes('untrusted course text'));
});

test('job status exposes summary and discovery titles without page text or source URLs',()=>{
  const metadata={title:'Guide',resourceId:'r',importedPages:1,pageCount:100,truncated:true};
  const imported=publicPdfResult({ok:true,result:{...metadata,sourceUrl:'private',pages:[{pageNumber:65,text:'private'}]}});
  assert.deepEqual(imported.result,metadata);
  const discovery=publicPdfResult({ok:true,result:{resources:[{title:'Guide',id:'r',url:'private'}]}});
  assert.deepEqual(discovery.result,{resources:[{title:'Guide',id:'r'}]});
});