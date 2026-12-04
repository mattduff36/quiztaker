'use client';
import { useEffect,useEffectEvent,useRef,useState,type PointerEvent } from 'react';
import {browserStage,browserStageLabel,type BrowserLifecycle,type BrowserStage,type BrowserIntent} from '@/lib/browser-lifecycle';
import { LoaderCircle,RefreshCw,Hand,Eye,ArrowDown,ArrowUp,ArrowLeft,ArrowRight,Send,Minimize2,Maximize2,ExternalLink,Square,X,Keyboard } from 'lucide-react';
import { createRemoteKeys,deriveRemoteKey,openRemote,sealRemote,safeRemoteUrl,sameRemoteGeometry,REMOTE_KEYS,REMOTE_VIEWPORT_LIMITS,type RemoteAction,type RemoteContext,type RemoteFrame,type SealedRemote } from '@quiztaker/core/remote';
import { readJsonResponse } from '@/lib/operations-readiness';
import { BrowserPictureInPicture } from './browser-picture-in-picture';
type Relay={lifecycle?:BrowserLifecycle;browserClosed?:boolean;shared?:boolean;helperKey?:string|null;frame?:SealedRemote|null;manual?:boolean;reserved?:boolean;controlBlocked?:boolean;status?:string;acknowledgedSeq?:number;serverNow?:number;transport?:'stream'|'poll'};
type Endpoint={context:RemoteContext;privateKey:CryptoKey;key?:CryptoKey;frameSeq:number;inputSeq:number};
type BufferedInput = Extract<RemoteAction,{type:'key'|'type'|'scroll'|'scroll-to'}>;
type QueuedInput = {tabId:string;url:string;width:number;height:number;action:BufferedInput};
const clampWheel = (value:number) => Math.max(-2000,Math.min(2000,value));

function browserPoint(frame:RemoteFrame,image:HTMLImageElement,x:number,y:number) {
  const rect=image.getBoundingClientRect();
  return {
    x:Math.min(frame.geometry.width-1,Math.max(0,(x-rect.left)*frame.geometry.width/rect.width)),
    y:Math.min(frame.geometry.height-1,Math.max(0,(y-rect.top)*frame.geometry.height/rect.height)),
  };
}

