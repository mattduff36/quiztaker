import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createRemoteKeys,deriveRemoteKey,sealRemote,openRemote,type RemoteAction,type RemoteInput} from '@quiztaker/core/remote';
import {RemoteBrowser} from '../src/remote-browser.js';

test('the address bar acknowledges a browser download without leaving the course',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const context=await browser.newContext({acceptDownloads:true});
    await context.route('https://course.invalid/**',route=>route.request().url().endsWith('/guidebook')
      ? route.fulfill({headers:{'content-disposition':'attachment; filename="guidebook.txt"'},body:'Course material'})
      : route.fulfill({contentType:'text/html',body:'<title>Course fixture</title>'}));
    const page=await context.newPage();
    await page.goto('https://course.invalid/lesson');
    const adapter=new RemoteBrowser('http://127.0.0.1:1',browser);
    const {frameId,tabId,geometry}=await adapter.frame(true);
    assert.equal(await adapter.input({type:'navigate',url:'https://course.invalid/guidebook',frameId,tabId,geometry},()=>true),'download-started');
    assert.equal(page.url(),'https://course.invalid/lesson');
  }finally{await browser.close();}
});
test('encrypted isolated helper-browser roundtrip uses existing tabs with stable geometry; replay/stale/wrong tab rejected',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const context=await browser.newContext({viewport:{width:980,height:720}});
    await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:`<title>Course fixture</title><input aria-label="Login fixture"><button onclick="document.title='Tapped'">Tap fixture</button><main style="height:3000px">Scroll fixture</main>`}));
    const page=await context.newPage();await page.goto('https://course.invalid/lesson');
    const other=await context.newPage();await other.goto('https://course.invalid/other');
    const adapter=new RemoteBrowser('http://127.0.0.1:1',browser);
    const before=await page.evaluate(()=>({w:innerWidth,h:innerHeight,dpr:devicePixelRatio,outerW:outerWidth,outerH:outerHeight}));
    const keysA=await createRemoteKeys(),keysB=await createRemoteKeys();
    const a=await deriveRemoteKey(keysA.privateKey,keysB.publicKey),b=await deriveRemoteKey(keysB.privateKey,keysA.publicKey);
    const scope={helperId:'isolated',sessionId:'fixture',clientId:'mobile'};
    let seq=0;
    async function send(action:RemoteAction){
      const frame=await adapter.frame(true);
      const encrypted=await sealRemote(a,scope,'input',++seq,{...action,frameId:frame.frameId,tabId:frame.tabId,geometry:frame.geometry});
      const command=await openRemote<RemoteInput>(b,scope,'input',encrypted,seq-1);
      await adapter.input(command,()=>true);
      await assert.rejects(adapter.input(command,()=>true),/stale/);
    }
    const frame=await adapter.frame(false);
    const encryptedFrame=await sealRemote(b,scope,'frame',1,frame);
    assert.deepEqual(await openRemote(a,scope,'frame',encryptedFrame,0),frame);
    assert.ok(frame.jpeg.length>100);assert.equal(frame.tabs.length,2);
    const inputBox=await page.locator('input').boundingBox();assert.ok(inputBox);
    await send({type:'tap',x:inputBox.x+10,y:inputBox.y+10});
    await send({type:'type',text:'not-a-real-password'});
    assert.equal(await page.locator('input').inputValue(),'not-a-real-password');
    await send({type:'key',key:'Control+A'});await send({type:'type',text:'replacement'});
    assert.equal(await page.locator('input').inputValue(),'replacement');
    const button=await page.locator('button').boundingBox();assert.ok(button);
    await send({type:'tap',x:button.x+10,y:button.y+10});assert.equal(await page.title(),'Tapped');
    await send({type:'scroll',x:0,y:400});await page.waitForFunction(()=>scrollY>0);
    await page.goto('https://course.invalid/next');
    await send({type:'back'});assert.equal(page.url(),'https://course.invalid/lesson');
    await send({type:'forward'});assert.equal(page.url(),'https://course.invalid/next');
    await page.evaluate(()=>{(window as unknown as {reloadMarker:boolean}).reloadMarker=true;});
    await send({type:'reload'});assert.equal(await page.evaluate(()=>Boolean((window as unknown as {reloadMarker?:boolean}).reloadMarker)),false);
    await send({type:'stop'});
    assert.equal(page.url(),'https://course.invalid/next');
    await send({type:'navigate',url:'https://course.invalid/address-bar'});
    assert.equal(page.url(),'https://course.invalid/address-bar');
    const stale=await adapter.frame(true);
    await page.evaluate(()=>scrollTo(0,800));
    await assert.rejects(adapter.input({...stale,type:'key',key:'Enter',geometry:stale.geometry,tabId:stale.tabId},()=>true),/geometry changed/);
    const fresh=await adapter.frame(true);
    await assert.rejects(adapter.input({type:'key',key:'Enter',frameId:fresh.frameId,tabId:'wrong',geometry:fresh.geometry},()=>true),/stale/);
    await assert.rejects(adapter.input({type:'key',key:'Enter',frameId:fresh.frameId,tabId:fresh.tabId,geometry:fresh.geometry},()=>false),/expired/);
    await send({type:'select-tab',targetId:frame.tabs[1]!.id});
    const selected=await adapter.frame(true);assert.equal(selected.tabId,frame.tabs[1]!.id);
    await assert.rejects(adapter.input({type:'type',text:'blocked',frameId:selected.frameId,tabId:selected.tabId,geometry:selected.geometry},()=>true,true),/view-only/i);
    await adapter.input({type:'select-tab',targetId:frame.tabs[0]!.id,frameId:selected.frameId,tabId:selected.tabId,geometry:selected.geometry},()=>true,true);
    assert.equal((await adapter.frame(false)).tabId,frame.tabs[0]!.id,'view-only selection never requires automation input control');
    const geometry=await page.evaluate(()=>({w:innerWidth,h:innerHeight,dpr:devicePixelRatio,outerW:outerWidth,outerH:outerHeight}));
    assert.deepEqual(geometry,before,'capture and input do not resize, emulate, zoom or change existing windows');
    await send({type:'scroll-to',y:600});
    assert.equal(await page.evaluate(()=>scrollY),600);
    adapter.clear();assert.equal(browser.isConnected(),true);assert.equal(context.pages().length,2);
  }finally{await browser.close();}
});

