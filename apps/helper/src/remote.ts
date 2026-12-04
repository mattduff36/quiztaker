import { createRemoteKeys, deriveRemoteKey, openRemote, sealRemote, type RemoteContext, type RemoteFrame, type RemoteInput, type SealedRemote } from '@quiztaker/core/remote';
import { RemoteBrowser } from './remote-browser.js';
export type RemoteExchange={sessions:Array<{sessionId:string;clientId:string;viewerKey:string;shared?:boolean;reserved:boolean;manual:boolean;command:(SealedRemote&{viewOnly?:boolean})|null;leaseUntil:number}>;manualReserved:boolean;leaseUntil?:number};
type Update={sessionId:string;publicKey:string;frame?:SealedRemote;ack?:number;status?:string};
export type RemoteExchangeInput={idle:boolean;updates:Update[]};
type Endpoint={context:RemoteContext;publicKey:string;key:CryptoKey;frameSeq:number;inputSeq:number;ack:number;status:string};
type RemoteWatch = (onWake: () => void, signal: AbortSignal) => Promise<void>;

/** Independent bounded poller: never blocks heartbeat, job polling, or history sync. */
export class RemoteBroker {
  private endpoints=new Map<string,Endpoint>();
  private timer:ReturnType<typeof setTimeout>|null=null;
  private stopped=false;
  private reserved=false;
  private reservationUntil=0;
  private inputActive=false;
  private generation=0;
  private announced=false;
  private updates:Update[]=[];
  private watch?:RemoteWatch;
  private watcher?:AbortController;
  private working=false;
  private urgent=false;
  constructor(private readonly helperId:string,private readonly exchange:(input:RemoteExchangeInput)=>Promise<RemoteExchange>,
    private readonly idle:()=>boolean,private readonly notice:(message:string)=>void,
    private readonly browser=new RemoteBrowser(`http://127.0.0.1:${Number(process.env.PLAYWRIGHT_CDP_PORT||9222)}`),private readonly now:()=>number=Date.now) {}
  get blocksAutomation():boolean {return (this.reserved&&this.now()<this.reservationUntil)||this.inputActive;}
  start(watch?:RemoteWatch) {this.watch=watch;void this.tick();}
  stop() {this.stopped=true;this.generation++;if(this.timer)clearTimeout(this.timer);this.watcher?.abort();this.endpoints.clear();this.browser.clear();void this.browser.resetViewport().catch(()=>{});}
  private wake() {
    if(this.stopped)return;
    if(this.working){this.urgent=true;return;}
    if(this.timer)clearTimeout(this.timer);
    void this.tick();
  }
  private watchWhileViewed(active:boolean) {
    if(!active){this.watcher?.abort();this.watcher=undefined;return;}
    if(this.watcher||!this.watch)return;
    const watcher=new AbortController();
    this.watcher=watcher;
    void this.watch(()=>this.wake(),watcher.signal).catch(()=>{});
  }
  private async tick() {
    this.working=true;
    this.urgent=false;
    const generation=this.generation;
    try{
      const result=await this.exchange({idle:this.idle()&&!this.inputActive,updates:this.updates});
      this.updates=[];
      if(this.stopped||generation!==this.generation)return;
      this.reserved=result.manualReserved;
      this.reservationUntil=result.manualReserved&&Number.isFinite(result.leaseUntil)
        ? Math.min(Number(result.leaseUntil),this.now()+15_000):0;
      const manual=result.sessions.some(session=>session.manual);
      if(manual!==this.announced){this.announced=manual;this.notice(manual?'Manual browser control · Operations viewer':'Manual browser control released');}
      const live=new Set(result.sessions.map(session=>session.sessionId));
      this.watchWhileViewed(live.size>0);
      for(const id of this.endpoints.keys())if(!live.has(id))this.endpoints.delete(id);
      if(!live.size)this.browser.clear();
      let captured:RemoteFrame|undefined;
      for(const session of result.sessions) {
        let endpoint=this.endpoints.get(session.sessionId);
        if(!endpoint) {
          const keys=await createRemoteKeys();
          endpoint={context:{helperId:this.helperId,sessionId:session.sessionId,clientId:session.clientId},publicKey:keys.publicKey,
            key:await deriveRemoteKey(keys.privateKey,session.viewerKey),frameSeq:0,inputSeq:0,ack:0,status:'Connected'};
          this.endpoints.set(session.sessionId,endpoint);
        }
        if(session.command) {
          captured=undefined;
          let fitting=false;
          try {
            const command=await openRemote<RemoteInput>(endpoint.key,endpoint.context,'input',session.command,endpoint.inputSeq);
            fitting=command.type==='resize';
            endpoint.inputSeq=session.command.seq;
            const viewOnly=session.command.viewOnly===true;
            if(viewOnly&&manual&&!session.manual)throw new Error('Another viewer has manual control');
            const deadline=Math.min(session.command.expiresAt,viewOnly?Infinity:session.leaseUntil-1000,Date.now()+5000);
            this.inputActive=true;
            try {
              const outcome=await this.browser.input(command,()=>!this.stopped&&Date.now()<deadline&&(viewOnly||(session.manual&&(session.shared===true||(this.reserved&&this.idle())))),viewOnly);
              endpoint.status=outcome==='download-started'?'Download started on the VM.':fitting?'Viewport fitted':'Input applied';
            }
            finally {this.inputActive=false;}
          }catch {endpoint.status=fitting?'Viewport resize was not confirmed.':'Action not confirmed. Inspect the latest page before trying again.';}
          endpoint.ack=Math.max(endpoint.ack,session.command.seq);
          this.urgent=true;
        }
        const update:Update={sessionId:session.sessionId,publicKey:endpoint.publicKey,ack:endpoint.ack,status:endpoint.status};
        try {
          // Both viewers see the same VM. Capture once until a command changes
          // the scene; leases and encryption remain specific to each session.
          captured??=await this.browser.frame(session.manual);
          const frame={...captured,manual:session.manual};
          if(this.stopped)return;
          update.frame=await sealRemote(endpoint.key,endpoint.context,'frame',++endpoint.frameSeq,frame);
        }catch {update.status='Course browser unavailable or changing. Retrying; no window settings were changed.';}
        this.updates.push(update);
      }
    }catch {
      // No exception/payload reaches the terminal: login input and frames are private.
      if(this.endpoints.size)this.notice('Private browser relay reconnecting. Remote input is unavailable.');
      this.updates=[];
      // Reconnecting a viewer preserves the last fitted course viewport.
    }finally{
      this.working=false;
      if(!this.stopped)this.timer=setTimeout(()=>void this.tick(),this.urgent?0:this.blocksAutomation?250:this.endpoints.size?700:2000);
    }
  }
}
