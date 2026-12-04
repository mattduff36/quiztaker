import test from 'node:test';
import assert from 'node:assert/strict';
import {RemoteBroker} from '../src/remote.js';
import type {RemoteBrowser} from '../src/remote-browser.js';
import {createRemoteKeys,deriveRemoteKey,openRemote,type RemoteFrame} from '@quiztaker/core/remote';
import type {RemoteExchangeInput} from '../src/remote.js';

test('two viewers receive separately encrypted frames from one capture',{timeout:5000},async()=>{
  const viewers=await Promise.all([createRemoteKeys(),createRemoteKeys()]);
  const sessions=viewers.map((viewer,i)=>({sessionId:'session'+i,clientId:'viewer'+i,viewerKey:viewer.publicKey,
    manual:i===0,reserved:false,command:null,leaseUntil:Date.now()+10000}));
  let captures=0;
  const browser={async frame(){captures++;return {frameId:'shared-image',tabId:'tab',jpeg:'fixture',geometry:{width:800,height:600,dpr:1,scrollX:0,scrollY:0,url:'about:blank'},tabs:[],capturedAt:Date.now(),manual:false};},
    clear(){},async resetViewport(){}} as unknown as RemoteBrowser;
  let receive!:(updates:RemoteExchangeInput['updates'])=>void;
  const delivered=new Promise<RemoteExchangeInput['updates']>(resolve=>{receive=resolve;});
  const broker=new RemoteBroker('helper',async({updates})=>{
    if(updates.length){receive(updates);return {sessions:[],manualReserved:false};}
    return {sessions,manualReserved:false};
  },()=>true,()=>{},browser);
  try{
    broker.start();
    const updates=await delivered;
    assert.equal(captures,1);assert.equal(updates.length,2);
    for(const [i,update] of updates.entries()){
      const key=await deriveRemoteKey(viewers[i]!.privateKey,update.publicKey);
      const context={helperId:'helper',sessionId:update.sessionId,clientId:sessions[i]!.clientId};
      const frame=await openRemote<RemoteFrame>(key,context,'frame',update.frame!,0);
      assert.equal(frame.frameId,'shared-image');assert.equal(frame.manual,sessions[i]!.manual);
    }
  }finally{broker.stop();}
});

test('an event wake gives the helper another exchange without waiting for its next poll',async()=>{
  let wake:()=>void=()=>{};
  let watched=false, calls=0;
  let exchanged:()=>void=()=>{};
  const nextExchange=new Promise<void>(resolve=>{exchanged=resolve;});
  const browser={clear(){},async resetViewport(){},async frame(){throw new Error('No preview');}} as unknown as RemoteBrowser;
  const broker=new RemoteBroker('fixture',async()=>{
    if(++calls===2)exchanged();
    // Keep a stream open without needing a live target or key exchange.
    if(calls===1)return {sessions:[{sessionId:'fixture',clientId:'fixture',viewerKey:'invalid',reserved:false,manual:false,command:null,leaseUntil:0}],manualReserved:false};
    return {sessions:[],manualReserved:false};
  },()=>true,()=>{},browser);
  try{
    broker.start(async onWake=>{wake=onWake;watched=true;wake();});
    await Promise.race([nextExchange,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Missed the push wake')),500);timer.unref();})]);
    assert.equal(watched,true);
    assert.equal(calls,2);
  }finally{broker.stop();}
});

test('relay outage cannot retain local automation reservation beyond the server lease',async()=>{
  let now=1000,calls=0;
  const browser={clear(){},async resetViewport(){}} as unknown as RemoteBrowser;
  const broker=new RemoteBroker('fixture',async()=>{
    if(++calls>1)throw new Error('Relay unavailable');
    return {sessions:[],manualReserved:true,leaseUntil:2000};
  },()=>true,()=>{},browser,()=>now);
  try{
    broker.start();await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(broker.blocksAutomation,true);
    now=2001;
    assert.equal(broker.blocksAutomation,false,'local expiry releases polling even without a successful exchange');
  }finally{broker.stop();}
});
