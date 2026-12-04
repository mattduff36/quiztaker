import { createRequire } from 'node:module';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Browser, CDPSession, Page } from 'playwright';
import type sharp from 'sharp';
import { assertRemoteInput, sameRemoteGeometry, type RemoteFrame, type RemoteGeometry, type RemoteInput } from '@quiztaker/core/remote';
import { getAutomationRoot } from './config.js';

const require=createRequire(import.meta.url);
// The viewer only sends input from a fresh image. Keep its frame reference
// long enough for the encrypted command to make the return trip to the VM.
const FRAME_REFERENCE_MS=16_000;
const FRAME_REFERENCE_LIMIT=24;
type BrowserTools={browserTargetId:(page:Page)=>Promise<string>;selectBrowserPage:(pages:Page[],index:number,id:string)=>Promise<Page>};
export class RemoteBrowser {
  private browser:Browser|null=null;
  private selected:string|null=null;
  private observed=new WeakSet<Page>();
  private frames=new Map<string,Pick<RemoteFrame,'tabId'|'capturedAt'|'geometry'|'tabs'>>();
  private inventory:CDPSession|null=null;
  private manualViewport: {page:Page;session:CDPSession}|null=null;
  private readonly tabs:BrowserTools;
  private readonly capture:(page:Page,geometry:RemoteGeometry,format:string)=>Promise<Buffer>;
  private readonly protect:(page:Page)=>Promise<void>;
  constructor(private readonly endpoint:string, browser?:Browser) {
    const url=new URL(endpoint);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.protocol!=='http:')throw new Error('Remote browser must use local CDP');
    this.browser=browser??null;
    this.tabs=require(join(getAutomationRoot(),'lib','browser-tabs.js'));
    this.capture=require(join(getAutomationRoot(),'lib','stable-viewport-capture.js')).captureStableViewport;
    this.protect=require(join(getAutomationRoot(),'lib','course-launch.js')).protectSabaPopups;
  }
  private async connection() {
    if(!this.browser?.isConnected()){
      const {chromium}=require(join(getAutomationRoot(),'node_modules','playwright')) as typeof import('playwright');
      this.browser=await chromium.connectOverCDP(this.endpoint,{timeout:5000});
      this.inventory=null;
    }
    return this.browser;
  }
  private async geometry(page:Page):Promise<RemoteGeometry> {
    return page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,scrollX,scrollY,url:location.href}));
  }
  private observePopup(opener:Page, parentFollowed:Promise<void>=Promise.resolve()) {
    if(this.observed.has(opener))return;
    this.observed.add(opener);
    opener.on('popup',child=>{
      const followed=parentFollowed.then(async()=>{
        const openerId=await this.tabs.browserTargetId(opener);
        if(this.selected!==openerId)return;
        if(!/^https?:/.test(child.url())) {
          // Launchers can open about:blank before navigating to their real player.
          await child.waitForURL(url=>/^https?:$/.test(url.protocol),{timeout:15_000,waitUntil:'commit'});
        }
        const id=await this.tabs.browserTargetId(child);
        if(this.selected===openerId&&!child.isClosed()){this.selected=id;this.frames.clear();}
      }).catch(()=>{});
      this.observePopup(child,followed);
    });
  }
  async frame(manual:boolean):Promise<RemoteFrame> {
    const browser=await this.connection();
    const pages=browser.contexts().flatMap(context=>context.pages()).filter(page=>!page.isClosed());
    if(!pages.length)throw new Error('No existing course browser tab is open');
    for(const opener of pages)this.observePopup(opener);
    // A background player can be busy or navigating. Read titles from Chromium
    // once without waiting for JavaScript execution in every renderer.
    this.inventory??=await browser.newBrowserCDPSession();
    const {targetInfos}=await this.inventory.send('Target.getTargets');
    const titles=new Map(targetInfos.map(target=>[target.targetId,target.title]));
    const tabs=await Promise.all(pages.map(async page=>{
      const id=await this.tabs.browserTargetId(page);
      return {id,title:(titles.get(id)??'').slice(0,200),url:page.url()};
    }));
    if(!tabs.some(tab=>tab.id===this.selected))this.selected=(tabs.find(tab=>/^https?:/.test(tab.url))??tabs[0]!).id;
    const page=pages[tabs.findIndex(tab=>tab.id===this.selected)]!;
    const tabId=this.selected!;
    const geometry=await this.geometry(page);
    const pixels=await this.capture(page,geometry,'jpeg');
    const makeJpeg=require(join(getAutomationRoot(),'node_modules','sharp')) as typeof sharp;
    const jpeg=geometry.width<=1600&&geometry.height<=1600&&pixels.length<=480_000
      ? pixels : await makeJpeg(pixels).resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).jpeg({quality:48}).toBuffer();
    if(jpeg.length>480_000)throw new Error('Browser image exceeds the private relay limit');
    if(!sameRemoteGeometry(geometry,await this.geometry(page)))throw new Error('Browser changed during capture. Retrying.');
    const pageScrollMax=await page.evaluate(()=>Math.min(10_000_000,Math.max(0,(document.scrollingElement?.scrollHeight ?? innerHeight)-innerHeight)));
    // If a popup selected itself during capture, this frame still belongs to
    // its original tab. The input guard rejects it as soon as selection moves.
    const frame:RemoteFrame={frameId:randomUUID(),tabId,geometry,jpeg:jpeg.toString('base64'),tabs,capturedAt:Date.now(),manual,pageScrollMax};
    this.frames.set(frame.frameId,{tabId,geometry,tabs,capturedAt:frame.capturedAt});
    for(const [id,old] of this.frames)if(Date.now()-old.capturedAt>FRAME_REFERENCE_MS || this.frames.size>FRAME_REFERENCE_LIMIT)this.frames.delete(id);
    return frame;
  }
  async input(input:RemoteInput, authorized:()=>boolean,viewOnly=false):Promise<'download-started'|void> {
    assertRemoteInput(input);
    if(viewOnly&&input.type!=='select-tab')throw new Error('View-only access only permits choosing a capture tab');
    const frame=this.frames.get(input.frameId);
    if(!authorized())throw new Error('Manual control expired');
    if(!frame || Date.now()-frame.capturedAt>FRAME_REFERENCE_MS || input.tabId!==this.selected || frame.tabId!==input.tabId
      || !sameRemoteGeometry(frame.geometry,input.geometry))throw new Error('Browser image is stale. Wait for a fresh image.');
    const browser=await this.connection();
    const page=await this.tabs.selectBrowserPage(browser.contexts().flatMap(context=>context.pages()),0,input.tabId);
    if(input.type==='resize'){
      if(!authorized())throw new Error('Manual control expired');
      if(this.manualViewport?.page!==page){
        await this.resetViewport().catch(()=>{});
        this.manualViewport={page,session:await page.context().newCDPSession(page)};
      }
      if(!authorized())throw new Error('Manual control expired');
      await this.manualViewport.session.send('Emulation.setDeviceMetricsOverride',{
        width:input.width,height:input.height,deviceScaleFactor:1,mobile:false,
      });
      this.frames.clear();
      return;
    }
    const compareScroll=input.type!=='scroll'&&input.type!=='scroll-to';
    if(!sameRemoteGeometry(input.geometry,await this.geometry(page),compareScroll))throw new Error('Browser geometry changed. Wait for a fresh image.');
    if(!authorized())throw new Error('Manual control expired');
    if(!viewOnly)await this.protect(page);
    if(!authorized())throw new Error('Manual control expired');
    if(input.type==='scroll'||input.type==='drag'||input.type==='tap') {
      await page.bringToFront();
      if(!authorized())throw new Error('Manual control expired');
      if(!sameRemoteGeometry(input.geometry,await this.geometry(page),compareScroll)) {
        throw new Error('Browser geometry changed. Wait for a fresh image.');
      }
    }
    switch(input.type) {
      case 'back':await page.goBack({waitUntil:'commit',timeout:5000});break;
      case 'forward':await page.goForward({waitUntil:'commit',timeout:5000});break;
      case 'close-tab': {
        if (input.targetId !== input.tabId || this.selected !== input.targetId) throw new Error('The selected VM tab changed.');
        if (browser.contexts().flatMap(context => context.pages()).length === 1) await page.context().newPage();
        if (!authorized() || this.selected !== input.targetId || page.isClosed() || page.url() !== frame.geometry.url) throw new Error('The selected VM tab changed.');
        await page.close();
        this.frames.clear();
        break;
      }
      case 'reload':await page.reload({waitUntil:'commit',timeout:5000});break;
      case 'stop':{
        const session = await page.context().newCDPSession(page);
        try {if (authorized()) await session.send('Page.stopLoading');}
        finally {await session.detach();}
        break;
      }
      case 'tap':await page.mouse.click(input.x,input.y);break;
      case 'drag':
        await page.mouse.move(input.from.x,input.from.y);
        if(!authorized())throw new Error('Manual control expired');
        await page.mouse.down();
        try {if(authorized())await page.mouse.move(input.to.x,input.to.y,{steps:8});}
        finally {await page.mouse.up();}
        break;
      case 'scroll':{
        const point=input.at??{x:input.geometry.width/2,y:input.geometry.height/2};
        await page.mouse.move(point.x,point.y);
        if(!authorized())throw new Error('Manual control expired');
        const before=await page.evaluate(({x,y})=>{
          const root=document.scrollingElement;
          let node:Element|null=document.elementFromPoint(x,y);
          while(node&&node!==root){
            const style=getComputedStyle(node);
            if((node.scrollHeight>node.clientHeight&&/auto|scroll/.test(style.overflowY))
              ||(node.scrollWidth>node.clientWidth&&/auto|scroll/.test(style.overflowX)))break;
            node=node.parentElement;
          }
          return {nested:Boolean(node&&node!==root),x:(node||root)?.scrollLeft??0,y:(node||root)?.scrollTop??0};
        },point);
        if(!authorized())throw new Error('Manual control expired');
        await page.mouse.wheel(input.x,input.y);
        // Chromium occasionally acknowledges a wheel command without moving
        // the top-level document. Wait briefly for native scroll before
        // falling back to the document's scroll position on that same page.
        if(!before.nested){
          await page.waitForFunction(({x,y})=>scrollX!==x||scrollY!==y,before,{timeout:180}).catch(()=>{});
          if(authorized()&&page.url()===input.geometry.url){
            await page.evaluate(({before,x,y,point})=>{
              if(scrollX!==before.x||scrollY!==before.y||document.elementFromPoint(point.x,point.y)?.closest('iframe,canvas'))return;
              window.scrollBy({left:x,top:y,behavior:'instant'});
            },{before,x:input.x,y:input.y,point});
          }
        }
        break;
      }
      case 'scroll-to':
        await page.evaluate(y=>window.scrollTo({top:y,behavior:'instant'}),input.y);
        break;
      case 'type':await page.keyboard.insertText(input.text);break;
      case 'key':await page.keyboard.press(input.key);break;
      case 'select-tab':{
        const target=await this.tabs.selectBrowserPage(browser.contexts().flatMap(context=>context.pages()),0,input.targetId);
        if(!frame.tabs.some(tab=>tab.id===input.targetId))throw new Error('Tab was not in the current browser image');
        if(this.manualViewport?.page!==target)await this.resetViewport().catch(()=>{});
        if(!viewOnly){await this.protect(target);await target.bringToFront();}
        this.selected=input.targetId;
        break;
      }
      case 'navigate':{
        // Chromium reports download navigation as aborted even when the
        // browser accepted it. Confirm the download event for this action.
        let confirmDownload:(started:boolean)=>void=()=>{};
        const download=new Promise<boolean>(resolve=>{confirmDownload=resolve;});
        const onDownload=()=>confirmDownload(true);
        page.on('download',onDownload);
        let timer:ReturnType<typeof setTimeout>|undefined;
        try {
          await page.goto(input.url,{waitUntil:'commit',timeout:5000});
        } catch(error) {
          if(!(error instanceof Error) || !/ERR_ABORTED|download is starting/i.test(error.message))throw error;
          timer=setTimeout(()=>confirmDownload(false),500);
          if(!await download)throw error;
          this.frames.clear();
          return 'download-started';
        } finally {
          clearTimeout(timer);
          page.off('download',onDownload);
        }
        break;
      }
    }
    this.frames.clear();
  }
  async resetViewport():Promise<void> {
    const viewport=this.manualViewport;
    this.manualViewport=null;
    if(!viewport)return;
    try {await viewport.session.send('Emulation.clearDeviceMetricsOverride');}
    finally {await viewport.session.detach().catch(()=>{});this.frames.clear();}
  }
  clear():void {this.frames.clear();}
}
