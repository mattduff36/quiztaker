import test from 'node:test';
import assert from 'node:assert/strict';
import {BrowserChanges,browserInventoryToken} from '../src/browser-changes';
import {chromium} from 'playwright';
import {createServer} from 'node:net';
import {createServer as createHttpServer} from 'node:http';
import {once} from 'node:events';
test('passive inventory token ignores order and non-page targets but detects opening, closing, title and URL changes',()=>{
 const first={targetId:'a',type:'page',url:'https://example.invalid/course',title:'Lesson'};
 const second={targetId:'b',type:'page',url:'https://example.invalid/quiz',title:'Quiz'};
 const token=browserInventoryToken([first,second]);
 assert.equal(browserInventoryToken([second,first,{...first,type:'worker',targetId:'worker'}]),token);
 assert.equal(browserInventoryToken([first,second,{...first,url:'about:blank',targetId:'blank'}]),token);
 for(const changed of [[first],[first,{...second,title:'Results'}],[first,{...second,url:'https://example.invalid/next'}],[first,{...second,targetId:'reopened'}]])assert.notEqual(browserInventoryToken(changed),token);
});
test('passive local browser target events detect navigation without changing window geometry',{timeout:20000},async()=>{
 const reserve=createServer();await new Promise<void>(r=>reserve.listen(0,'127.0.0.1',r));const port=(reserve.address() as {port:number}).port;await new Promise<void>(r=>reserve.close(()=>r()));
 const browser=await chromium.launch({channel:'chrome',headless:true,args:[`--remote-debugging-port=${port}`]});const monitor=new BrowserChanges(port);
 try{
  const page=await browser.newPage();await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',body:'<title>Fixture lesson</title><h1>Lesson</h1>'}));
  await monitor.connect();
  const wait=async(predicate:()=>boolean)=>{const until=Date.now()+5000;while(!predicate()&&Date.now()<until)await new Promise(r=>setTimeout(r,30));assert.ok(predicate());};
  await page.goto('https://fixture.invalid/one');await wait(()=>monitor.token!=='offline');await new Promise(r=>setTimeout(r,100));
  const before=monitor.token,geometry=await page.evaluate(()=>[innerWidth,innerHeight,outerWidth,outerHeight,devicePixelRatio]);
  await page.goto('https://fixture.invalid/two');await wait(()=>monitor.token!==before);
  const navigated=monitor.token;
  await page.evaluate(()=>document.title='Results without navigation');
  await monitor.connect();await wait(()=>monitor.token!==navigated);
  const targets=await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json());
  assert.equal(monitor.token,browserInventoryToken(targets.map((t:{id:string;type:string;url:string;title:string})=>({...t,targetId:t.id}))));
  const stable=monitor.token;await monitor.connect();await new Promise(r=>setTimeout(r,100));assert.equal(monitor.token,stable);
  assert.deepEqual(await page.evaluate(()=>[innerWidth,innerHeight,outerWidth,outerHeight,devicePixelRatio]),geometry);
 }finally{monitor.close();await browser.close();}
});

test('closing a monitor prevents a late connection or reconnect',{timeout:5000},async()=>{
 const monitor=new BrowserChanges(1);const pending=monitor.connect();monitor.close();await pending;await monitor.connect();
 assert.equal(monitor.token,'offline');
});

test('rejected CDP upgrades leave the helper alive and allow a subsequent heartbeat to reconnect',{timeout:5000},async()=>{
 let upgrades=0;
 const server=createHttpServer((_req,res)=>{
  const {port}=server.address() as {port:number};
  res.end(JSON.stringify({webSocketDebuggerUrl:`ws://127.0.0.1:${port}/cdp`}));
 });
 server.on('upgrade',(_req,socket)=>{
  upgrades++;
  socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const monitor=new BrowserChanges((server.address() as {port:number}).port);
 try{
  const deadline=Date.now()+3000;
  while(upgrades<2&&Date.now()<deadline){
   await monitor.connect();
   await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.ok(upgrades>=2);assert.equal(monitor.token,'offline');
 }finally{monitor.close();server.closeAllConnections();server.close();}
});
