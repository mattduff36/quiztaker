/** Offline browser tests of the real Operations component. No credentials, LMS or provider calls. */
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium,expect} from '@playwright/test';
import {createRemoteKeys,deriveRemoteKey,openRemote,sealRemote} from '@quiztaker/core/remote';
import sharp from 'sharp';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const temp=await mkdtemp(join(tmpdir(),'vitriol-operations-'));
const artifacts=process.env.OPERATIONS_UI_ARTIFACTS || join(root,'test-results','operations-ui');
await mkdir(artifacts,{recursive:true});
const helperId='11111111-1111-4111-8111-111111111111';
await writeFile(join(temp,'entry.tsx'),`import React from ${JSON.stringify(join(root,'node_modules/react/index.js').replaceAll('\\','/'))};
import{createRoot}from ${JSON.stringify(join(root,'node_modules/react-dom/client.js').replaceAll('\\','/'))};
import{OperationsClient}from ${JSON.stringify(join(root,'apps/web/src/components/operations-client.tsx').replaceAll('\\','/'))};
import{HelperOnboarding}from ${JSON.stringify(join(root,'apps/web/src/components/helper-onboarding.tsx').replaceAll('\\','/'))};
import{ReviewList}from ${JSON.stringify(join(root,'apps/web/src/components/review-list.tsx').replaceAll('\\','/'))};
import{RevokeHelperButton}from ${JSON.stringify(join(root,'apps/web/src/components/revoke-helper-button.tsx').replaceAll('\\','/'))};
import{AppShell}from ${JSON.stringify(join(root,'apps/web/src/components/app-shell.tsx').replaceAll('\\','/'))};
import{RemoteBrowserView}from ${JSON.stringify(join(root,'apps/web/src/components/remote-browser.tsx').replaceAll('\\','/'))};
function Fixture(){const[away,setAway]=React.useState(false);if(location.pathname==='/embedded-browser-test')return <RemoteBrowserView helperId="${helperId}" canCloseTab/>;if(location.pathname==='/course-browser-test')return <main className="h-dvh overflow-hidden"><RemoteBrowserView helperId="${helperId}" canCloseTab fullPage/></main>;return <AppShell email="operator@example.invalid"><div className="fixture">{location.pathname==='/setup-test'?<><HelperOnboarding download={{status:'unavailable',url:null}} connection={{state:'not-paired'}}/><RevokeHelperButton helperId="${helperId}"/><ReviewList reviews={[{id:'review-1',type:'test',title:'Review example',detail:'Review this item',next_action:'Retry the page',created_at:new Date().toISOString()}]}/></>:away?<p>Another page</p>:<><button onClick={()=>setAway(true)}>Navigate fixture away</button><OperationsClient helperId="${helperId}"/></>}</div></AppShell>};createRoot(document.getElementById('root')!).render(<Fixture/>);`);
await writeFile(join(temp,'navigation.ts'),`export const useRouter=()=>({refresh:()=>{}}); export const usePathname=()=>location.pathname;`);
await build({plugins:[{name:'test-router',setup(build){build.onResolve({filter:/^next\/navigation$/},()=>({path:join(temp,'navigation.ts')}));}}],entryPoints:[join(temp,'entry.tsx')],outfile:join(temp,'app.js'),bundle:true,format:'iife',platform:'browser',jsx:'automatic',tsconfig:join(root,'apps/web/tsconfig.json'),define:{'import.meta.url':'location.href','process.env.NODE_ENV':'"test"','process.env':'{}'}});
const css=await postcss([tailwind({base:join(root,'apps/web')})]).process(await readFile(join(root,'apps/web/src/app/globals.css'),'utf8'),{from:join(root,'apps/web/src/app/globals.css')});
await writeFile(join(temp,'app.css'),css.css+'\n:root{--font-plex:Arial}body{margin:0}.fixture{max-width:1120px;margin:auto;padding:24px}');