test('manual launch follows the new player tab and scrolling reaches a nested content pane without resizing',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const context=await browser.newContext({viewport:{width:980,height:720}});
    await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:route.request().url().includes('/player')
      ? '<title>Player</title><main id="pane" style="position:fixed;inset:0 auto 0 0;width:300px;overflow:auto"><div style="height:3000px">Lesson</div></main><output></output><script>addEventListener("pointerup",event=>document.querySelector("output").textContent=event.clientY)</script>'
      : '<title>Launch</title><button onclick="window.open(\'/player\',\'player\',\'popup,width=300,height=200\')">Continue</button>'}));
    const page=await context.newPage();await page.goto('https://course.invalid/launch');
    const adapter=new RemoteBrowser('http://127.0.0.1:1',browser);
    const first=await adapter.frame(true),box=await page.locator('button').boundingBox();assert.ok(box);
    await adapter.input({type:'tap',frameId:first.frameId,tabId:first.tabId,geometry:first.geometry,x:box.x+5,y:box.y+5},()=>true);
    let playerFrame=await adapter.frame(true);
    for(let n=0;n<20&&playerFrame.tabId===first.tabId;n++){await new Promise(resolve=>setTimeout(resolve,25));playerFrame=await adapter.frame(true);}
    assert.notEqual(playerFrame.tabId,first.tabId,'remote view follows the actual child tab');
    const child=context.pages().find(p=>p!==page)!;await child.waitForURL('**/player');
    playerFrame=await adapter.frame(true);
    await adapter.input({type:'scroll',frameId:playerFrame.frameId,tabId:playerFrame.tabId,geometry:playerFrame.geometry,x:0,y:400,at:{x:150,y:170}},()=>true);
    await child.waitForFunction(()=>document.querySelector('#pane')!.scrollTop>0);
    const paneFrame=await adapter.frame(true);
    await adapter.input({type:'drag',frameId:paneFrame.frameId,tabId:paneFrame.tabId,geometry:paneFrame.geometry,
      from:{x:150,y:170},to:{x:170,y:420}},()=>true);
    assert.equal(await child.locator('output').textContent(),'420');
    const back=await adapter.frame(true);
    await adapter.input({type:'select-tab',targetId:first.tabId,frameId:back.frameId,tabId:back.tabId,geometry:back.geometry},()=>true);
    assert.equal((await adapter.frame(true)).tabId,first.tabId);
    assert.deepEqual(await page.evaluate(()=>({width:innerWidth,height:innerHeight})),{width:980,height:720});
  }finally{await browser.close();}
});

