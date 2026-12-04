import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {ensureBrowser} from '../src/browser-supervisor.js';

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
      http.createServer((req,res)=>{res.end(JSON.stringify([{type:'page',webSocketDebuggerUrl:'ws://fixture'}]));})
        .listen(Number(process.env.PLAYWRIGHT_CDP_PORT),'127.0.0.1');
      setTimeout(()=>process.exit(1),1200);
    `);
    assert.equal((await ensureBrowser()).connected,false);
  }finally{
    for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
    await rm(root,{recursive:true,force:true});
  }
});