function state(){return{last:null,paused:false,online:true,connected:true,updatePhase:null,refreshes:0,checks:0,statusFailed:false,statusStale:false,activityPosts:0,pausePosts:0,jobs:new Map(),latest:null,serial:0,selected:null,blocked:false,retries:0,task:null,finishPosts:0,questionOutput:'',pairPosts:0,holdCapability:null};}
function reply(path,method,body,now,s){
  if(path==='/api/operations/followup'){s.followupPosts=(s.followupPosts||0)+1;if(body.action==='cancel'){s.followup.state='cancelled';return{status:'kept-open'};}s.followup.state='closing';s.followup.closeJobId=makeJob('close-browser');return{status:'ending',closeJobId:s.followup.closeJobId};}
  if(path==='/api/operations/shared'){
    s.shared??={revision:1,draft:{},sessionId:'22222222-2222-4222-8222-222222222222',clientId:null,workflowId:null,workflowClientId:null,workflowUntil:null,manual:false};
    if(body.action==='edit'){
      if(body.revision!==s.shared.revision)return{...s.shared,conflict:true};
      s.shared.draft={...s.shared.draft,...body.patch};s.shared.revision++;s.shared.clientId=body.clientId;
    }
    if(body.action==='begin'||body.action==='renew'){s.shared.workflowId=body.workflowId;s.shared.workflowClientId=body.clientId;s.shared.workflowUntil=new Date(now+30000).toISOString();}
    if(body.action==='end'){s.shared.workflowId=null;s.shared.workflowClientId=null;s.shared.workflowUntil=null;}
    if(body.action==='clear-guidance'){
      if(s.shared.draft.guidance?.trim()===body.text)s.shared.draft.guidance='';
      s.shared.revision++;
    }
    return{...s.shared};
  }
  const activity=()=>({paused:s.paused,lastActivityAt:new Date(s.last??now).toISOString(),expiresAt:new Date((s.last??now)+1_800_000).toISOString(),serverNow:new Date(now).toISOString()});
  const session=()=>s.noSession?null:({id:'22222222-2222-4222-8222-222222222222',revision:1,cdp_connected:s.connected,updated_at:new Date(now-(s.stale?120_000:0)).toISOString(),tabs:[...(!s.noCourse?[{targetId:'course',index:0,title:'Xerox course overview',url:s.courseUrl||'https://example.invalid/course',fingerprint:'course-fingerprint'}]:[]),{targetId:'blank',index:1,title:'Blank tab',url:'about:blank',fingerprint:'blank'}],roster:null,detection:null});
  function makeJob(capability){const id=`job-${++s.serial}`;const job={id,status:capability==='list-tabs'||capability===s.holdCapability?'running':'completed',capability_id:capability,outcome:{verified:true,status:'verified'},result:{ok:true,result:capability==='detect'?{detection:{detected:'server-assessment',tabIdx:0,url:s.courseUrl||'https://example.invalid/course',fingerprint:'course-fingerprint',detail:'Open a course page before attempting a final assessment.'}}:{}}};s.jobs.set(id,job);s.latest=job;return id;}
  if(path===`/api/helper/${helperId}/revoke`){s.revokes=(s.revokes||0)+1;return{ok:true};}
  if(path==='/api/helper/pair'){if(s.pairPosts++===0)return{__status:503,error:'Pairing is temporarily unavailable.'};return{code:'ABCD1234',expiresAt:new Date(now+2000).toISOString(),controlPlaneUrl:'https://example.invalid'};}
  if(path==='/api/reviews/review-1/resolve')return{__status:503,error:'Unavailable'};
  if(path==='/api/operations/activity'){
    if(s.last===null)s.last=now;
    if(body.action==='resume'){s.paused=false;s.last=now;}
    else if(body.action==='pause'){s.paused=true;s.pausePosts++;}
    else if(now-s.last>=1_800_000)s.paused=true;
    if(body.action==='activity'){s.activityPosts++;if(!s.paused)s.last=now;}
    if(body.action==='refresh'){if(s.refreshError)return{__status:503,error:'Browser refresh unavailable.'};if(s.paused)return{status:'skipped'};s.refreshes++;return{status:'queued',jobId:makeJob('list-tabs')};}
    return activity();
  }
  if(path==='/api/operations/context'){s.checks++;return{followup:s.followup?{...s.followup,serverNow:new Date(now).toISOString()}:null,helper:s.unpaired?null:{id:helperId,device_name:'Test PC',version:s.helperVersion||'1.0.19',protocol_version:2,is_online:s.online},helperUpdate:s.updatePhase?{needed:true,protocolBlocked:false,currentVersion:'1.0.19',latestVersion:'1.0.21',installerAvailable:true,canSelfUpdate:true,mode:'queue',requestedVersion:'1.0.21',error:null,phase:s.updatePhase,phaseVersion:'1.0.21',phaseUpdatedAt:new Date(now).toISOString(),inProgress:true,progressLabel:'Installing · waiting for the helper to reconnect'}:undefined,courseCoverage:[{source:'https://example.invalid/course',title:'Paper theory',inventoryObserved:true,updatedAt:new Date(now).toISOString(),topics:[{title:'Paper production',visitedAt:new Date(now).toISOString(),collectedAt:new Date(now).toISOString(),collectedChars:400},{title:'Paper types',visitedAt:new Date(now).toISOString(),collectedChars:0},{title:'Paper storage',collectedChars:0}]}],operatorActivity:s.last===null?null:activity(),session:session(),activeJob:s.latest,latestTask:s.task,captures:[],recentUrls:[],learnerEnabled:true};}
  if(path==='/api/operations/tasks/finish'){
    s.finishPosts++;const task=s.jobs.get(body.jobId);task.status=body.result;task.outcome={status:`operator-${body.result}`,verified:false,operatorResolution:{result:body.result,requestedAt:new Date(now).toISOString(),resolvedAt:new Date(now).toISOString(),reportedBy:'operator'}};s.task=task;return{ok:true,status:body.result,jobId:task.id};
  }
  if(path==='/api/services/status')return s.statusFailed?{__status:503,error:'Service status is unavailable.'}:{checkedAt:new Date(now).toISOString(),activity:{session:!s.paused&&s.online&&s.connected&&!s.noSession,task:Boolean(s.task&&['queued','running','dispatched'].includes(s.task.status))},helper:{online:s.online,lastSeenAt:new Date(now).toISOString()},browser:{connected:s.connected&&!s.noSession,checkedAt:new Date(now-(s.statusStale?120_000:0)).toISOString()},assistant:{ready:true,source:'personal',provider:'openai'}};
  if(path.startsWith('/api/operations/learning'))return s.memory||{id:null,objective:null,history:[]};
  if(path==='/api/operations/actions'){
    if(body.capabilityId==='start-browser'){s.startConfirm=body.confirm;s.starts=(s.starts||0)+1;if(s.actionError)return{__status:503,error:'Start unavailable.'};return{jobId:makeJob('start-browser'),plan:{planId:'consumed-start-plan'}};}
    if(body.capabilityId==='detect'&&!s.blocked){s.blocked=true;makeJob('list-tabs');return{plan:{planId:'detect-plan'},waitingForJob:true};}
    return{jobId:makeJob(body.capabilityId)};
  }
  if(path==='/api/jobs'){
    if(body.planId!=='detect-plan')throw Error('The foreground plan changed during refresh');
    if(s.retries++===0){s.latest.status='completed';return{__status:409,error:'A job is already active. Wait for it to finish or cancel it first.'};}
    return{jobId:makeJob('detect')};
  }
  if(path.startsWith('/api/jobs/')){const job=s.jobs.get(path.split('/').at(-1));
    if(job?.capability_id==='quick-scrape'){
      if(method==='DELETE'){s.recordingFinished=true;return{ok:true};}
      if(s.recordingFinished&&!s.waitForSaving){job.status='completed';job.result={ok:true,result:{folder:'C:/Fixtures/recording',pages:3,frames:7}};}
      return{job,events:s.waitForRecording ? [] : [{data:{text:'QUICK_SCRAPE_READY {}\n'}}],artifacts:[]};
    }
if(job&&job.capability_id!==s.holdCapability&&job.status!=='failed')job.status='completed';if(job?.capability_id==='quiz-learn'&&job.status!=='failed'&&s.questionOutput){job.status='awaiting-input';job.outcome={verified:false,status:'needs-user-input'};}return{job,events:job?.capability_id==='quiz-learn'?[...(s.questionOutput?[{data:{text:'LEARNER_PROGRESS '+JSON.stringify({message:'Reading course'})}}]:[]),{data:{text:s.questionOutput||s.progressOutput||''}}]:[],artifacts:[]};}
  throw Error(`Unexpected fixture request: ${method} ${path}`);
}
let servedState=state();
const server=createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){let text='';for await(const chunk of req)text+=chunk;const result=reply(req.url,req.method,text?JSON.parse(text):{},Date.now(),servedState);res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(result));return;}
    if(req.url==='/pdfjs-dist/legacy/build/pdf.worker.min.mjs'){
      res.writeHead(200,{'content-type':'text/javascript'});res.end(await readFile(join(root,'node_modules',req.url.slice(1))));return;
    }
    if(req.url==='/app.js'||req.url==='/app.css'){res.writeHead(200,{'content-type':req.url.endsWith('.js')?'text/javascript':'text/css'});res.end(await readFile(join(temp,req.url.slice(1))));return;}
    res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><title>Vitriol Operations verification</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
  }catch(error){res.writeHead(500);res.end(String(error));}
});
for(let attempt=0;attempt<10;attempt++){
  try{await new Promise((done,reject)=>{server.once('error',reject);server.listen(30000+Math.floor(Math.random()*20000),'127.0.0.1',()=>{server.removeListener('error',reject);done();});});break;}
  catch(error){if(!['EADDRINUSE','EACCES'].includes(error.code)||attempt===9)throw error;}
}
const url=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({channel:'chrome',headless:true});
let passed=false;
try{
  {
    const page = await browser.newPage(), fixture = state(), docs = [];
    let upload, selectedId, staleInventory = false, refreshedInventory = false;
    const resource = {id:'a'.repeat(64),title:'Course guide'};
    await page.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname, body = req.postDataJSON() || {};
      if (path === '/api/operations/material') {
        if (req.method()==='POST') {
          upload=body; docs.push({id:'upload',title:body.title,pageCount:body.pages.length});
          return route.fulfill({json:{document:docs[0]}});
        }
        return route.fulfill({json:{documents:docs}});
      }
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
      if (path === '/api/operations/actions' && ['course-pdf','list-tabs'].includes(body.capabilityId)) {
        expect(body.workflowId).toBeTruthy();
        expect(body.workflowId).toBe(fixture.shared.workflowId);
        expect(body.sharedClientId).toBe(fixture.shared.workflowClientId);
      }
      if (staleInventory && path === '/api/operations/context' && json.session) {
        json.session.tabs = json.session.tabs.filter(tab => tab.url === 'about:blank');
      }
      if (staleInventory && body.capabilityId === 'list-tabs') {
        staleInventory = false; refreshedInventory = true;
      }
      if (body.capabilityId==='course-pdf') {
        selectedId=body.capabilityInput.resourceId;
        const result=selectedId?{title:resource.title,importedPages:2,pageCount:2}:{resources:[resource]};
        fixture.jobs.get(json.jobId).result={ok:true,result};
      }
      return route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    await page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button',{name:/Xerox course overview/}).click();
    await page.getByText('Add PDF study material',{exact:true}).click();
    const sheet=await browser.newPage();
    await sheet.setContent('<p>First fixture page</p><p style="break-before:page">Second fixture page</p>');
    await page.locator('input[type=file]').setInputFiles({name:'study.pdf',mimeType:'application/pdf',buffer:await sheet.pdf()});
    await expect(page.getByText('Saved study.pdf. Read text on 2 of 2 pages.')).toBeVisible();
    expect(upload.pages).toEqual(['First fixture page','Second fixture page']);
    staleInventory = true;
    await page.getByRole('button',{name:'Find PDFs on course page'}).click();
    await page.getByRole('button',{name:'Import Course guide'}).click();
    await expect(page.getByText('Saved Course guide. Read text on 2 of 2 pages.')).toBeVisible();
    expect(selectedId).toBe(resource.id);
    expect(refreshedInventory).toBe(true);
    await sheet.close(); await page.close();
    console.log('PASS PDF study material extracts uploads with original page numbers and imports the selected course resource.');
  }
  for(const viewport of [{width:1365,height:1000},{width:390,height:844}])for(const failRefresh of [false,true]){
    const page=await browser.newPage({viewport}),fixture=state(),actions=[];
    fixture.blocked=true;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      if(path==='/api/operations/actions')actions.push(body.capabilityId);
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
      if(json.job?.capability_id==='detect')json.job.result.result.detection.detected='document-wbt';
      if(path==='/api/operations/context'){
        json.helper.browser_change_token='passive-title-old';json.session.browser_change_token='fresh-tabs-title-new';
        json.session.tabs.push({targetId:'course-alt',index:2,title:'Another course',url:'https://example.invalid/another',fingerprint:'another'});
      }
      if(failRefresh&&path==='/api/operations/actions'&&body.capabilityId==='list-tabs')fixture.jobs.get(json.jobId).status='failed';
      await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    const picker=page.getByRole('group',{name:'Course tab',exact:true});
    await picker.getByRole('button',{name:/Another course/}).click();
    const mode=page.getByRole('group',{name:'Course activity',exact:true});
    await mode.getByRole('button',{name:'Co-ordinate with Codex',exact:true}).click();
    await picker.getByRole('button',{name:/Xerox course overview/}).click();
    await expect(picker.getByRole('button',{name:/Xerox course overview/})).toHaveAttribute('aria-pressed','true');
    await expect(mode.getByRole('button',{name:'Co-ordinate with Codex',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.getByLabel(/What would you like to achieve/)).not.toBeEmpty();
    await page.getByLabel(/What would you like to achieve/).fill('Read and retain the course material.');
    await page.getByRole('button',{name:'Start',exact:true}).click();
    if(failRefresh){await expect(page.getByText('Could not refresh the browser tabs. Check the helper connection.',{exact:true})).toBeVisible();expect(actions).toEqual(['list-tabs']);}
    else{
      try{await expect.poll(()=>actions.includes('quiz-learn')).toBe(true);}
      catch(error){throw new Error(`Operations queued ${actions.join(', ')}. ${await page.locator('main').innerText()}`,{cause:error});}
      expect(actions.slice(0,2)).toEqual(['list-tabs','detect']);
    }
    await page.close();
  }
  console.log('PASS stale title inventory never locks tab/mode/tab selection; Start refreshes and inspects, failed refresh queues no course action, at desktop/mobile widths.');
  {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),fixture=state(),actions=[];
    fixture.blocked=true;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      if(path==='/api/operations/actions')actions.push(body.capabilityId);
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
      await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    await page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button',{name:/Xerox course overview/}).click();
    await page.getByLabel(/What would you like to achieve/).fill('Take the quiz and submit the assessment.');
    const start=page.getByRole('button',{name:'Start',exact:true});
    const approval=page.getByRole('dialog',{name:'Allow Vitriol to submit the assessment?'});
    await start.click();
    await expect(approval).toContainText('Xerox course overview');
    await approval.getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(approval).toHaveCount(0);
    expect(actions).toEqual([]);
    await start.click();
    await approval.getByRole('button',{name:'Allow assessment',exact:true}).click();
    await expect.poll(()=>actions.includes('quiz-learn')).toBe(true);
    expect(actions.slice(0,2)).toEqual(['list-tabs','detect']);
    await page.close();
  }
  console.log('PASS assessment approval remains in Operations, cancellation queues no job, and approval starts the selected quiz.');
  {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const helper=await createRemoteKeys();
    const jpeg=(await sharp({create:{width:720,height:480,channels:3,background:'#d4d4d8'}}).jpeg().toBuffer()).toString('base64');
    const geometry={width:720,height:480,dpr:1,scrollX:0,scrollY:0,url:'https://example.invalid/course'};
    const actions=[];
    let lifecycle=null,holdFrame=false,expired=false;
    let context,key,acknowledgedSeq=0,frameSeq=0,tabId='course',connections=0,closed=false,disconnected=false;
    await page.route('**/api/operations/remote*',async route=>{
      if(route.request().method()==='GET')return route.fulfill({status:503});
      if(expired)return route.fulfill({status:401,json:{error:'Unauthorized'}});
      if(disconnected)return route.fulfill({status:503,json:{error:'Fixture relay disconnected.'}});
      const {helperId,sessionId,clientId,action,publicKey,command}=route.request().postDataJSON();
      if(action==='open'){
        if(++connections>1){tabId='blank';acknowledgedSeq=0;}
        context={helperId,sessionId,clientId};
        key=await deriveRemoteKey(helper.privateKey,publicKey);
      }
      if(action==='control'||action==='release')throw new Error('Shared viewers never request an exclusive lease');
      if(action==='input'||action==='view-tab'){
        const input=await openRemote(key,context,'input',command,acknowledgedSeq);
        if(input.type==='select-tab')tabId=input.targetId;
        actions.push(input);
        acknowledgedSeq=command.seq;
      }
      const now=Date.now();
      const frame=await sealRemote(key,context,'frame',++frameSeq,{
        frameId:`frame-${frameSeq}`,tabId,capturedAt:now,jpeg,geometry,tabs:[{id:'course',title:'Course'},{id:'blank',title:''}],
      },now);
      await route.fulfill({json:{helperKey:helper.publicKey,serverNow:now,browserClosed:closed,lifecycle,shared:true,manual:!closed,reserved:false,acknowledgedSeq,frame:holdFrame?null:frame}});
    });
    await page.goto(url+'/course-browser-test');
    await expect(page.getByRole('button',{name:'Take control'})).toHaveCount(0);
    const keyboard=page.getByRole('button',{name:'Open VM keyboard'});
    await expect(keyboard).toBeVisible();
    const view=page.getByRole('img',{name:'Live view of the VM browser'});
    const box=await view.boundingBox();
    expect(box.width).toBeLessThanOrEqual(390);
    const x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2);
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-50}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await expect.poll(()=>actions[0]?.type).toBe('scroll');
    expect(actions[0].y).toBeGreaterThan(50);
    await expect(page.getByRole('button',{name:'Refresh',exact:true})).toBeEnabled();
    await view.tap();
    await expect.poll(()=>actions[1]?.type).toBe('tap');
    await keyboard.tap();
    await expect(page.getByRole('textbox',{name:'Type into the VM browser'})).toBeFocused();
    await page.keyboard.insertText('Mobile input');
    await expect.poll(()=>actions[2]?.text).toBe('Mobile input');
    await page.getByRole('button',{name:'Reconnect viewer'}).tap();
    await expect.poll(()=>actions.some(action=>action.type==='select-tab'&&action.targetId==='course')).toBe(true);
    await expect(page.getByRole('combobox',{name:'VM tab'})).toHaveValue('course');
    await page.getByRole('button',{name:'Close VM tab',exact:true}).tap();
    await page.getByRole('group',{name:'Confirm VM tab closure'}).getByRole('button',{name:'Cancel'}).tap();
    expect(actions.some(action=>action.type==='close-tab')).toBe(false);
    await page.getByRole('button',{name:'Close VM tab',exact:true}).tap();
    tabId='blank';
    await expect(page.getByRole('combobox',{name:'VM tab'})).toHaveValue('blank');
    await expect(page.getByRole('button',{name:'Confirm close'})).toBeDisabled();
    await page.getByRole('group',{name:'Confirm VM tab closure'}).getByRole('button',{name:'Cancel'}).tap();
    await page.getByRole('button',{name:'Close VM tab',exact:true}).tap();
    await page.getByRole('button',{name:'Confirm close'}).tap();
    await expect.poll(()=>actions.find(action=>action.type==='close-tab')?.targetId).toBe('blank');
    lifecycle={id:'closing-course',operation:'close-browser',status:'running',requestedAt:new Date().toISOString(),acknowledgedAt:null,finishedAt:null,confirmedClosed:false,connected:true,discoveredAt:null};
    await expect(page.getByRole('status')).toHaveText('Closing the VM browser…');
    await expect(view).toHaveCount(0);
    closed=true;lifecycle={...lifecycle,status:'completed',confirmedClosed:true,connected:false,finishedAt:new Date().toISOString()};
    await expect(page.getByRole('status')).toHaveText('Browser closed');
    await expect(view).toHaveCount(0);
    await expect(page.getByRole('combobox',{name:'VM tab'})).toHaveCount(0);
    await expect(page.getByLabel('VM address')).toHaveCount(0);
    const requestedAt=new Date().toISOString();
    holdFrame=true;lifecycle={id:'next-start',operation:'start-browser',status:'queued',requestedAt,acknowledgedAt:null,finishedAt:null,confirmedClosed:false,connected:false,discoveredAt:null};
    await expect(page.getByRole('status')).toHaveText('Starting the VM browser…');
    closed=false;lifecycle={...lifecycle,status:'completed',finishedAt:new Date().toISOString(),connected:true};
    await expect(page.getByRole('status')).toHaveText('Browser started. Connecting the live view…');
    holdFrame=false;
    await expect(page.getByText('Finding your course tabs…',{exact:true})).toBeVisible();
    lifecycle.discoveredAt=new Date().toISOString();
    await expect(view).toBeVisible();
    await expect(page.getByText('Finding your course tabs…',{exact:true})).toHaveCount(0);
    disconnected=true;
    await expect(page.getByRole('status')).toContainText('Connection lost. Reconnecting…');
    await expect(view).toHaveCount(0);
    await expect(page.getByLabel('VM address')).toHaveCount(0);
    disconnected=false;
    await expect(view).toBeVisible();
    expired=true;
    await expect(page.getByRole('link',{name:'Sign in to Vitriol'})).toBeVisible();
    await expect(view).toHaveCount(0);
    expired=false;
    await page.goto(url+'/embedded-browser-test');
    const address=page.getByRole('textbox',{name:'VM address'});
    await expect(address).toBeEditable();
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:800});
      await expect(view).toBeVisible();
      const frameBox=await view.boundingBox();
      expect(frameBox.height).toBeGreaterThan(60);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.getByRole('button',{name:'Close VM tab'})).toBeHidden();
      await page.getByLabel('Browser options').click();
      await expect(page.getByRole('button',{name:'Close VM tab'})).toBeVisible();
      await page.getByLabel('Browser options').click();
    }
    await address.fill('example.invalid/new-course');
    await page.getByRole('button',{name:'Go to address'}).click();
    await expect.poll(()=>actions.find(action=>action.type==='navigate')?.url).toBe('https://example.invalid/new-course');
    const liveFixture=state();
    liveFixture.helperVersion='1.0.66';
    let recordingTarget;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path.startsWith('/api/operations/remote'))return route.fallback();
      const body=req.postDataJSON()||{};
      const {__status,...json}=reply(path,req.method(),body,Date.now(),liveFixture);
      if(path==='/api/operations/context' && json.session && Array.from(liveFixture.jobs.values()).some(job=>job.capability_id==='list-tabs')){
        json.session.tabs.push({targetId:'live-signed-target',cdpTargetId:'course',index:2,title:'Active course',url:'https://example.invalid/new-page',fingerprint:'fresh-fingerprint'});
      }
      if(body.capabilityId==='quick-scrape')recordingTarget=body.capabilityInput.target;
      return route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    await expect(page.getByLabel('Course activity')).toBeVisible();
    await expect(page.getByText('Choose your course tab',{exact:true})).toHaveCount(0);
    geometry.url='about:blank';
    await expect(page.getByLabel('Course activity')).toBeHidden();
    tabId='course';
    geometry.url='https://example.invalid/new-page';
    await expect(page.getByLabel('Course activity')).toBeVisible();
    expect(liveFixture.refreshes).toBe(0);
    await page.getByRole('button',{name:'Scrape info with the user'}).click();
    await page.getByRole('button',{name:'Start recording',exact:true}).click();
    await expect.poll(()=>recordingTarget?.targetId).toBe('live-signed-target');
    await page.close();
  }
  console.log('PASS phone-width VM viewer sends encrypted touch scroll, tap and text input.');
  {
    const page=await browser.newPage(),fixture=state();
    fixture.holdCapability='quick-scrape';
    fixture.waitForRecording=true;
    fixture.noCourse=true;
    let restored=false;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      if(path==='/api/operations/activity'&&body.action==='refresh'&&restored)fixture.noCourse=false;
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
      if(path==='/api/operations/context'){
        json.helper.last_seen_at=new Date().toISOString();
        json.helper.browser_change_token=restored?'restored':'blank';
        json.session.browser_change_token=fixture.noCourse?'blank':'restored';
        json.session.revision=fixture.noCourse?1:2;
      }
      await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    await expect(page.getByText(/No course page is open yet/)).toBeVisible();
    restored=true;
    const course=page.getByRole('button',{name:/Xerox course overview/});
    await expect(course).toBeVisible({timeout:12000});
    await course.click();
    await page.getByRole('button',{name:'Scrape info with the user',exact:true}).click();
    await page.getByRole('button',{name:'Start recording',exact:true}).click();
    await expect(page.getByText('Starting recorder…',{exact:true})).toBeVisible();
    await expect.poll(()=>fixture.latest?.capability_id).toBe('quick-scrape');
    await expect(page.getByText('Wait for Recording before clicking through.',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:/Stop recorder|Finish recording/})).toHaveCount(0);
    fixture.waitForRecording=false;
    await expect(page.getByText('Recording',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Finish recording',exact:true})).toBeEnabled();
    await page.close();
  }
  console.log('PASS restored course tabs appear without reload and the delayed recorder exposes Finish only after readiness.');
  for(const result of ['completed','failed']){
    const page=await browser.newPage(),fixture=state();
    fixture.holdCapability='quick-scrape';fixture.connected=false;
    fixture.task=fixture.latest={id:'previous',status:'running',capability_id:'quick-scrape',outcome:{}};
    fixture.jobs.set('previous',fixture.task);fixture.waitForRecording=true;
    let held=false;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
      if(path==='/api/operations/tasks/finish'){held=true;fixture.task.stopping=true;expect(body.result).toBe(result);expect(body.keepBrowserOpen).toBe(true);}
      if(path==='/api/operations/actions' && body.capabilityId==='start-browser'){expect(held).toBe(false);fixture.connected=true;}
      await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    const newTask=page.getByRole('button',{name:'New task',exact:true});
    await newTask.click();await page.getByRole('alertdialog').getByRole('button',{name:'Cancel'}).click();
    expect(fixture.finishPosts).toBe(0);expect(fixture.task.status).toBe('running');
    await newTask.click();await page.getByRole('alertdialog').getByRole('button',{name:result==='completed'?'Successful':'Failed'}).click();
    await expect.poll(()=>fixture.finishPosts).toBe(1);
    await expect(page.getByText('Waiting for the helper to finish its current operation…')).toBeVisible();
    expect(fixture.starts||0).toBe(0);held=false;fixture.task.stopping=false;
    await expect.poll(()=>fixture.starts).toBe(1);
    await expect(page.getByRole('heading',{name:'Start a new task'})).toBeVisible();
    await page.close();
  }
  for(const launchButton of ['Start browser','New task']){
    const client=await browser.newContext(),fixture=state();
    fixture.helperVersion='1.0.64';fixture.connected=false;
    const closed={id:'previous-close',operation:'close-browser',status:'completed',requestedAt:new Date(Date.now()-60000).toISOString(),acknowledgedAt:null,finishedAt:new Date(Date.now()-50000).toISOString(),confirmedClosed:true,connected:false,discoveredAt:null};
    let release;const held=new Promise(resolve=>{release=resolve;});let starts=0;
    await client.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      if(path==='/api/operations/remote'){
        if(req.method()==='GET')return route.fulfill({status:503});
        return route.fulfill({json:{browserClosed:true,lifecycle:closed,shared:true,serverNow:Date.now()}});
      }
      if(path==='/api/operations/actions'&&body.capabilityId==='start-browser'){starts++;await held;}
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
      if(path==='/api/operations/context')json.helper.browser_lifecycle=closed;
      return route.fulfill({status:__status||200,json});
    });
    const operations=await client.newPage(),viewer=await client.newPage();
    try{
      await Promise.all([operations.goto(url),viewer.goto(url+'/course-browser-test')]);
      await expect(viewer.getByText('Browser closed',{exact:true})).toBeVisible();
      const panel = operations.getByRole('button',{name:'Course browser',exact:true});
      await expect(panel).toHaveAttribute('aria-expanded','false');
      await panel.click();
      await expect(operations.getByRole('status').filter({hasText:/^Browser closed$/})).toBeVisible();
      await operations.getByRole('button',{name:launchButton,exact:true}).click();
      await expect.poll(()=>starts).toBe(1);
      await expect(viewer.getByText('Starting the VM browser…',{exact:true})).toBeVisible();
      await expect(operations.getByRole('status').filter({hasText:/^Starting the VM browser…$/})).toBeVisible();
      await expect(operations.getByRole('button',{name:'Start browser',exact:true})).toHaveCount(0);
      await expect(viewer.getByRole('button',{name:'Refresh',exact:true})).toHaveCount(0);
    }finally{release();await client.close();}
  }
  console.log('PASS Operations and its separate viewer show the same start before the helper acknowledges it, with no duplicate start.');
  console.log('PASS New task retains the active task on Cancel, records either result, waits for settlement and launches a closed VM browser once.');
  if(!process.argv.includes('--focus-selection')){
  for(const action of ['idle','click','wheel','key','motion']){
    const page=await browser.newPage({viewport:{width:390,height:844}}),fixture=state();
    await page.clock.install();
    fixture.task={id:'followup-task',status:'completed',capability_id:'quiz-learn',outcome:{verified:true,status:'verified'}};
    fixture.jobs.set(fixture.task.id,fixture.task);
    fixture.followup={jobId:fixture.task.id,sessionId:'22222222-2222-4222-8222-222222222222',deadline:new Date(Date.now()+20000).toISOString(),state:'waiting',closeJobId:null};
    await page.route('**/api/**',async route=>{const req=route.request();const {__status,...json}=reply(new URL(req.url()).pathname,req.method(),req.postDataJSON()||{},Date.now(),fixture);await route.fulfill({status:__status||200,json});});
    await page.goto(url);await expect(page.getByTestId('task-followup')).toBeVisible();
    if(action==='click')await page.getByRole('heading',{name:'Work on a course',exact:true}).click();
    if(action==='wheel')await page.mouse.wheel(0,100);
    if(action==='key')await page.keyboard.press('Escape');
    if(action==='motion')await page.mouse.move(100,120);
    if(['click','wheel','key'].includes(action))await expect.poll(()=>fixture.followup.state).toBe('cancelled');
    await page.clock.fastForward(21000);
    if(['idle','motion'].includes(action)){await expect.poll(()=>fixture.followup.state).toBe('closing');expect(fixture.followupPosts).toBe(1);}
    else expect(fixture.followup.state).toBe('cancelled');
    await page.close();
  }
  console.log('PASS completion countdown: idle and mouse motion expire once; clicks, scrolling and typing cancel.');
  if(!process.argv.includes('--focus-running')&&!process.argv.includes('--focus-followup')){
  // Stage matrix uses isolated offline fixtures, including delayed requests and remounts.
  for(const viewport of [{width:1365,height:1000},{width:390,height:844}]) {
    // The selected action itself authorizes the same signed plan flow.
    // No second modal or browser confirmation is shown, on desktop or mobile.
    for(const rejectConfirmation of [false,true]) {
      const page=await browser.newPage({viewport});const fixture=state();let confirms=0,queues=0;const calls=[];
      page.on('dialog',dialog=>{void dialog.dismiss();throw Error('Unexpected confirmation dialog');});
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
        if(path==='/api/operations/actions'&&body.capabilityId==='class-batch') {
          calls.push('plan');return route.fulfill({json:{plan:{planId:'single-click-plan',label:'Complete class',targets:[],steps:[]}}});
        }
        if(path==='/api/plans/single-click-plan/confirm') {
          confirms++;calls.push('confirm');return route.fulfill({status:rejectConfirmation?409:200,json:{ok:!rejectConfirmation}});
        }
        if(path==='/api/jobs'&&body.planId==='single-click-plan') {
          queues++;calls.push('queue');expect(confirms).toBe(1);
          fixture.latest={id:'single-click-job',status:'running',capability_id:'class-batch'};fixture.task=fixture.latest;fixture.jobs.set(fixture.latest.id,fixture.latest);fixture.holdCapability='class-batch';
          return route.fulfill({json:{jobId:fixture.latest.id}});
        }
        const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
        if(path==='/api/operations/context')json.session.roster={certTitle:'Fixture class',activities:[{title:'Fixture repair',status:'Not evaluated'}]};
        await route.fulfill({status:__status||200,json});
      });
      await page.goto(url);
      await page.getByRole('tab',{name:'Advanced',exact:true}).click();
      await page.getByRole('button',{name:/^Xerox course overview https:\/\/example.invalid\/course/}).click();
      await page.getByRole('checkbox',{name:'Fixture repair Not evaluated',exact:true}).check();
      await expect(page.getByRole('button',{name:'Complete class activities',exact:true})).toBeEnabled();
      await page.getByRole('button',{name:'Complete class activities',exact:true}).click();
      if(rejectConfirmation) {
        await expect(page.getByRole('alert')).toContainText('could not be confirmed');expect(queues).toBe(0);
        expect(calls).toEqual(['plan','confirm']);
      } else {
        await expect(page.getByText('Course activities: Working',{exact:true})).toBeVisible();
        expect(calls).toEqual(['plan','confirm','queue']);expect(queues).toBe(1);
        await page.screenshot({path:join(artifacts,`${viewport.width}-single-click-action.png`),fullPage:true});
      }
      await expect(page.getByRole('button',{name:'Confirm and queue',exact:true})).toHaveCount(0);
      await page.close();
    }
    for(const completion of ['verified','operator','verified-direct']) {
      const page=await browser.newPage({viewport});const fixture=state();
      fixture.task={id:'finished-course',capability_id:'quiz-learn',status:'completed',outcome:completion.startsWith('verified')
        ? {verified:true,status:'1/1 completed'}
        : {operatorResolution:{result:'completed',requestedAt:new Date().toISOString(),resolvedAt:new Date().toISOString()}}};
      fixture.jobs.set(fixture.task.id,fixture.task);
      let holdNext=false,heldContext=false,release;const held=new Promise(done=>{release=done;});let learnerInput;
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
        if(path==='/api/operations/actions'&&body.capabilityId==='quiz-learn')learnerInput=body.capabilityInput;
        const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
        if(path==='/api/operations/context'&&holdNext){holdNext=false;heldContext=true;await held;}
        await route.fulfill({status:__status||200,json});
      });
      await page.goto(url);
      await expect(page.getByRole('heading',{name:'Task complete',exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'Pause session',exact:true})).toBeHidden();
      await expect(page.getByRole('button',{name:'New task',exact:true})).toBeEnabled();
      expect(fixture.connected).toBe(true);
      await page.screenshot({path:join(artifacts,`${viewport.width}-${completion}-task-complete.png`),fullPage:true});
      holdNext=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await expect.poll(()=>heldContext).toBe(true);
      if(completion!=='verified-direct') {
        await page.getByRole('button',{name:'New task',exact:true}).click();
        await expect(page.getByRole('heading',{name:'Task complete',exact:true})).toBeHidden();
        await expect(page.getByRole('button',{name:'Pause session',exact:true})).toBeVisible();
      }
      await page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button').click();
      const goal='Take the Firmware assessment; do not retake Device Features.';
      await page.getByLabel(/What would you like to achieve/).fill(goal);
      release();
      await expect(page.getByLabel(/What would you like to achieve/)).toHaveValue(goal);
      await page.getByRole('button',{name:'Start',exact:true}).click();
      await page.getByRole('button',{name:'Allow assessment',exact:true}).click();
      await expect.poll(()=>learnerInput?.objective,{timeout:20_000}).toBe(goal);
      expect(learnerInput.mode).toBe('quiz');
      await expect(page.getByRole('button',{name:'Start',exact:true})).toBeVisible();
      await expect(page.getByRole('heading',{name:'Vitriol has a question',exact:true})).toBeHidden();
      await page.close();
    }
    const page=await browser.newPage({viewport});const fixture=state();
    await page.clock.install();fixture.holdCapability='list-tabs';
    fixture.latest={id:'refreshing-tabs',status:'running',capability_id:'list-tabs'};fixture.jobs.set(fixture.latest.id,fixture.latest);
    await page.route('**/api/**',async route=>{const req=route.request();const {__status,...json}=reply(new URL(req.url()).pathname,req.method(),req.postDataJSON()||{},Date.now(),fixture);await route.fulfill({status:__status||200,json});});
    await page.goto(url);
    const footer=page.getByTestId('operations-loading-footer');
    await expect(footer).toBeVisible();
    expect(await footer.evaluate(el=>getComputedStyle(el).position)).toBe('fixed');
    const course=page.getByRole('heading',{name:'Work on a course',exact:true});const before=await course.boundingBox();
    await page.screenshot({path:join(artifacts,`${viewport.width}-loading-footer.png`),fullPage:true});
    fixture.latest.status='completed';await page.clock.fastForward(16_000);
    await expect(footer).toBeHidden();
    const after=await course.boundingBox();expect(after.y).toBe(before.y);
    await page.close();
  }
  console.log('PASS completed tasks retain the browser, hide Pause and offer New task; loading footer does not shift the course panel.');
  for(const viewport of [{width:1365,height:1000},{width:390,height:844}]) {
    for(const scenario of ['loading','unpaired','offline','offline-new','absent','disconnected','stale','no-course','blank-goal','old-finished','old-finished-start','start-error','start-pending']) {
      const page=await browser.newPage({viewport,...(scenario==='offline-new'?{userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'}:{})}); const fixture=state();
      if(scenario==='offline-new'){fixture.online=false;fixture.helperVersion='1.0.24';await page.clock.install();await page.addInitScript(()=>document.addEventListener('click',event=>{if(event.target.closest('a')?.getAttribute('href')?.startsWith('vitriol-helper:'))event.preventDefault();},true));}
      if(scenario==='old-finished-start'){await page.clock.install();fixture.holdCapability='start-browser';}
      Object.assign(fixture,scenario==='unpaired'?{unpaired:true}:scenario==='offline'?{online:false}:scenario==='absent'?{noSession:true}:scenario==='disconnected'||scenario.startsWith('start-')?{connected:false}:scenario==='stale'?{stale:true,paused:true}:scenario==='no-course'?{noCourse:true}:{});
      if(scenario.startsWith('old-finished')){fixture.task={id:'old-task',status:'completed',capability_id:'quiz-learn',outcome:{operatorResolution:{result:'completed',requestedAt:new Date().toISOString(),resolvedAt:new Date().toISOString()}}};fixture.jobs.set('old-task',fixture.task);if(scenario==='old-finished-start')fixture.connected=false;}
      let release;const held=new Promise(done=>{release=done;});let actions=0;
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
        if(scenario==='loading'&&path==='/api/operations/context')await held;
        if(path==='/api/operations/actions'){actions++;if(scenario==='start-pending')await held;}
        if(scenario==='start-error')fixture.actionError=true;
        const result=reply(path,req.method(),body,Date.now(),fixture),{__status,...json}=result;
        await route.fulfill({status:__status||200,json});
      });
      await page.goto(url);
      if(['loading','unpaired','offline','offline-new','absent','disconnected'].includes(scenario)) {
        await expect(page.getByRole('heading',{name:'Work on a course',exact:true})).toBeHidden();
        await expect(page.getByText('Course material checklist',{exact:true})).toBeHidden();
      }
      if(scenario==='loading') {await expect(page.getByRole('heading',{name:'Checking connection…',exact:true})).toBeVisible();release();}
      if(scenario==='unpaired'){await expect(page.getByRole('heading',{name:'Welcome. Let’s get your course ready.',exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'Download Windows helper',exact:true})).toBeVisible();}
      if(scenario==='offline'){await expect(page.getByRole('heading',{name:'Welcome back. Let’s get connected.',exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'Update Vitriol Helper',exact:true})).toBeVisible();}
      if(scenario==='offline-new') {
        const open=page.getByRole('link',{name:'Open Vitriol Helper',exact:true});await expect(open).toHaveAttribute('href','vitriol-helper://open');
        await open.click();await expect(page.getByRole('link',{name:'Waiting for helper…',exact:true}).first()).toHaveAttribute('aria-disabled','true');
        await page.clock.fastForward(13_000);await expect(page.getByText(/No connection yet/)).toBeVisible();await expect(page.getByRole('link',{name:'Download or reinstall',exact:true})).toBeVisible();
        await page.screenshot({path:join(artifacts,`${viewport.width}-welcome-recovery.png`),fullPage:true});
        fixture.online=true;await page.clock.fastForward(16_000);await expect(page.getByRole('heading',{name:'Work on a course',exact:true})).toBeVisible();
      }
      if(scenario==='absent'||scenario==='disconnected')await expect(page.getByRole('button',{name:'Start browser',exact:true})).toBeEnabled();
      if(scenario==='stale'){await expect(page.getByRole('heading',{name:'Browser check needed',exact:true})).toBeHidden();expect(fixture.refreshes).toBe(0);}
      if(scenario==='no-course'){await expect(page.getByText('No course page is open yet.',{exact:false})).toBeVisible();await expect(page.getByLabel(/What would you like to achieve/)).toBeHidden();}
      if(scenario==='blank-goal'){await page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button').click();await page.getByLabel(/What would you like to achieve/).fill('');await expect(page.getByRole('button',{name:'Start',exact:true})).toBeDisabled();}
      if(scenario==='old-finished'){await expect(page.getByRole('heading',{name:'Work on a course',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Current task',exact:true})).toBeHidden();await expect(page.getByText(/Marked completed by you/)).toBeHidden();await expect(page.getByText('Task recorded',{exact:true})).toBeHidden();}
      if(scenario==='old-finished-start'){await page.getByRole('button',{name:'Start browser',exact:true}).click();await expect.poll(()=>fixture.starts).toBe(1);await page.clock.fastForward(31_000);await expect(page.getByText(/Marked completed by you/)).toBeHidden();await expect(page.getByRole('heading',{name:'Current task',exact:true})).toBeHidden();}
      if(scenario.startsWith('start-')) {
        await page.getByRole('button',{name:'Start browser',exact:true}).click();
        if(scenario==='start-pending') {
          await expect(page.getByText('Starting browser…',{exact:true})).toBeVisible();
          await page.getByRole('button',{name:'Start browser',exact:true}).dispatchEvent('click');
          expect(actions).toBe(1);release();
          await expect.poll(()=>fixture.starts).toBe(1);expect(fixture.startConfirm).toBe(true);
          await expect(page.getByRole('dialog')).toHaveCount(0);
          await page.reload();await expect(page.getByRole('heading',{name:'Work on a course',exact:true})).toBeHidden();expect(fixture.starts).toBe(1);
        }else await expect(page.getByRole('alert')).toContainText('Start unavailable.');
      }
      if(['offline','absent','no-course','stale','start-pending'].includes(scenario))await page.screenshot({path:join(artifacts,`${viewport.width}-${scenario}.png`),fullPage:true});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.close();
    }
    console.log(`PASS ${viewport.width}px progressive stage matrix, delayed start duplicate guard, error and remount.`);
  }
  for (const existingTask of [false, true]) {
    const page = await browser.newPage();
    const fixture = state();
    fixture.noCourse = !existingTask;
    if (existingTask) {
      fixture.holdCapability = 'quiz-learn';
      fixture.task = { id: 'running-course', status: 'running', capability_id: 'quiz-learn' };
      fixture.latest = fixture.task;
      fixture.jobs.set(fixture.task.id, fixture.task);
    }
    let cancellations = 0;
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const body = req.postDataJSON() || {};
      if (path === '/api/jobs/running-course' && req.method() === 'DELETE') {
        cancellations++;
        return route.fulfill({ json: { ok: true } });
      }
      const { __status, ...json } = reply(path, req.method(), body, Date.now(), fixture);
      await route.fulfill({ status: __status || 200, json });
    });
    await page.goto(url);
    if (existingTask) {await page.getByText('Task details',{exact:true}).click();await page.getByRole('button',{name:'Task options',exact:true}).click();await expect(page.getByText('Course activity: Working', { exact: true })).toBeVisible();await page.getByRole('button',{name:'Close Task options',exact:true}).click();}
    else await expect(page.getByText('No course page is open yet. Enter its URL in the Course browser address bar.')).toBeVisible();
    await page.getByRole('button', { name: 'New task', exact: true }).click();
    if(existingTask)await page.getByRole('alertdialog').getByRole('button',{name:'Successful'}).click();
    await expect(page.getByRole('heading', { name: 'Start a new task', exact: true })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Current task', exact: true })).toBeHidden();
    await expect(page.getByRole('textbox',{name:'Website URL',exact:true})).toHaveCount(0);
    expect(cancellations).toBe(0);
    expect(fixture.finishPosts).toBe(existingTask?1:0);
    await page.close();
  }
  console.log('PASS new task from a blank browser and a running task, with separate draft and stop states.');
  for (const status of ['completed', 'failed']) {
    const page = await browser.newPage();
    const fixture = state();
    fixture.holdCapability = 'close-browser';
    const job = { id: 'closing-browser', status: 'queued', capability_id: 'close-browser' };
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const body = req.postDataJSON() || {};
      if (path === '/api/operations/actions' && body.action === 'end-session') {
        fixture.jobs.set(job.id, job);
        fixture.latest = job;
        return route.fulfill({ json: { status: 'ending', closeJobId: job.id } });
      }
      const { __status, ...json } = reply(path, req.method(), body, Date.now(), fixture);
      await route.fulfill({ status: __status || 200, json });
    });
    await page.goto(url);
    await page.getByRole('button', { name: 'End browser session', exact: true }).click();
    const closing = page.getByText('Closing the course browser…', { exact: true });
    await expect(closing).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    fixture.connected = status === 'failed';
    job.status = status;
    await expect(closing).toBeHidden();
    if (status === 'completed') {
      await expect(page.getByRole('button', { name: 'Start browser', exact: true })).toBeEnabled();
      await expect(page.getByRole('alert')).toHaveCount(0);
    } else {
      await expect(page.getByRole('alert')).toContainText('could not confirm that the browser closed');
      await expect(page.getByRole('button', { name: 'End browser session', exact: true })).toBeEnabled();
    }
    await page.close();
  }
  console.log('PASS browser close progress clears after success and reports failure.');
  {
    const page=await browser.newPage(),fixture=state();
    const oldQuestion='Should I retake Device Features?';
    fixture.questionOutput='LEARNER_QUESTION '+JSON.stringify({question:oldQuestion,options:['Retake Device Features'],url:'https://example.invalid/course'})
      +'\nLearner input timed out\nAUTOMATION_RESULT '+JSON.stringify({failures:[{reason:'learner-interrupted'}]});
    const failed={id:'interrupted-quiz',capability_id:'quiz-learn',status:'failed',outcome:{verified:false,status:'failed'},
      input:{mode:'quiz',intent:'quiz',target:{targetId:'course',browserSessionId:'22222222-2222-4222-8222-222222222222',fingerprint:'course-fingerprint'}}};
    fixture.latest=failed;fixture.jobs.set(failed.id,failed);
    fixture.memory={id:'previous-course-memory',objective:'Continue the Firmware assessment from the current page.',history:[
      {role:'assistant',text:JSON.stringify({action:{action:'ask-user',question:oldQuestion,options:['Retake Device Features']}}),url:'https://example.invalid/course'},
      {role:'user',text:'Previous question: '+oldQuestion+'\nUser answer: No, continue Firmware.',guidance:true},
    ]};
    let learnerInput;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      if(path==='/api/operations/actions'&&body.capabilityId==='quiz-learn')learnerInput=body.capabilityInput;
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);
      await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    await expect(page.getByText('Run interrupted',{exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Vitriol has a question',exact:true})).toBeHidden();
    await expect(page.getByRole('button',{name:'Retake Device Features',exact:true})).toBeHidden();
    const goal='Take the Firmware assessment; do not retake Device Features.';
    await page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button').click();
    await page.getByLabel(/What would you like to achieve/).fill(goal);
    fixture.questionOutput='';
    await page.getByRole('button',{name:'Resume from current page',exact:true}).click();
    await page.getByRole('button',{name:'Allow assessment',exact:true}).click();
    await expect.poll(()=>learnerInput?.objective,{timeout:20_000}).toBe(goal);
    expect(learnerInput.mode).toBe('quiz');expect(learnerInput.guidance).toBeUndefined();
    await expect(page.getByRole('button',{name:'Start',exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Vitriol has a question',exact:true})).toBeHidden();
    await page.screenshot({path:join(artifacts,'interrupted-current-page-resume.png'),fullPage:true});
    await page.close();
  }
  console.log('PASS interrupted runs do not restore an answered question and resume with fresh inspection.');
  for (const [label, intent, goal] of [
    ['Work independently', 'read-and-assess', 'Read the lessons, then take the quiz'],
    ['Co-ordinate with Codex', 'coordinate', /progress and lesson checklist.*connected Codex chat/],
  ]) {
    const page = await browser.newPage();
    const fixture = state();
    fixture.helperVersion = '1.0.32';
    const independent = intent === 'read-and-assess';
    fixture.courseUrl = 'https://example.invalid/course?launch=' + 'x'.repeat(1100);
    if (independent) fixture.questionOutput = 'LEARNER_QUESTION ' + JSON.stringify({question:'Which lesson should I open?',options:['Paper types','Paper storage'],url:fixture.courseUrl});
    const queuedLearnerInputs = [];
    let learnerInput;
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const body = req.postDataJSON() || {};
      if (path === '/api/operations/actions' && body.capabilityId === 'quiz-learn') {
        learnerInput = body.capabilityInput;
        queuedLearnerInputs.push(learnerInput);
      }
      const { __status, ...json } = reply(path, req.method(), body, Date.now(), fixture);
      if (json.job?.capability_id === 'quiz-learn') {
        json.job.result = { ok: true, result: { quizResult: { status: 'passed', scorePercent: 91, passingScorePercent: 80 } } };
      }
      await route.fulfill({ status: __status || 200, json });
    });
    await page.goto(url);
    await page.getByRole('group', { name: 'Course tab', exact: true }).getByRole('button').click();
    const activity = page.getByRole('group', { name: 'Course activity', exact: true });
    await expect(activity.getByRole('button',{name:'Work independently',exact:true})).toHaveAttribute('aria-pressed','true');
    await activity.getByRole('button',{name:label,exact:true}).click();
    const objective = page.getByRole('textbox', { name: /What would you like to achieve/ });
    if (typeof goal === 'string') await objective.fill(goal);
    await expect(objective).toHaveValue(goal);
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByRole('button',{name:'Allow assessment',exact:true}).click();
    await expect.poll(() => learnerInput).toMatchObject({ mode: 'quiz', intent });
    if (independent) {
      await expect(page.getByRole('heading',{name:'Vitriol has a question',exact:true})).toBeVisible();
      const captureCount = [...fixture.jobs.values()].filter(job => job.capability_id === 'learn-capture').length;
      fixture.questionOutput = '';
      await page.getByRole('button',{name:'Paper types',exact:true}).click();
      await page.getByRole('button',{name:'Allow assessment',exact:true}).click();
      await expect.poll(() => queuedLearnerInputs.length).toBe(2);
      expect(learnerInput).toMatchObject({mode:'quiz',intent,guidance:'Previous question: Which lesson should I open?\nUser answer: Paper types'});
      expect([...fixture.jobs.values()].filter(job => job.capability_id === 'learn-capture')).toHaveLength(captureCount);
    }
    await expect(page.getByRole('heading',{name:'Task complete',exact:true})).toBeVisible();
    await expect(page.getByText('Quiz passed · 91%', { exact: true })).toBeHidden();
    await expect(page.getByText(/Pass mark 80%.*course progress in the learning portal/)).toBeHidden();
    await page.close();
  }
  console.log('PASS combined and coordinated modes pass explicit assessment intent to the learner.');
  for(const transition of ['navigate', 'stop', 'new-task']) {
    const page=await browser.newPage();const fixture=state();fixture.paused=true;
    let release;const held=new Promise(done=>{release=done;});let queued=0,deletes=0;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      if(path==='/api/operations/actions'&&body.capabilityId==='list-tabs'){queued++;await held;}
      if(path.startsWith('/api/jobs/')&&req.method()==='DELETE')deletes++;
      const result=reply(path,req.method(),body,Date.now(),fixture),{__status,...json}=result;
      await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);await page.getByRole('button',{name:'Resume session',exact:true}).click();
    await page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button').click();
    await page.getByLabel(/What would you like to achieve/).fill('Read this course');
    await page.getByRole('button',{name:'Start',exact:true}).click();
    await expect.poll(()=>queued).toBe(1);
    if (transition === 'new-task') {
      await page.getByRole('button', { name: 'New task', exact: true }).click();
      await page.getByRole('alertdialog').getByRole('button',{name:'Failed'}).click();
    } else {
      if (transition === 'stop') await page.getByRole('button', { name: 'Stop', exact: true }).click();
      await page.getByRole('button', { name: 'Navigate fixture away', exact: true }).click();
    }
    release();
    await expect.poll(()=>fixture.jobs.size).toBeGreaterThan(0);
    if(transition !== 'navigate')await expect.poll(()=>deletes).toBe(1);
    else {await page.waitForTimeout(100);expect(deletes).toBe(0);}
    if (transition === 'new-task') await expect(page.getByRole('heading', { name:'Start a new task', exact:true })).toBeVisible();
    await page.close();
  }
  console.log('PASS navigation preserves acknowledged jobs; Stop and New task cancel a late queued job.');
  for(const viewport of [{width:1365,height:1000},{width:390,height:844}]){
    const page=await browser.newPage({viewport});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const fixture=state();
    await page.clock.install({time:new Date()});
    await page.route('**/api/**',async route=>{
      const req=route.request();let now;
      try{now=await page.evaluate(()=>Date.now());}
      catch(error){
        if(page.isClosed()||/Execution context was destroyed/.test(error.message)){await route.abort('aborted');return;}
        throw error;
      }
      const result=reply(new URL(req.url()).pathname+new URL(req.url()).search,req.method(),req.postDataJSON()||{},now,fixture);
      const {__status,...json}=result;await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    const services=page.getByRole('navigation',{name:'Service status',exact:true});
    await expect(services.getByRole('link',{name:'Helper: Connected',exact:true})).toBeVisible();
    await expect(services.getByRole('link',{name:'Assistant: Configured',exact:true})).toBeVisible();
    const normal=page.getByRole('tab',{name:'Normal',exact:true});
    const advanced=page.getByRole('tab',{name:'Advanced',exact:true});
    await expect(normal).toHaveAttribute('aria-selected','true');
    const select=page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button');
    await expect(select).toBeEnabled();
    await expect(page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button')).toHaveCount(1);
    await select.click();
    const goal=page.getByLabel(/What would you like to achieve/);
    const mode=page.getByRole('group',{name:'Course activity',exact:true});
    await expect(mode.getByRole('button',{name:'Work independently',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(goal).toHaveValue(/Read the course material/);
    await goal.fill('x'.repeat(1005));
    await expect(goal).toHaveValue('x'.repeat(1000));
    await goal.fill('');
    // User edits are preserved; this fixture now checks default mode goals on a fresh mount.
    await page.reload();
    await select.click();
    await expect(mode.getByRole('button')).toHaveText(['Work independently','Co-ordinate with Codex','Scrape info with the user']);
    await goal.fill('Complete the course');
    await expect(page.getByRole('button',{name:'Start',exact:true})).toBeDisabled();
    await page.getByRole('button',{name:'Read and take the quiz',exact:true}).click();
    await expect(page.getByRole('button',{name:'Start',exact:true})).toBeEnabled();
    await page.reload();
    await select.click();
    await mode.getByRole('button',{name:'Co-ordinate with Codex',exact:true}).click();
    await expect(goal).toHaveValue(/lesson checklist.*Xerox course overview/);
    await mode.getByRole('button',{name:'Work independently',exact:true}).click();
    await expect(goal).toHaveValue(/Read the course material/);
    await goal.fill(Array(12).fill('A separate direction.').join('\n'));
    const size=await goal.evaluate(el=>({height:el.clientHeight,line:parseFloat(getComputedStyle(el).lineHeight),padding:parseFloat(getComputedStyle(el).paddingTop)+parseFloat(getComputedStyle(el).paddingBottom),overflow:getComputedStyle(el).overflowY}));
    expect(size.height).toBeLessThanOrEqual(size.line*8+size.padding+2);expect(size.overflow).toBe('auto');
    await goal.fill('Direction '.repeat(90));await expect(page.getByText(/Keep one clear goal/)).toBeVisible();
    await goal.fill('Read this course overview and ask me before continuing.');
    await page.getByText('Task details',{exact:true}).click();
    await page.getByText('Course material checklist',{exact:true}).click();
    await expect(page.getByText('3 topics found · 1 with collected material · 1 unchecked',{exact:true})).toBeVisible();
    await expect(page.getByText('Visited · not collected',{exact:true})).toBeVisible();
    await page.screenshot({path:join(artifacts,viewport.width>500?'desktop-coverage.png':'mobile-coverage.png'),fullPage:true});
    await page.getByRole('button',{name:'Close Course material checklist',exact:true}).click();
    fixture.updatePhase='installing';fixture.online=false;
    await page.clock.fastForward(16_000);
    await expect(page.getByText('Installing · waiting for the helper to reconnect · v1.0.21',{exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Work on a course',exact:true})).toBeHidden();
    const probesDuringUpdate=fixture.refreshes;
    await page.clock.fastForward(46_000);
    expect(fixture.refreshes).toBe(probesDuringUpdate);
    await advanced.click();
    await expect(page.getByRole('button',{name:'End browser session',exact:true})).toBeHidden();
    await page.screenshot({path:join(artifacts,viewport.width>500?'desktop-update.png':'mobile-update.png'),fullPage:true});
    await normal.click();
    await expect(goal).toBeHidden();
    fixture.updatePhase=null;fixture.online=true;
    await page.clock.fastForward(16_000);
    await expect(page.getByRole('button',{name:'Start',exact:true})).toBeEnabled();
    const jobsBeforeSwitch=[...fixture.jobs.values()].filter(job=>job.capability_id!=='list-tabs').length;
    await advanced.click();
    await expect(advanced).toHaveAttribute('aria-selected','true');
    await expect(goal).toBeHidden();
    await expect(page.getByRole('button',{name:'End browser session',exact:true})).toBeVisible();
    await expect(services).toBeVisible();
    await page.screenshot({path:join(artifacts,viewport.width>500?'desktop-advanced.png':'mobile-advanced.png'),fullPage:true});
    await advanced.press('Home');
    await expect(normal).toHaveAttribute('aria-selected','true');
    await expect(normal).toBeFocused();
    await expect(goal).toHaveValue('Read this course overview and ask me before continuing.');
    expect([...fixture.jobs.values()].filter(job=>job.capability_id!=='list-tabs').length).toBe(jobsBeforeSwitch);
    await goal.focus();
    await expect(page.getByRole('button',{name:'Start',exact:true})).toBeEnabled();
    const before=fixture.refreshes;
    await page.clock.fastForward(46_000);
    expect(fixture.refreshes).toBe(before);
    await expect(goal).toHaveValue('Read this course overview and ask me before continuing.');
    await mode.getByRole('button',{name:'Co-ordinate with Codex',exact:true}).click();
    await expect(goal).toHaveValue('Read this course overview and ask me before continuing.');
    await mode.getByRole('button',{name:'Work independently',exact:true}).click();
    await expect(mode.getByRole('button',{name:'Work independently',exact:true})).toBeFocused();
    await expect(select).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('button',{name:'Start',exact:true})).toBeEnabled();
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:join(artifacts,viewport.width>500?'desktop.png':'mobile.png'),fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.getByRole('button',{name:'Start',exact:true}).click();
    await expect(page.getByText('This page is a quiz.',{exact:false})).toBeVisible();
    await page.getByText('Course and goal',{exact:true}).click();
    await mode.getByRole('button',{name:'Co-ordinate with Codex',exact:true}).click();
    await expect(page.getByText('This page is a quiz.',{exact:false})).toHaveCount(0);
    await mode.getByRole('button',{name:'Work independently',exact:true}).click();
    await expect(page.getByText('This page is a quiz.',{exact:false})).toHaveCount(0);
    expect(fixture.retries).toBe(2);
    await page.clock.fastForward(28*60_000+5_000);
    await expect(page.getByRole('button',{name:'Keep working',exact:true})).toBeVisible();
    await page.clock.fastForward(2*60_000);
    await expect(page.getByRole('heading',{name:'Your session is paused',exact:true})).toBeVisible();
    await expect.poll(()=>fixture.pausePosts).toBe(0);
    await advanced.click();
    await expect(page.getByRole('button',{name:'End browser session',exact:true})).toBeEnabled();
    const probesWhenPaused=fixture.refreshes;
    await page.clock.fastForward(60_000);
    expect(fixture.refreshes).toBe(probesWhenPaused);
    await page.getByRole('button',{name:'Resume session',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Your session is paused',exact:true})).toBeHidden();
    await normal.click();
    await expect(goal).toHaveValue('Read this course overview and ask me before continuing.');
    fixture.statusStale=true;
    await page.clock.fastForward(21_000);
    await expect(services.getByRole('link',{name:'Browser: Check overdue',exact:true})).toHaveCount(0);
    fixture.statusFailed=true;
    await page.clock.fastForward(21_000);
    await expect(services.getByRole('link',{name:'Website: Unavailable',exact:true})).toBeVisible();
    await expect(services.getByRole('link',{name:'Helper: Unknown',exact:true})).toBeVisible();
    fixture.statusFailed=false;fixture.statusStale=false;
    await page.clock.fastForward(41_000);
    await expect(services.getByRole('link',{name:'Browser: Connected',exact:true})).toHaveCount(0);
    // A real awaiting question survives a later maintenance job and pause/offline state.
    const task={id:'question-task',status:'completed',capability_id:'quiz-learn',input:{target:{targetId:'course',browserSessionId:'22222222-2222-4222-8222-222222222222'}}};
    fixture.jobs.set(task.id,task);fixture.latest=task;fixture.task=task;
    fixture.questionOutput='LEARNER_QUESTION '+JSON.stringify({question:'Which module should I read next?',options:['Paper storage','Paper types'],url:'https://example.invalid/course'});
    await page.clock.fastForward(16_000);
    await expect(page.getByRole('heading',{name:'Vitriol has a question',exact:true})).toBeVisible();
    const refreshesWithQuestion=fixture.refreshes;
    fixture.latest={id:'background-observation',status:'completed',capability_id:'list-tabs'};
    await page.clock.fastForward(46_000);
    expect(fixture.refreshes).toBeGreaterThanOrEqual(refreshesWithQuestion);
    await expect(page.getByText('Which module should I read next?',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Course and goal',exact:true}).click();
    await expect(goal).toHaveValue('Read this course overview and ask me before continuing.');
    await page.getByRole('button',{name:'Close Course and goal',exact:true}).click();
    await page.getByRole('button',{name:'Pause session',exact:true}).click();
    fixture.online=false;
    await page.clock.fastForward(61_000);
    await expect(page.getByRole('heading',{name:'Your session is paused',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Paper storage',exact:true})).toBeHidden();
    const pausedRefreshes=fixture.refreshes;
    await expect(page.getByRole('button',{name:'Mark complete',exact:true})).toBeEnabled();
    await expect(page.getByRole('button',{name:'Mark failed',exact:true})).toBeEnabled();
    await page.getByRole('button',{name:'Mark complete',exact:true}).click();
    await expect(page.getByText(/Marked completed by you/)).toBeVisible();
    await expect(goal).toBeHidden();
    await expect(page.getByText('Which module should I read next?',{exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'End browser session',exact:true})).toBeHidden();
    expect(fixture.finishPosts).toBe(1);
    await page.clock.fastForward(60_000);
    expect(fixture.refreshes).toBe(pausedRefreshes);
    fixture.online=true;fixture.paused=false;fixture.holdCapability='quick-scrape';fixture.waitForRecording=true;
    await page.clock.fastForward(61_000);
    const activityPicker=page.getByRole('group',{name:'Course activity',exact:true});
    await activityPicker.getByRole('button',{name:'Scrape info with the user',exact:true}).click();
    await page.getByRole('button',{name:'Start recording',exact:true}).click();
    await expect(page.getByText('Starting recorder…',{exact:true})).toBeVisible();
    await expect(page.getByText('Wait for Recording before clicking through.',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Stop recorder',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Finish recording',exact:true})).toBeHidden();
    fixture.waitForRecording=false;
    await page.clock.fastForward(2500);
    await expect(page.getByText('Recording',{exact:true})).toBeVisible();
    await expect(page.getByText('You can click through the course now.',{exact:true})).toBeVisible();
    const finishRecording=page.getByRole('button',{name:'Finish recording',exact:true});
    await expect(finishRecording).toHaveClass(/\bbg-red-700\b/);
    const coursePanel=page.getByRole('region',{name:'Task in progress',exact:true});
    expect(await coursePanel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:join(artifacts,`${viewport.width}-recording.png`),fullPage:true});
    fixture.waitForSaving=true;
    await finishRecording.click();
    await expect(page.getByRole('button',{name:'Saving recording…'})).toBeDisabled();
    await expect(finishRecording).toBeHidden();
    fixture.waitForSaving=false;
    await page.clock.fastForward(2500);
    await expect(page.getByText('Recording saved',{exact:true})).toBeVisible();
    await page.getByText('Recording folder',{exact:true}).click();
    await expect(page.getByText('C:/Fixtures/recording',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Close Recording folder',exact:true}).click();
    await activityPicker.getByRole('button',{name:'Work independently',exact:true}).click();
    // Finishing during a guided wait stops the local orchestrator before another step can queue.
    fixture.online=true;fixture.paused=false;fixture.holdCapability='detect';
    await page.clock.fastForward(61_000);
    await goal.fill('Read the selected course page.');
    await expect(page.getByRole('button',{name:'Start',exact:true})).toBeEnabled();
    await page.getByRole('button',{name:'Start',exact:true}).click();
    await expect.poll(()=>fixture.latest?.capability_id).toBe('detect');
    if (!(await page.getByText('Task options',{exact:true}).isVisible())) await page.getByText('Task details',{exact:true}).click();
    await page.getByText('Task options',{exact:true}).click();
    await expect(page.getByText('Inspect course page: Working',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Mark failed',exact:true})).toBeEnabled();
    await page.getByRole('button',{name:'Mark failed',exact:true}).click();
    await expect(page.getByText(/Marked failed by you/)).toBeVisible();
    const jobsAtFinish=fixture.serial;
    await page.clock.fastForward(8000);
    expect(fixture.serial).toBe(jobsAtFinish);
    expect(fixture.finishPosts).toBe(2);
    await page.getByRole('button',{name:'Close Task options',exact:true}).click();
    await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
    await page.goto(url+'/setup-test');
    await expect(page.getByRole('button',{name:'Generate code',exact:true})).toBeEnabled();
    await page.getByRole('button',{name:'Generate code',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('Pairing is temporarily unavailable.');
    await page.getByRole('button',{name:'Generate code',exact:true}).click();
    await expect(page.getByRole('link',{name:'Launch Vitriol Helper',exact:true})).toHaveAttribute('href',/^vitriol-helper:\/\/pair/);
    await page.clock.fastForward(3000);
    await expect(page.getByText('Your pairing code has expired.',{exact:false})).toBeVisible();
    await expect(page.getByRole('button',{name:'Generate code',exact:true})).toBeEnabled();
    await expect(page.getByRole('link',{name:'Launch Vitriol Helper',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Revoke helper',exact:true}).click();
    await expect.poll(()=>fixture.revokes||0).toBe(1);
    await page.getByRole('button',{name:'Resolve',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('Could not resolve this review.');
    await expect(page.getByText('Review example',{exact:true})).toBeVisible();
    await page.screenshot({path:join(artifacts,viewport.width>500?'desktop-helper-recovery.png':'mobile-helper-recovery.png'),fullPage:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(errors).toEqual([]);
    console.log(`PASS ${viewport.width}px: Normal/Advanced preserve state and keyboard focus; compact service status handles stale/failure/recovery; guided start, automatic refresh and idle protection.`);
    await page.close();
  }
  }
  {
    const page=await browser.newPage({viewport:{width:390,height:844}}),fixture=state();fixture.last=Date.now();
    let failCheck=true,resumes=0;
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname,body=req.postDataJSON()||{};
      if(path==='/api/operations/activity'&&body.action==='resume')resumes++;
      if(path==='/api/operations/activity'&&body.action==='check'&&failCheck){failCheck=false;await new Promise(done=>setTimeout(done,150));return route.fulfill({status:503,json:{error:'Temporary session protection check'}});}
      const {__status,...json}=reply(path,req.method(),body,Date.now(),fixture);await route.fulfill({status:__status||200,json});
    });
    await page.goto(url);
    const warning=page.getByText('Temporary session protection check',{exact:false});
    await expect(warning).toBeVisible();
    await expect(warning).toBeHidden({timeout:6000});
    failCheck=true;await page.reload();await expect(warning).toBeVisible();
    await page.getByRole('button',{name:'Retry session connection',exact:true}).click();
    await expect(warning).toBeHidden();expect(resumes).toBe(0);
    await page.close();
  }
  console.log('PASS healthy context clears a transient session warning; Retry checks without resuming.');
  if(!process.argv.includes('--focus-followup'))for(const viewport of [{width:390,height:844},{width:844,height:390},{width:1365,height:1000}]){
    const page=await browser.newPage({viewport}),fixture=state();
    fixture.memory={id:'fixture-memory',objective:null,history:[]};
    await page.route('**/api/**',async route=>{const req=route.request();const {__status,...json}=reply(new URL(req.url()).pathname,req.method(),req.postDataJSON()||{},Date.now(),fixture);await route.fulfill({status:__status||200,json});});
    await page.goto(url);
    await page.getByRole('group',{name:'Course tab',exact:true}).getByRole('button').click();
    await page.getByRole('button',{name:'Give a hint or steer',exact:true}).click();
    await expect(page.getByLabel('Hint or change of direction',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Close Give a hint or steer',exact:true}).click();
    fixture.holdCapability='quiz-learn';fixture.task={id:'mobile-running',status:'running',capability_id:'quiz-learn'};fixture.latest=fixture.task;fixture.jobs.set(fixture.task.id,fixture.task);
    fixture.progressOutput='LEARNER_PROGRESS {"message":"Reading the current question."}\nLEARNER_PROGRESS {"message":"Set and verified five answers."}\n';
    await expect(page.getByText('Set and verified five answers.',{exact:true})).toBeVisible({timeout:10000});
    await expect(page.getByRole('group',{name:'Course activity',exact:true})).toBeHidden();
    await expect(page.getByRole('button',{name:'Mark complete',exact:true})).toBeHidden();
    await expect(page.getByRole('button',{name:'Stop',exact:true})).toBeVisible();
    await expect(page.getByText('Give a hint or steer',{exact:true})).toBeVisible();
    const stats=page.getByRole('navigation',{name:'Service status'});
    const positions=await stats.locator('li').evaluateAll(items=>items.map(item=>({y:item.getBoundingClientRect().top,right:item.getBoundingClientRect().right})));
    expect(positions.length).toBe(3);expect(new Set(positions.map(item=>item.y)).size).toBe(1);expect(Math.max(...positions.map(item=>item.right))).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({path:join(artifacts,`running-${viewport.width}.png`),fullPage:true});
    await page.getByText('Give a hint or steer',{exact:true}).click();
    await expect(page.getByLabel('Hint or change of direction',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Close Give a hint or steer',exact:true}).click();
    await page.getByText('Recent activity',{exact:true}).click();
    await expect(page.getByText('Reading the current question.',{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.close();
  }
  console.log('PASS focused running layout, expandable steering/output and all three Operations status items in one line at 390/844/1365px.');
  }
  passed=true;
}finally{
  await browser.close();
  if(process.argv.includes('--serve')&&passed){servedState=state();console.log(`UI_FIXTURE_URL=${url}`);}
  else{await new Promise(done=>server.close(done));await rm(temp,{recursive:true,force:true});}
}