test('starting and reconnecting a viewer keep the course ahead of incidental blank tabs',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const context=await browser.newContext();
    await context.newPage(); // Chrome's startup tab.
    const course=await context.newPage();
    await course.route('https://course.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<title>Lesson</title>'}));
    await course.goto('https://course.invalid/lesson');
    const viewer=new RemoteBrowser('http://127.0.0.1:1',browser);
    const initial=await viewer.frame(true);
    assert.equal(initial.geometry.url,course.url());
    const opened=course.waitForEvent('popup');
    await course.evaluate(()=>{window.open('about:blank');});
    await opened;
    assert.equal((await viewer.frame(true)).tabId,initial.tabId);
    viewer.clear();
    assert.equal((await viewer.frame(true)).tabId,initial.tabId);
  }finally{await browser.close();}
});

test('nested player popups follow the selected launcher between viewer frames',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const context=await browser.newContext();
    await context.route('https://course.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<title>Course</title>'}));
    const roster=await context.newPage();await roster.goto('https://course.invalid/roster');
    const adapter=new RemoteBrowser('http://127.0.0.1:1',browser);
    await adapter.frame(true);
    const launching=roster.waitForEvent('popup');
    await roster.evaluate(()=>{window.open('https://course.invalid/launcher');});
    const launcher=await launching;
    const playing=launcher.waitForEvent('popup');
    await launcher.evaluate(()=>{window.open('https://course.invalid/player');});
    await playing;
    const deadline=Date.now()+3000;
    let frame=await adapter.frame(true);
    while(!frame.geometry.url.endsWith('/player')&&Date.now()<deadline)frame=await adapter.frame(true);
    assert.equal(frame.geometry.url,'https://course.invalid/player');
  }finally{await browser.close();}
});

test('manual viewer matches a portrait viewport and restores the native VM viewport on release',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const context=await browser.newContext({viewport:null});
    const page=await context.newPage();
    const other=await context.newPage();
    const adapter=new RemoteBrowser('http://127.0.0.1:1',browser);
    const initial=await adapter.frame(true);
    const otherBefore=await other.evaluate(()=>[innerWidth,innerHeight]);
    await adapter.input({type:'resize',width:1348,height:1895,frameId:initial.frameId,tabId:initial.tabId,geometry:initial.geometry},()=>true);
    const portrait=await adapter.frame(true);
    assert.deepEqual([portrait.geometry.width,portrait.geometry.height],[1348,1895]);
    assert.deepEqual(await other.evaluate(()=>[innerWidth,innerHeight]),otherBefore);
    await adapter.resetViewport();
    const restored=await adapter.frame(false);
    assert.deepEqual([restored.geometry.width,restored.geometry.height],[initial.geometry.width,initial.geometry.height]);
    assert.equal(context.pages()[0],page);
  }finally{await browser.close();}
});

test('close-tab closes only the confirmed VM tab and keeps the browser available',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const context=await browser.newContext();
    const first=await context.newPage(),second=await context.newPage();
    const adapter=new RemoteBrowser('http://127.0.0.1:1',browser);
    const frame=await adapter.frame(true);
    const command={type:'close-tab' as const,targetId:frame.tabId,frameId:frame.frameId,tabId:frame.tabId,geometry:frame.geometry};
    await assert.rejects(adapter.input({...command,targetId:'wrong'},()=>true),/changed/);
    await assert.rejects(adapter.input(command,()=>true,true),/View-only/);
    await assert.rejects(adapter.input(command,()=>false),/expired/);
    assert.equal(context.pages().length,2);
    await adapter.input(command,()=>true);
    assert.equal(context.pages().length,1);
    assert.notEqual(first.isClosed(),second.isClosed());
    await assert.rejects(adapter.input(command,()=>true),/stale/);
    const last=await adapter.frame(true);
    await adapter.input({...command,targetId:last.tabId,frameId:last.frameId,tabId:last.tabId,geometry:last.geometry},()=>true);
    assert.notEqual((await adapter.frame(true)).tabId,last.tabId);
    assert.equal(context.pages().length,1);
  }finally{await browser.close();}
});