export function RemoteBrowserView(props:{helperId:string;lifecycle?:BrowserLifecycle;onStage?:(stage:BrowserStage,imageAt:number|null)=>void;onDiscover?:()=>void;selectedCdpTargetId?:string;onManual?:()=>void;onTab?:(cdpTargetId:string)=>void;floating?:boolean;onFloat?:()=>void;onExpand?:()=>void;onClose?:()=>void;fullPage?:boolean;canCloseTab?:boolean;canPopOut?:boolean;responsive?:boolean;fitLargeViewport?:boolean}) {
  const [receivedFrame,setFrame]=useState<RemoteFrame|null>(null);
  const [intent,setIntent]=useState<BrowserIntent|null>(null);
  const firstImage=useRef<{operation:string|null;time:number|null}>({operation:null,time:null});
  const lifecycleRef=useRef<BrowserLifecycle|null>(null);
  useEffect(()=>{
    const key='vitriol.browser-intent.'+props.helperId;
    const read=()=>{try{const raw=localStorage.getItem(key);setIntent(raw?JSON.parse(raw):null);}catch{setIntent(null);}};
    const update=(e:Event)=>setIntent((e as CustomEvent<BrowserIntent|null>).detail);
    const storage=(e:StorageEvent)=>{if(e.key===key)read();};
    read();window.addEventListener(key,update);window.addEventListener('storage',storage);
    return()=>{window.removeEventListener(key,update);window.removeEventListener('storage',storage);};
  },[props.helperId]);
  const [relay,setRelay]=useState<Relay>({});
  const [error,setError]=useState('');
  const [actionError,setActionError]=useState('');
  const [closingTab,setClosingTab]=useState<{id:string;title:string;url:string}|null>(null);
  const [text,setText]=useState('');
  const [pending,setPending]=useState(false);
  const [commandSeq,setCommandSeq]=useState(0);
  const [reconnect,setReconnect]=useState(0);
  const [visible,setVisible]=useState(true);
  const [clock,setClock]=useState(Date.now());
  const [queueVersion,updateQueue]=useState(0);
  const [address,setAddress]=useState<string|null>(null);
  const [scrollDraft,setScrollDraft]=useState<number|null>(null);
  const queue=useRef<QueuedInput[]>([]);
  const imageRef=useRef<HTMLImageElement>(null);
  const canvasRef=useRef<HTMLDivElement>(null);
  const [viewerSize,setViewerSize]=useState<{width:number;height:number}|null>(null);
  const resizeAttempt=useRef({key:'',count:0});
  const pointerStart=useRef<{pointer:number;clientX:number;clientY:number;frame:RemoteFrame}|null>(null);
  const keyboardRef=useRef<HTMLTextAreaElement>(null);
  const controlRef=useRef<HTMLButtonElement>(null);
  const minimumFrame=useRef(0);
  const sentAt=useRef(0);
  const [uncertain,setUncertain]=useState(false);
  const endpoint=useRef<Endpoint|null>(null);
  const serverClock=useRef<{epoch:number;receivedAt:number}|null>(null);
  const inputLock=useRef(false);
  const selectedTab=useRef<string|null>(null);
  const lastViewedTab=useRef<string|null>(null);
  const preferred=useRef(props.selectedCdpTargetId);
  useEffect(()=>{preferred.current=props.selectedCdpTargetId;},[props.selectedCdpTargetId]);
  const mounted=useRef(true);
  const onTab=useRef(props.onTab);onTab.current=props.onTab;
  const onManual=useRef(props.onManual);onManual.current=props.onManual;
  function relayNow() {
    const sample=serverClock.current;
    return sample ? Math.floor(sample.epoch+performance.now()-sample.receivedAt) : Date.now();
  }
  async function request(context:RemoteContext,action:string,extra:Record<string,unknown>={},keepalive=false) {
    const response=await fetch('/api/operations/remote',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',keepalive,
      ...(!keepalive?{signal:AbortSignal.timeout(10_000)}:{}),body:JSON.stringify({...context,action,...extra})});
    const value=await readJsonResponse<Relay>(response,'Private browser connection unavailable. Reconnect to retry.');
    if(endpoint.current?.context===context && typeof value.serverNow==='number' && Number.isSafeInteger(value.serverNow)) {
      serverClock.current={epoch:value.serverNow,receivedAt:performance.now()};
    }
    return value;
  }
  useEffect(()=>{
    const changed=()=>{
      const shown=document.visibilityState==='visible';
      setVisible(shown);
      if(!shown)setFrame(null);
    };
    document.addEventListener('visibilitychange',changed);
    return()=>document.removeEventListener('visibilitychange',changed);
  },[]);
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[]);
  useEffect(()=>{
    mounted.current=true;let disposed=false,timer:ReturnType<typeof setTimeout>|undefined;
    let current:Endpoint|undefined;
    let events:EventSource|undefined;
    let acknowledged=0;
    let lastEvent=0, lastState=0;
    let consuming=Promise.resolve();
    const openedAt=Date.now();
    let reconnectRequired=false;
    let failures=0;
    inputLock.current=false;setPending(false);setUncertain(false);selectedTab.current=null;
    queue.current=[];minimumFrame.current=0;resizeAttempt.current={key:'',count:0};pointerStart.current=null;serverClock.current=null;setAddress(null);setScrollDraft(null);
    const streaming=()=>lastEvent>0&&performance.now()-lastEvent<5000;
    function consume(value:Relay, transport:'stream'|'poll') {
      const task=consuming.then(async()=>{
        const stamp=value.serverNow;
        if(disposed||!current||typeof stamp!=='number'||!Number.isSafeInteger(stamp))return;
        const currentState=stamp>=lastState;
        acknowledged=Math.max(acknowledged,Number(value.acknowledgedSeq??0));
        if(currentState){
          if(!value.browserClosed&&!value.helperKey&&Date.now()-openedAt>12_000)throw new Error('No private-browser response from the helper. Connect the compatible helper release, then reconnect.');
          serverClock.current={epoch:stamp,receivedAt:performance.now()};
        }
        if(!currentState)return;
        const lifecycle=value.lifecycle;
        if(lifecycle && lifecycleRef.current && Date.parse(lifecycle.requestedAt)<Date.parse(lifecycleRef.current.requestedAt))return;
        if(lifecycle)lifecycleRef.current=lifecycle;
        const changing=Boolean(lifecycle&&['queued','dispatched','running'].includes(lifecycle.status));
        if(value.browserClosed||changing){setClosingTab(null);
          queue.current=[];preferred.current=undefined;lastViewedTab.current=null;selectedTab.current=null;
          pointerStart.current=null;minimumFrame.current=0;resizeAttempt.current={key:'',count:0};
          setFrame(null);setText('');setAddress(null);setScrollDraft(null);setUncertain(false);
          setActionError('');setCommandSeq(0);
        }
        if(value.helperKey&&!current.key)current.key=await deriveRemoteKey(current.privateKey,value.helperKey);
        if(!changing&&!value.browserClosed&&value.frame&&current.key&&value.frame.seq>current.frameSeq) {
          const image=await openRemote<RemoteFrame>(current.key,current.context,'frame',value.frame,current.frameSeq,relayNow());
          if(disposed)return;
          if(!image.jpeg||image.jpeg.length>650_000||!Array.isArray(image.tabs)||image.tabs.length>100)throw new Error('Invalid browser image');
          current.frameSeq=value.frame.seq;
          if(!lifecycle||image.capturedAt>=Date.parse(lifecycle.finishedAt||lifecycle.requestedAt)){
          if(firstImage.current.operation!==(lifecycle?.id??null)||!firstImage.current.time)firstImage.current={operation:lifecycle?.id??null,time:image.capturedAt};
          setFrame(image);
          if(preferred.current&&!image.tabs.some(tab=>tab.id===preferred.current))preferred.current=undefined;
          if(image.tabId===preferred.current)preferred.current=undefined;
          if(!preferred.current&&(!selectedTab.current||selectedTab.current===image.tabId)){
            lastViewedTab.current=image.tabId;
            if(selectedTab.current===image.tabId)onTab.current?.(image.tabId);
            selectedTab.current=null;
          }
          }
        }
        if(disposed)return;
        if(Number(value.acknowledgedSeq??0)>=current.inputSeq&&value.status?.startsWith('Action not confirmed')){
          selectedTab.current=null;
          if(queue.current.length){queue.current=[];setActionError('The last action was not confirmed. Pending keyboard and mouse input was cleared.');}
        }
        lastState=stamp;
        setRelay({...value,acknowledgedSeq:acknowledged,transport});setError('');
      });
      consuming=task.catch(()=>{});
      return task;
    }
    async function poll() {
      if(disposed||!current)return;
      const streamActive=streaming();
      try{
        const value=await request(current.context,streamActive?'keepalive':'poll');
        await consume(value,streamActive?'stream':'poll');failures=0;
      }catch(cause){
        if(!disposed&&document.visibilityState!=='hidden'){
          failures++;
          const message=cause instanceof Error?cause.message:'Browser connection interrupted.';
          reconnectRequired=/viewer expired/i.test(message);
          setRelay(value=>({...value,manual:false}));setError(message);
        }
      }finally{
        if(!disposed)timer=setTimeout(()=>reconnectRequired?setReconnect(value=>value+1):void poll(),failures?Math.min(8000,800*failures):streaming()?3200:current.inputSeq>acknowledged?300:800);
      }
    }
    async function open() {
      if(!visible)return;
      preferred.current??=lastViewedTab.current??undefined;
      try{
        const keys=await createRemoteKeys();
        if(disposed)return;
        setFrame(null);setRelay(value=>({...value,manual:false}));setCommandSeq(0);setActionError('');
        current={context:{helperId:props.helperId,sessionId:crypto.randomUUID(),clientId:crypto.randomUUID()},privateKey:keys.privateKey,frameSeq:0,inputSeq:0};
        endpoint.current=current;
        await request(current.context,'open',{publicKey:keys.publicKey});
        if(disposed){void request(current.context,'close',{},true).catch(()=>{});return;}
        events=new EventSource(`/api/operations/remote?${new URLSearchParams({...current.context})}`);
        events.onmessage=event=>{
          if(disposed)return;
          try{
            const value=JSON.parse(event.data) as Relay;
            lastEvent=performance.now();
            void consume(value,'stream').catch(()=>{lastEvent=0;});
          }catch{lastEvent=0;}
        };
        events.onerror=()=>{lastEvent=0;};
        void poll();
      }catch(cause){if(!disposed){
        setError(cause instanceof Error?cause.message:'Private browser could not connect.');
        timer=setTimeout(()=>setReconnect(value=>value+1),4000);
      }}
    }
    void open();
    const leaving=()=>{events?.close();if(current)void request(current.context,'close',{},true).catch(()=>{});};
    window.addEventListener('pagehide',leaving);
    return()=>{
      disposed=true;mounted.current=false;clearTimeout(timer);events?.close();window.removeEventListener('pagehide',leaving);
      endpoint.current=null;setText('');
      // A failed close cannot leave control indefinite: both viewer and lease expire in 15s.
      if(current)void request(current.context,'close',{},true).catch(()=>{});
    };
  },[props.helperId,reconnect,visible]);
  const lifecycle=props.lifecycle&&(!relay.lifecycle||Date.parse(props.lifecycle.requestedAt)>Date.parse(relay.lifecycle.requestedAt))?props.lifecycle:relay.lifecycle;
  const relayClosed=relay.browserClosed===true&&(!lifecycle||!relay.lifecycle||lifecycle.id===relay.lifecycle.id);
  const image=visible&&!error&&!relayClosed&&receivedFrame&&relayNow()-receivedFrame.capturedAt<8000
    &&(!lifecycle||receivedFrame.capturedAt>=Date.parse(lifecycle.finishedAt||lifecycle.requestedAt))?receivedFrame:null;
  const currentImageAt=firstImage.current.operation===(lifecycle?.id??null)?firstImage.current.time:null;
  const stage=browserStage(lifecycle,intent,image?.capturedAt??null,Boolean(error||(visible&&currentImageAt&&!image)),relayClosed,clock);
  const frame=stage==='ready'||stage==='discovering'?image:null;
  const fresh=Boolean(frame);
  const emptyMessage=browserStageLabel[stage];
  const announce=useEffectEvent((value:BrowserStage,at:number|null)=>props.onStage?.(value,at));
  useEffect(()=>{announce(stage,currentImageAt);},[stage,currentImageAt]);
  const [stageSince,setStageSince]=useState(Date.now);
  useEffect(()=>{setStageSince(Date.now());},[stage,lifecycle?.id,intent?.id]);
  const slow=clock-stageSince>15_000;
  const waiting=commandSeq>Number(relay.acknowledgedSeq??0);
  useEffect(()=>{if(waiting&&sentAt.current&&clock-sentAt.current>12_000)setUncertain(true);},[waiting,clock]);
  const updatedFrame=commandSeq===0||Boolean(endpoint.current&&endpoint.current.frameSeq>minimumFrame.current);
  const canInput=relay.manual===true&&fresh&&!pending&&!waiting&&!uncertain&&updatedFrame;
  const canChoose=fresh&&!pending&&!waiting&&!uncertain&&updatedFrame;
  const fittingViewport=Boolean(viewerSize&&frame&&(pending||waiting||!updatedFrame)
    && (viewerSize.width!==frame.geometry.width||viewerSize.height!==frame.geometry.height));
  const followPreferred=useEffectEvent(()=>{
    const target=preferred.current;
    if(canChoose&&target&&frame?.tabId!==target&&frame?.tabs.some(tab=>tab.id===target)){
      void input({type:'select-tab',targetId:target},false);
    }
  });
  useEffect(()=>{followPreferred();},[canChoose,frame?.tabId,frame?.tabs,props.selectedCdpTargetId]);
  async function control(action:'control'|'release') {
    const current=endpoint.current;
    if(!current||inputLock.current)return false;
    inputLock.current=true;setPending(true);queue.current=[];resizeAttempt.current={key:'',count:0};pointerStart.current=null;
    setActionError('');
    try{
      await request(current.context,action);
      if(endpoint.current!==current)return;
      setRelay(value=>({...value,manual:false,reserved:action==='control',controlBlocked:action==='release',status:action==='control'?'Stopping automation; waiting for the helper to be idle':'Manual control released'}));
      onManual.current?.();
      return true;
    }catch(cause){if(endpoint.current===current)setActionError(cause instanceof Error?cause.message:'Control request failed.');return false;}
    finally{if(endpoint.current===current){inputLock.current=false;if(mounted.current)setPending(false);}}
  }
  async function input(action:RemoteAction,notify=true) {
    const current=endpoint.current;
    if(!(action.type==='select-tab'?canChoose:canInput)||!current?.key||!frame||inputLock.current)return;
    inputLock.current=true;setPending(true);
    setActionError('');
    try{
      const seq=++current.inputSeq;
      minimumFrame.current=current.frameSeq;
      // Estimate server time from the most recent reply and leave headroom
      // for clock differences between relay instances without extending TTL.
      const command=await sealRemote(current.key,current.context,'input',seq,{...action,frameId:frame.frameId,tabId:frame.tabId,geometry:frame.geometry},relayNow()-250);
      if(endpoint.current!==current)return;
      sentAt.current=Date.now();setCommandSeq(seq);
      await request(current.context,action.type==='select-tab'?'view-tab':'input',{command});
      if(endpoint.current!==current)return;
      if(action.type==='select-tab'&&notify){selectedTab.current=action.targetId;lastViewedTab.current=action.targetId;}
      if(action.type==='type')setText('');
    }catch(cause){if(endpoint.current===current){setUncertain(true);setActionError(cause instanceof Error?cause.message:'Input was not confirmed. Reconnect and inspect before retrying.');}}
    finally{if(endpoint.current===current){inputLock.current=false;if(mounted.current)setPending(false);}}
  }
  function enqueue(action:BufferedInput) {
    if(!relay.manual||!fresh||uncertain||!frame)return;
    const last=queue.current.at(-1);
    const sameTarget=last?.tabId===frame.tabId&&last.url===frame.geometry.url
      &&last.width===frame.geometry.width&&last.height===frame.geometry.height;
    if(sameTarget&&last.action.type==='type'&&action.type==='type'
      &&last.action.text.length+action.text.length<=4000) {
      last.action.text+=action.text;
    } else if(sameTarget&&last.action.type==='scroll'&&action.type==='scroll') {
      last.action={...action,x:clampWheel(last.action.x+action.x),y:clampWheel(last.action.y+action.y)};
    } else if(sameTarget&&last.action.type==='scroll-to'&&action.type==='scroll-to') {
      last.action=action;
    } else if(queue.current.length<24) {
      queue.current.push({tabId:frame.tabId,url:frame.geometry.url,width:frame.geometry.width,height:frame.geometry.height,action});
    } else {
      setActionError('Input is arriving faster than the VM can apply it. Wait for the browser to catch up.');
      return;
    }
    updateQueue(value=>value+1);
  }
  const drainQueue=useEffectEvent(()=>{
    if(!relay.manual||uncertain){queue.current=[];return;}
    if(!canInput||!frame||inputLock.current)return;
    const next=queue.current.shift();
    if(!next)return;
    if(next.tabId!==frame.tabId||next.url!==frame.geometry.url||next.width!==frame.geometry.width||next.height!==frame.geometry.height){
      queue.current=[];setActionError('The VM page changed. Pending keyboard and mouse input was cleared.');return;
    }
    void input(next.action);
  });
  useEffect(()=>{drainQueue();},[canInput,frame,queueVersion,relay.manual,uncertain]);
  useEffect(()=>{
    if(!relay.manual||uncertain||frame?.geometry.scrollY===scrollDraft)setScrollDraft(null);
  },[frame?.geometry.scrollY,relay.manual,scrollDraft,uncertain]);
  const wheel=useEffectEvent((event:WheelEvent)=>{
    const image=imageRef.current;
    if(!props.fullPage||!image||!frame||!fresh||!relay.manual||event.ctrlKey||event.metaKey)return;
    event.preventDefault();
    const scale=event.deltaMode===1?24:event.deltaMode===2?frame.geometry.height:1;
    enqueue({type:'scroll',x:clampWheel(event.deltaX*scale),y:clampWheel(event.deltaY*scale),at:browserPoint(frame,image,event.clientX,event.clientY)});
  });
  const hasFrame=Boolean(frame);
  useEffect(()=>{
    const image=imageRef.current;
    if(!props.fullPage||!image)return;
    const onWheel=(event:WheelEvent)=>wheel(event);
    image.addEventListener('wheel',onWheel,{passive:false});
    return()=>image.removeEventListener('wheel',onWheel);
  },[props.fullPage,hasFrame]);
  useEffect(()=>{
    const canvas=canvasRef.current;
    if(!props.responsive||!canvas){setViewerSize(null);return;}
    let timer:ReturnType<typeof setTimeout>;
    const observer=new ResizeObserver(([entry])=>{
      clearTimeout(timer);
      const {width,height}=entry.contentRect;
      timer=setTimeout(()=>setViewerSize({
        width:Math.max(REMOTE_VIEWPORT_LIMITS.minWidth,Math.min(props.fitLargeViewport?REMOTE_VIEWPORT_LIMITS.maxWidth:1920,Math.floor(width))),
        height:Math.max(REMOTE_VIEWPORT_LIMITS.minHeight,Math.min(props.fitLargeViewport?REMOTE_VIEWPORT_LIMITS.maxHeight:1600,Math.floor(height))),
      }),180);
    });
    observer.observe(canvas);
    return()=>{observer.disconnect();clearTimeout(timer);};
  },[props.responsive,props.fitLargeViewport,hasFrame]);
  const resizeViewer=useEffectEvent(()=>{
    if(!props.responsive||!canInput||!frame||!viewerSize||queue.current.length||pointerStart.current)return;
    const {width,height}=viewerSize;
    if(frame.geometry.width===width&&frame.geometry.height===height)return;
    const sizeKey=`${frame.tabId}:${width}:${height}`;
    if(resizeAttempt.current.key!==sizeKey)resizeAttempt.current={key:sizeKey,count:0};
    if(resizeAttempt.current.count>=3)return;
    resizeAttempt.current.count++;
    void input({type:'resize',width,height});
  });
  useEffect(()=>{resizeViewer();},[canInput,frame?.tabId,frame?.geometry.width,frame?.geometry.height,viewerSize]);
  function navigate() {
    const raw=address?.trim();
    if(!raw||!canInput||queue.current.length)return;
    const url=/^[a-z][a-z\d+.-]*:/i.test(raw)?raw:`https://${raw}`;
    if(url.length>4000||!safeRemoteUrl(url)){setActionError('Enter a public HTTPS address without credentials or a custom port.');return;}
    setAddress(null);
    void input({type:'navigate',url});
  }
  async function minimize() {
    if(!relay.shared&&(relay.reserved||relay.manual)&&!await control('release'))return;
    props.onFloat?.();
  }
  function startPointer(event:PointerEvent<HTMLImageElement>) {
    if(!frame||!canInput||queue.current.length||event.button!==0||!event.isPrimary)return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerStart.current={pointer:event.pointerId,clientX:event.clientX,clientY:event.clientY,frame};
  }
  function endPointer(event:PointerEvent<HTMLImageElement>) {
    const start=pointerStart.current;
    if(!start||start.pointer!==event.pointerId)return;
    pointerStart.current=null;
    if(!canInput||!frame||start.frame.tabId!==frame.tabId||!sameRemoteGeometry(start.frame.geometry,frame.geometry))return;
    const image=event.currentTarget;
    const end=browserPoint(frame,image,event.clientX,event.clientY);
    const dx=start.clientX-event.clientX,dy=start.clientY-event.clientY;
    const touch=event.pointerType==='touch';
    if(touch&&Math.hypot(dx,dy)>8) {
      const rect=image.getBoundingClientRect();
      enqueue({type:'scroll',x:clampWheel(dx*frame.geometry.width/rect.width),
        y:clampWheel(dy*frame.geometry.height/rect.height),at:browserPoint(frame,image,start.clientX,start.clientY)});
      return;
    }
    const from=browserPoint(frame,image,start.clientX,start.clientY);
    if(!touch)keyboardRef.current?.focus({preventScroll:true});
    if(!touch&&props.responsive&&Math.hypot(from.x-end.x,from.y-end.y)>5) {
      void input({type:'drag',from,to:end});
    } else {
      void input({type:'tap',...end});
    }
  }
  function cancelPointer(event:PointerEvent<HTMLImageElement>) {
    if(pointerStart.current?.pointer===event.pointerId)pointerStart.current=null;
  }
  const button='inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-cyan-700 disabled:opacity-40';
  const tool='grid size-10 shrink-0 place-items-center rounded-md text-slate-700 hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-cyan-700 disabled:opacity-35';
  const popOutHref=frame?.tabId?`/course-browser?tab=${encodeURIComponent(frame.tabId)}`:'/course-browser';
  const closeTab = props.canCloseTab && frame ? (closingTab ? <div role="group" aria-label="Confirm VM tab closure" className="flex flex-wrap items-center gap-2">
    <span>Close “{closingTab.title}” on the VM? Your local viewer will stay open.</span>
    <button type="button" className={button} disabled={!canInput||frame.tabId!==closingTab.id||frame.geometry.url!==closingTab.url} onClick={()=>{
      void input({type:'close-tab',targetId:closingTab.id});setClosingTab(null);
    }}>Confirm close</button><button type="button" className={button} onClick={()=>setClosingTab(null)}>Cancel</button>
  </div> : <button type="button" className={button} disabled={!canInput} onClick={()=>{
    const tab=frame.tabs.find(item=>item.id===frame.tabId);
    if(tab)setClosingTab({id:tab.id,title:tab.title||'Untitled tab',url:frame.geometry.url});
  }}>Close VM tab</button>) : null;
  if(!frame && (props.canCloseTab||lifecycle||intent||relay.browserClosed)) {
    const progressing=['starting','connecting','closing','disconnected'].includes(stage);
    return <section aria-label="Course browser" className={props.fullPage?'grid h-full place-content-center gap-3 bg-slate-950 p-6 text-white':'grid min-h-40 place-content-center gap-3 rounded-xl bg-slate-950 p-6 text-white'}>
      <p role="status" aria-live="polite" className="flex items-center justify-center gap-2 font-semibold">{progressing&&<LoaderCircle aria-hidden="true" className="size-4 animate-spin"/>}{emptyMessage}</p>
      {props.fullPage&&stage==='closed'&&<a href="/" className="text-center underline">Open Operations to start the browser</a>}
      {(slow&&progressing||stage==='failed')&&<div className="space-y-2 text-center text-sm"><p>{stage==='closing'?'Waiting for the helper to confirm closure.':stage==='starting'?'Waiting for the helper to start the browser.':stage==='failed'?'Check the latest browser request in Advanced.':'Waiting for a fresh browser image.'}</p><button className="rounded border px-3 py-2" onClick={()=>setReconnect(v=>v+1)}>Reconnect viewer</button></div>}
      {!props.fullPage&&props.canPopOut&&<a className="text-center text-sm underline" href={popOutHref} target="_blank" rel="noopener noreferrer">Open in new tab</a>}
    </section>;
  }
  const discovery=stage==='discovering'?<div role="status" className="flex flex-wrap items-center gap-2 p-2 text-sm"><LoaderCircle className="size-4 animate-spin" aria-hidden="true"/>{browserStageLabel.discovering}{slow&&(props.onDiscover?<button type="button" className={button} onClick={props.onDiscover}>Check tabs again</button>:<a href="/" className="underline">Check tabs in Operations</a>)}</div>:null;
  const addressBar=<form className="order-last flex min-w-0 flex-[1_0_100%] rounded-md border border-slate-300 bg-white sm:order-none sm:flex-1" onSubmit={event=>{event.preventDefault();navigate();}}>
          <input aria-label="VM address" value={frame?(address??frame.geometry.url):''} onChange={event=>setAddress(event.target.value)} onKeyDown={event=>{if(event.key==='Escape')setAddress(null);}} readOnly={!relay.manual||!frame} maxLength={4000} spellCheck={false} autoComplete="off" className="min-h-10 min-w-0 flex-1 rounded-l-md px-3 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-cyan-700 sm:text-sm"/>
          <button type="submit" aria-label="Go to address" title="Go to address" disabled={!canInput||!address?.trim()} className={tool}><ArrowRight className="size-4"/></button>
        </form>;
  if(props.fullPage) return <section aria-label="Course browser" data-relay-transport={relay.transport} className="flex h-full min-h-0 flex-col">
    <header className="shrink-0 border-b border-slate-400 bg-slate-100 px-2 py-2 sm:px-4">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <div aria-label="Browser navigation" className="flex">
          <button type="button" aria-label="Back" title="Back" disabled={!canInput} onClick={()=>void input({type:'back'})} className={tool}><ArrowLeft className="size-4"/></button>
          <button type="button" aria-label="Forward" title="Forward" disabled={!canInput} onClick={()=>void input({type:'forward'})} className={tool}><ArrowRight className="size-4"/></button>
          <button type="button" aria-label="Stop loading" title="Stop loading" disabled={!canInput} onClick={()=>void input({type:'stop'})} className={tool}><Square className="size-3.5"/></button>
          <button type="button" aria-label="Refresh" title="Refresh" disabled={!canInput} onClick={()=>void input({type:'reload'})} className={tool}><RefreshCw className="size-4"/></button>
        </div>
        {addressBar}
        {relay.shared===false&&<button type="button" disabled={pending||(!relay.reserved&&(!fresh||relay.controlBlocked===true))} onClick={()=>void control(relay.reserved?'release':'control')} className={button}>
          <Hand className="size-4" aria-hidden="true"/>{relay.reserved?'Release control':'Take control'}
        </button>}
        <button ref={controlRef} type="button" aria-label="Reconnect viewer" title="Reconnect viewer" onClick={()=>setReconnect(value=>value+1)} className={tool}><RefreshCw className="size-4"/></button>
        {frame&&relay.manual&&<button type="button" aria-label="Open VM keyboard" title="Open VM keyboard" onClick={()=>keyboardRef.current?.focus({preventScroll:true})} className={tool}><Keyboard className="size-4"/></button>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-slate-700">
        {closeTab}
        {frame&&<label className="flex max-w-full items-center gap-2 font-semibold">VM tab<select value={frame.tabId} disabled={!canChoose} onChange={event=>{preferred.current=undefined;void input({type:'select-tab',targetId:event.target.value});}} className="min-h-8 min-w-0 max-w-[min(440px,65vw)] truncate rounded border border-slate-300 bg-white px-2 font-normal">{frame.tabs.map(tab=><option key={tab.id} value={tab.id}>{tab.title||'Untitled tab'}</option>)}</select></label>}
        {discovery}
        <p role="status" hidden={stage==='discovering'}>{error||actionError||(uncertain?'Input was not confirmed. Reconnect before retrying.':waiting?'Waiting for the VM to apply input…':relay.controlBlocked?'Another viewer has control or is releasing it.':relay.status?.includes('not confirmed')||relay.status==='Download started on the VM.'?relay.status:!frame?emptyMessage:relay.manual?'Click the page to type. F2 returns to the toolbar.':relay.reserved?'Waiting for automation to stop…':frame?'View only':'Connecting to the VM browser…')}</p>
      </div>
    </header>
    <div ref={canvasRef} className="relative min-h-0 flex-1 overflow-hidden bg-slate-950 focus-within:ring-2 focus-within:ring-inset focus-within:ring-cyan-400" style={{containerType:'size'}}>
      {frame?<img ref={imageRef} src={`data:image/jpeg;base64,${frame.jpeg}`} alt="Live view of the VM browser" draggable={false}
        className={`absolute inset-0 m-auto h-auto max-h-full max-w-full select-none ${relay.manual?'touch-none cursor-default':''}`}
        style={{width:`min(100cqw, calc(100cqh * ${frame.geometry.width/frame.geometry.height}))`}}
        onPointerDown={startPointer} onPointerCancel={cancelPointer} onPointerUp={endPointer}/>
        :<p className="p-6 text-sm text-white">{emptyMessage}</p>}
      <textarea ref={keyboardRef} aria-label="Type into the VM browser" className="sr-only text-base" disabled={!relay.manual||!frame} autoComplete="off" spellCheck={false}
        onKeyDown={event=>{
          if(event.key==='F2'){event.preventDefault();controlRef.current?.focus();return;}
          if(event.nativeEvent.isComposing||event.metaKey||event.altKey)return;
          const selectAll=event.ctrlKey&&event.key.toLowerCase()==='a';
          if(event.ctrlKey&&!selectAll)return;
          const key=selectAll?'Control+A':event.shiftKey&&event.key==='Tab'?'Shift+Tab':event.key;
          if((REMOTE_KEYS as readonly string[]).includes(key)){event.preventDefault();enqueue({type:'key',key});}
        }}
        onCompositionEnd={event=>{if(event.currentTarget.value)enqueue({type:'type',text:event.currentTarget.value.slice(0,4000)});event.currentTarget.value='';}}
        onChange={event=>{if((event.nativeEvent as InputEvent).isComposing)return;const text=event.currentTarget.value;if(text)enqueue({type:'type',text:text.slice(0,4000)});event.currentTarget.value='';}}/>
      {props.responsive&&relay.manual&&frame&&Number(frame.pageScrollMax)>0&&
        <input type="range" aria-label="VM page scrollbar" min={0} max={frame.pageScrollMax} step={1}
          value={Math.min(frame.pageScrollMax!,scrollDraft??frame.geometry.scrollY)}
          className="absolute inset-y-1 right-0 z-10 m-0 w-4 cursor-ns-resize accent-cyan-700"
          style={{writingMode:'vertical-lr',direction:'ltr',height:'calc(100% - 8px)'}} disabled={!fresh||uncertain||fittingViewport}
          onChange={event=>{const y=event.currentTarget.valueAsNumber;setScrollDraft(y);enqueue({type:'scroll-to',y});}}/>}
    </div>
  </section>;
  return <section aria-labelledby="remote-browser-heading" className={props.floating?'fixed bottom-4 right-3 z-40 w-[min(340px,calc(100vw-24px))] overflow-hidden rounded-xl border border-slate-500 bg-white shadow-lg':'min-w-0 overflow-hidden rounded-xl border border-slate-300 bg-white'}>
    {props.floating?<><header className="flex items-center justify-between px-3 py-1"><h2 id="remote-browser-heading" className="text-sm font-semibold">Live course browser</h2><div className="flex"><button type="button" aria-label="Expand browser preview" onClick={props.onExpand} className="grid min-h-11 min-w-11 place-items-center"><Maximize2 className="size-4"/></button><button type="button" aria-label="Close browser preview" onClick={props.onClose} className="grid min-h-11 min-w-11 place-items-center"><X className="size-4"/></button></div></header>{frame?<button type="button" onClick={props.onExpand} aria-label="Open full browser view" className="block w-full bg-slate-950"><img src={`data:image/jpeg;base64,${frame.jpeg}`} alt="Live course browser preview" className="mx-auto max-h-[32vh] w-auto max-w-full"/></button>:<p className="p-3 text-sm">{emptyMessage}</p>}<p role="status" className="px-3 py-2 text-xs text-slate-600">{relay.browserClosed?'VM browser closed':!visible?'Preview paused while this app is in the background.':!fresh?'Waiting for a fresh image…':'View only · tap to expand'}</p></>:<>
    <header className="space-y-3 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="remote-browser-heading" className="text-xl font-semibold text-slate-950">Course browser</h2><span role="status" className="flex items-center gap-2 text-sm font-semibold text-cyan-900">{relay.manual?<Hand className="size-4" aria-hidden="true"/>:<Eye className="size-4" aria-hidden="true"/>}{relay.shared?'Shared browser':relay.manual?'You have manual control':relay.reserved?'Waiting for automation to stop':'View only'}</span></div>
      <p className="max-w-2xl text-sm leading-6 text-slate-600">{relay.shared?'You and Vitriol can use this browser together.':'View the helper’s course browser here.'}</p>
      <div className="flex flex-wrap gap-2">
        {relay.shared===false&&(relay.reserved?<button type="button" disabled={pending} onClick={()=>void control('release')} className={button}>Release control</button>
          :<button type="button" disabled={!fresh||pending||relay.controlBlocked===true} onClick={()=>void control('control')} className={button}><Hand className="size-4" aria-hidden="true"/>Take control</button>)}
        <button type="button" onClick={()=>setReconnect(value=>value+1)} className={button}><RefreshCw className="size-4" aria-hidden="true"/>Reconnect</button>
        {props.onFloat?<button type="button" disabled={pending} onClick={()=>void minimize()} className={button}><Minimize2 className="size-4" aria-hidden="true"/>Float preview</button>:null}
        {props.canPopOut?<a href={popOutHref} target="_blank" rel="noopener noreferrer" className={button}><ExternalLink className="size-4" aria-hidden="true"/>Open in new tab</a>:null}
      </div>
      {relay.controlBlocked?<p role="status" className="text-sm text-slate-700">Waiting for the helper to release previous control, or another device has control.</p>:null}
      {actionError?<p role="alert" className="text-sm text-rose-800">{actionError}</p>:null}
      {uncertain?<p role="alert" className="text-sm text-amber-950">The last action could not be confirmed. Reconnect and inspect the page before trying again. It will not be repeated automatically.</p>:null}
      {error?<p role="alert" className="text-sm text-rose-800">{error}</p>:<p role="status" className="text-sm text-slate-600">{!visible?'Browser viewer paused while this page is hidden.':relay.status||'Connecting privately to your helper…'}{waiting?' · Waiting for input acknowledgement':''}</p>}
      {frame&&addressBar}
      {discovery}
      {closeTab}
      {frame?<label className="grid gap-2 text-sm font-semibold text-slate-800">VM tab<select value={frame.tabId} disabled={!canChoose} onChange={event=>{preferred.current=undefined;void input({type:'select-tab',targetId:event.target.value});}} className="min-h-12 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-base font-normal">{frame.tabs.map(tab=><option key={tab.id} value={tab.id}>{tab.title||'Untitled tab'}</option>)}</select></label>:null}
    </header>
    <div className="min-h-40 bg-slate-950">
      {/* The image uses its intrinsic aspect ratio; taps map to existing CSS pixels, never device emulation. */}
      {frame?<img src={`data:image/jpeg;base64,${frame.jpeg}`} alt="Live view of the selected course browser tab" draggable={false}
        onPointerDown={startPointer} onPointerCancel={cancelPointer} onPointerUp={endPointer}
        className={`block h-auto w-full select-none ${relay.manual?'touch-none':''} ${canInput?'cursor-crosshair':'cursor-default'}`}/>:<p className="p-6 text-sm text-slate-200">{emptyMessage}</p>}
    </div>
    <div className="space-y-4 p-4 sm:p-6">
      <div aria-label="Browser navigation" className="flex flex-wrap gap-2"><button type="button" disabled={!canInput} onClick={()=>void input({type:'back'})} className={button}><ArrowLeft className="size-4" aria-hidden="true"/>Back</button><button type="button" disabled={!canInput} onClick={()=>void input({type:'forward'})} className={button}><ArrowRight className="size-4" aria-hidden="true"/>Forward</button><button type="button" disabled={!canInput} onClick={()=>void input({type:'reload'})} className={button}><RefreshCw className="size-4" aria-hidden="true"/>Refresh</button></div>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={!canInput} onClick={()=>void input({type:'scroll',x:0,y:-500})} className={button}><ArrowUp className="size-4" aria-hidden="true"/>Scroll up</button><button type="button" disabled={!canInput} onClick={()=>void input({type:'scroll',x:0,y:500})} className={button}><ArrowDown className="size-4" aria-hidden="true"/>Scroll down</button><label className="sr-only" htmlFor="remote-key">Send a key</label><select id="remote-key" aria-label="Send a key" disabled={!canInput} value="" onChange={event=>void input({type:'key',key:event.target.value})} className="min-h-11 rounded-md border border-slate-300 bg-white px-3 text-base"><option value="" disabled>Send a key…</option>{REMOTE_KEYS.map(key=><option key={key}>{key}</option>)}</select></div>
      <form onSubmit={event=>{event.preventDefault();void input({type:'type',text});}} className="space-y-2">
        <label className="grid gap-2 text-sm font-semibold text-slate-800">Type or paste into the focused browser field<textarea value={text} onChange={event=>setText(event.target.value)} disabled={!relay.manual||!frame} maxLength={4000} rows={2} autoComplete="off" spellCheck={false} className="w-full rounded-md border border-slate-300 bg-white p-3 text-base font-normal"/></label>
        <button type="submit" disabled={!canInput||!text} className={button}><Send className="size-4" aria-hidden="true"/>Send text</button>
        <p className="text-xs leading-5 text-slate-600">Frames and input are encrypted between this device and the helper. Text is not saved in the Operations draft. </p>
      </form>
    </div>
    </>}
    {frame?<BrowserPictureInPicture jpeg={frame.jpeg} controlsHidden={props.floating} disabled={(!relay.shared&&Boolean(relay.reserved||relay.manual))||!fresh} onOpen={props.onFloat}/>:null}
  </section>;
}
