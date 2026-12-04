import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {createServer as createHttpServer} from 'node:http';
import {readBrowserSession} from '../src/browser-session.js';
import {cdpReady,ensureBrowser} from '../src/browser-supervisor.js';

test('an early CDP port cannot mark a launcher that exits before readiness successful',async()=>{
  const root=await mkdtemp(join(tmpdir(),'vitriol-start-test-'));
  const server=createServer();
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address==='object');
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  const settings={QUIZTAKER_HOME:root,QUIZTAKER_AUTOMATION_ROOT:root,PLAYWRIGHT_CDP_PORT:String(address.port),QUIZTAKER_NODE_PATH:process.execPath};
  const previous=Object.fromEntries(Object.keys(settings).map(key=>[key,process.env[key]]));
  try{
    Object.assign(process.env,settings);
    await writeFile(join(root,'start-cdp-browser.js'),`
      const http=require('node:http');
      http.createServer((req,res)=>{res.end(JSON.stringify([{id:'early',type:'page',title:'Early',url:'about:blank',webSocketDebuggerUrl:'ws://fixture'}]));})
        .listen(Number(process.env.PLAYWRIGHT_CDP_PORT),'127.0.0.1');
      setTimeout(()=>process.exit(1),1200);
    `);
    assert.equal((await ensureBrowser()).connected,false);
  }finally{
    for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
    await rm(root,{recursive:true,force:true});
  }
});

test('readiness saves a blank tab and course tab with their exact live target IDs',async()=>{
  const home=await mkdtemp(join(tmpdir(),'vitriol-start-inventory-'));
  const oldHome=process.env.QUIZTAKER_HOME,oldPort=process.env.PLAYWRIGHT_CDP_PORT;
  const pages=['about:blank','https://course.invalid/module'].map((url,index)=>({id:'target-'+index,type:'page',title:'Example',url,webSocketDebuggerUrl:'ws://fixture'}));
  const server=createHttpServer((_,response)=>response.end(JSON.stringify(pages)));
  try{
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();assert.ok(address&&typeof address==='object');
    process.env.QUIZTAKER_HOME=home;process.env.PLAYWRIGHT_CDP_PORT=String(address.port);
    assert.equal(await cdpReady(),true);
    assert.deepEqual(readBrowserSession()?.tabs.map(tab=>[tab.cdpTargetId,tab.url]),pages.map(page=>[page.id,page.url]));
  }finally{
    if(oldHome===undefined)delete process.env.QUIZTAKER_HOME;else process.env.QUIZTAKER_HOME=oldHome;
    if(oldPort===undefined)delete process.env.PLAYWRIGHT_CDP_PORT;else process.env.PLAYWRIGHT_CDP_PORT=oldPort;
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(home,{recursive:true,force:true});
  }
});
