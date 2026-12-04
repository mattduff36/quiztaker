'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle, Check, Download, LoaderCircle, Play, Plus } from 'lucide-react';
import { Panel } from '@/components/page-frame';
import { GuidedRunner } from '@/components/guided-runner';
import { VmPressurePanel } from '@/components/vm-pressure-panel';
import {TaskFollowupBar} from '@/components/task-followup-bar';
import { connectionState, isWebUrl, operationNeedsBrowser, readJsonResponse } from '@/lib/operations-readiness';
import { useOperatorActivity } from '@/components/use-operator-activity';
import {browserStageLabel,signalBrowserIntent,type BrowserLifecycle,type BrowserStage} from '@/lib/browser-lifecycle';
import {BrowserRefreshGate} from '@/lib/browser-refresh-policy';
import { BROWSER_REFRESH_MS, operationsPollDelay, SNAPSHOT_STALE_MS } from '@/lib/operations-policy';
import { describeTaskJob, isRunningJob, isTaskJob, retainTaskJob, retainNewerBrowserSession } from '@/lib/operations-client-state';
import type { OperatorActivity } from '@/lib/operator-activity';
import { formatDisplayDate } from '@/lib/display-date';
import { CourseCoverage } from '@/components/course-coverage';
import {HelperWelcome,rememberHelperConnection} from '@/components/helper-welcome';
import { useSharedOperations } from '@/components/use-shared-operations';
import { RemoteBrowserView,type ViewedTab } from '@/components/remote-browser';
import { supportsRemoteHelper, REMOTE_HELPER_MIN_VERSION } from '@quiztaker/core/remote';
import { defaultOperationsObjective } from '@/lib/operations-shared';
import { jobOutput } from '@/lib/job-output';

interface TabRow {
  targetId: string;
  cdpTargetId?: string;
  index: number;
  title: string;
  url: string;
  fingerprint: string;
  hasFocus?: boolean;
}

interface CourseRow {
  title: string;
  status?: string;
  action?: string;
  isBlocked?: boolean;
  blockedReason?: string;
  targetKind?: string;
}

function rosterPreviewStatus(item: CourseRow): string {
  if (/^(?:Successful|Completed(?: Successfully)?)$/i.test(item.status ?? '')) return 'Already complete';
  if (item.blockedReason === 'prerequisites-incomplete') return 'Waiting for prerequisites';
  if (item.blockedReason === 'nested-learning-requirement') return 'Open its roster first';
  if (item.isBlocked || (item.action !== 'LAUNCH' && !(item.action === 'VIEW' && ['wbt','assessment'].includes(item.targetKind ?? '')))) {
    return 'Launch unavailable';
  }
  return item.targetKind === 'assessment' || /\b(?:quiz|exam|assessment|test|knowledge check)\b/i.test(item.title)
    ? 'Assessment approval required' : 'Ready to queue';
}

interface DetectionSnapshot {
  detected?: string;
  detail?: string;
  fingerprint?: string;
  confidence?: number;
  evidence?: string[];
  action?: { capabilityId?: string; label?: string; steps?: string[] } | null;
  selection?: { kind?: string; title?: string; items?: CourseRow[] };
}

interface ContextResponse {
  vmOnly?: boolean;
  appBuild?:string|null;
  followup?:import('@/lib/task-followup-policy').TaskFollowup|null;
  courseCoverage?: import('@/lib/course-coverage').CourseCoverage[];
  operatorActivity?: OperatorActivity | null;
  helper: {
    id: string;
    device_name: string;
    version: string;
    is_online: boolean;
    protocol_version?: number;
    status?: string;
    browser_change_token?:string;last_seen_at?:string;browser_lifecycle?:BrowserLifecycle;
    platform?:string;vm_pressure?:import('@quiztaker/core').VmPressure|null;
  } | null;
  session?: {
    id: string;
    revision: number;
    cdp_connected: boolean;
    updated_at?: string;
    browser_change_token?:string|null;
    tabs: TabRow[];
    roster: { certTitle?: string; classTitle?: string; url?: string; cdpTargetId?: string; courses?: CourseRow[]; activities?: CourseRow[] } | null;
    detection: DetectionSnapshot | null;
  } | null;
  recentUrls?: Array<{ url: string; title: string; seen_count: number }>;
  captures?: Array<{ id: string; title: string; fingerprint: string | null }>;
  activeJob?: { id: string; status: string; stopping?: boolean; capability_id?: string; input?: { target?: { targetId?: string; browserSessionId?: string; fingerprint?: string }; batch?: {kind:'certification' | 'class'; titles:string[]} }; outcome?: { verified?: boolean; status?: string; operatorResolution?: {result: 'completed' | 'failed'; requestedAt: string; resolvedAt?: string} }; diagnosis?: Diagnosis | null; output_url?: string; result?: unknown } | null;
  latestTask?: ContextResponse['activeJob'];
  latestBatch?: {status:string; input?: NonNullable<ContextResponse['activeJob']>['input'] & {conversationId?:string}; result?:unknown} | null;
  parityEnabled?: boolean;
  learnerEnabled?: boolean;
  helperUpdate?: {
    needed: boolean;
    protocolBlocked: boolean;
    currentVersion: string;
    latestVersion: string | null;
    installerAvailable: boolean;
    canSelfUpdate: boolean;
    mode: 'none' | 'download' | 'queue';
    requestedVersion: string | null;
    error: string | null;
    phase?: string | null;
    phaseVersion?: string | null;
    phaseUpdatedAt?: string | null;
    inProgress?: boolean;
    progressLabel?: string | null;
  };
}

interface Diagnosis {
  title?: string;
  likelyCause?: { label?: string; explanation?: string; recommendation?: string; confidence?: number };
  affectedTargets?: Array<{ title?: string; diagnosis?: string }>;
}

interface PlanResponse {
  capabilityId?: string;
  requiresBrowser?: boolean;
  planId: string;
  label: string;
  risk: string;
  verifier: string;
  steps: string[];
  evidence: string[];
  targets: Array<{ title: string }>;
  constraints?: {
    maxSteps?: number;
    submissionAuthorized?: boolean;
  } | null;
}

export function OperationsClient(props: { helperId: string }) {
  return <OperationsSession key={props.helperId} helperId={props.helperId}/>;
}
function OperationsSession(props:{helperId:string}) {
  const shared=useSharedOperations(props.helperId);
  const [replacement,setReplacement]=useState<{id:string|null}|null>(null);
  const [browserFloating,setBrowserFloating]=useState(false);
  const seenTaskReset=useRef<string|undefined>(undefined);
  const [view, setView] = useState<'normal' | 'advanced'>('normal');
  const viewId = useId();
  const activity = useOperatorActivity(props.helperId);
  const [visible,setVisible] = useState(true);
  const [refreshError,setRefreshError] = useState('');
  const [lastChecked,setLastChecked] = useState<number|null>(null);
  const [contextError, setContextError] = useState('');
  const [pollError, setPollError] = useState('');
  const [context, setContext] = useState<ContextResponse | null>(null);
  const selectedTarget=(shared.draft.selectedCdpTarget?context?.session?.tabs.find(tab=>tab.cdpTargetId===shared.draft.selectedCdpTarget)?.targetId:undefined)
    ??shared.draft.selectedTarget??'';
  const editShared=shared.edit;
  const setSelectedTarget=useCallback((value:string)=>{
    const tab=context?.session?.tabs.find(tab=>tab.targetId===value);
    editShared({selectedTarget:value,selectedCdpTarget:tab?.cdpTargetId??'',chosenIntent:null});
  },[editShared,context?.session?.tabs]);
  const [selectedTitles, setSelectedTitles] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [output, setOutput] = useState('');
  const [previewTarget, setPreviewTarget] = useState('');
  const [allowBatchAssessment, setAllowBatchAssessment] = useState(false);
  const [outputJobId, setOutputJobId] = useState('');
  const [job, setJob] = useState<ContextResponse['activeJob']>(null);
  const [operationBusy, setBusy] = useState(false);
  const [contextBusy, setContextBusy] = useState(true);
  const [refreshPending, setRefreshPending] = useState(false);
  const [refreshJobId, setRefreshJobId] = useState<string | null>(null);
  const [closingJobId, setClosingJobId] = useState<string | null>(null);
  const [actionLabel, setActionLabel] = useState('Sending request…');
  const [guidedBusy, setGuidedBusy] = useState(false);
  const [finishedTask, setFinishedTask] = useState<{jobId: string; result: 'completed' | 'failed'; stopping: boolean} | null>(null);
  const [taskRecordedHere, setTaskRecordedHere] = useState(false);
  const [taskReset, setTaskReset] = useState(0);
  const [newTask, setNewTask] = useState(0);
  const actionLock = useRef(false);
  const guidedLock = useRef(false);
  const stopGuided = useRef<(() => string | null) | null>(null);
  const registerGuidedStop = useCallback((stop: (() => string | null) | null) => {stopGuided.current=stop;}, []);
  const refreshLock = useRef(false);
  const finalizedJobs = useRef(new Set<string>());
  const dismissedTask = useRef<string | null>(null);
  const draftGeneration = useRef(0);
  const draftMode = useRef(false);
  const newTaskHeading = useRef<HTMLHeadingElement>(null);
  const [awaitingQuestion, setAwaitingQuestion] = useState(false);
  const [updateBusy, setUpdateBusy] = useState(false);
  const replacingHelper = context?.helperUpdate?.inProgress === true;
  const busy = operationBusy || guidedBusy || activity.paused || !activity.ready || replacingHelper || updateBusy || shared.snapshot.manual || shared.otherWorkflow || !shared.ready;
  const [viewerStatus,setViewerStatus]=useState<{stage:BrowserStage;imageAt:number|null}|null>(null);
  const onViewerStage=useCallback((stage:BrowserStage,imageAt:number|null)=>setViewerStatus({stage,imageAt}),[]);
  const lifecycle=context?.helper?.browser_lifecycle;
  const [viewedTab,setViewedTab]=useState<ViewedTab|null>(null);
  const followsViewer=supportsRemoteHelper(context?.helper?.version);
  const managed=supportsRemoteHelper(context?.helper?.version,64);
  const lifecycleBusy=managed&&Boolean(viewerStatus&&(['starting','closing'].includes(viewerStatus.stage)||lifecycle?.operation==='start-browser'&&['connecting','discovering'].includes(viewerStatus.stage)));
  const closed=managed&&Boolean(viewerStatus?.stage==='closed'||lifecycle?.confirmedClosed);
  useEffect(()=>{
    if(!closed)return;
    setForceCloseOffer(false);
    setError(current=>/could not confirm that the browser closed|could not end the session/i.test(current)?'':current);
  },[closed]);
  const [forceCloseOffer, setForceCloseOffer] = useState(false);
  const [queuedUpdateVersion, setQueuedUpdateVersion] = useState<string | null>(null);
  const [updateNote, setUpdateNote] = useState('');
  const [showManualDownload, setShowManualDownload] = useState(false);
  const contextRequest = useRef(0);
  const loadingContext = useRef(false);
  const browserProbe = useRef(0);
  const browserRefreshGate=useRef(new BrowserRefreshGate());
  const [windowFocused,setWindowFocused]=useState(true);
  const contextRef=useRef(context);contextRef.current=context;
  const loadedBuild=useRef<string|null>(null);
  const refreshAfterOpen = useRef(false);
  const observedJob = context?.activeJob;
  const active = Boolean(closingJobId || finishedTask?.stopping || context?.latestTask?.stopping) || isRunningJob(observedJob) || (!finishedTask && isRunningJob(job));
  const backgroundRefresh = Boolean(isRunningJob(observedJob) && observedJob?.capability_id === 'list-tabs' && (!isRunningJob(job) || job?.capability_id === 'list-tabs') && !finishedTask?.stopping && !guidedBusy && !operationBusy);
  const foregroundActive = Boolean(active && !backgroundRefresh);
  const onGuidedBusy = useCallback((value: boolean) => { guidedLock.current = value; setGuidedBusy(value); }, []);
  useEffect(()=>{
    if(!context?.appBuild)return;
    if(!loadedBuild.current){loadedBuild.current=context.appBuild;return;}
    if(loadedBuild.current===context.appBuild||active||busy||document.visibilityState!=='visible')return;
    if(document.activeElement?.matches('input,textarea,[contenteditable=true]'))return;
    window.location.reload();
  },[context?.appBuild,active,busy]);

  const load = useCallback(async () => {
    if (loadingContext.current) return;
    loadingContext.current=true; setContextBusy(true);
    const requestId = ++contextRequest.current;
    try {
      const response = await fetch('/api/operations/context', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      const value = await readJsonResponse<ContextResponse>(response, 'Could not check the connection.');
      if (!('helper' in value)) throw new Error('Connection status is unavailable. Retry in a moment.');
      if (requestId !== contextRequest.current) return;
      setContext(current => ({...value,session:retainNewerBrowserSession(current?.session,value.session)}));
      activity.sync(value.operatorActivity);
      setLastChecked(Date.now());
      setContextError('');
      const task = value.latestTask;
      const resolution = task?.outcome?.operatorResolution;
      if (task && resolution && !draftMode.current && task.id !== dismissedTask.current && !guidedLock.current && !actionLock.current) {
        finalizedJobs.current.add(task.id);
        setFinishedTask(current => current?.jobId === task.id && current.stopping === Boolean(task.stopping) ? current : {jobId:task.id,result:resolution.result,stopping:Boolean(task.stopping)});
        if (!guidedLock.current) setJob(task);
      } else if (!guidedLock.current && !actionLock.current) {
        const next = draftMode.current || task?.id === dismissedTask.current ? value.activeJob : task ?? value.activeJob;
        if (next && next.id !== dismissedTask.current && !finalizedJobs.current.has(next.id)
          && !(draftMode.current && isTaskJob(next) && !isRunningJob(next))) {
          setJob(current => retainTaskJob(current?.id === dismissedTask.current && !isRunningJob(current) ? null : current, next));
        }
      }
    } catch (cause) {
      if (requestId !== contextRequest.current || document.visibilityState==='hidden') return;
      setContextError(errorMessage(cause, 'Could not check the connection. Check your network and retry.'));
    } finally { loadingContext.current=false; setContextBusy(false); }
  }, [activity.sync]);

  useEffect(() => { void load(); }, [load]);
  useEffect(()=>{
    const reset=shared.draft.taskResetId;
    if(!reset||reset===seenTaskReset.current)return;
    seenTaskReset.current=reset;
    dismissedTask.current=shared.draft.dismissedTaskId??null;
    draftMode.current=true;contextRequest.current+=1;draftGeneration.current+=1;
    stopGuided.current?.();
    setJob(null);setFinishedTask(null);setTaskRecordedHere(false);setAwaitingQuestion(false);
    setOutput('');setOutputJobId('');setForceCloseOffer(false);setNewTask(current=>current+1);
    void load();
  },[shared.draft.taskResetId,shared.draft.dismissedTaskId,load]);
  useEffect(()=>{
    if(!shared.otherWorkflow||!visible)return;
    const timer=setInterval(()=>void load(),2000);
    return()=>clearInterval(timer);
  },[shared.otherWorkflow,visible,load]);
  useEffect(() => {
    if (newTask) newTaskHeading.current?.focus();
  }, [newTask]);

  useEffect(() => {
    const timer = window.setInterval(() => void load(), operationsPollDelay({active:Boolean(active)||guidedBusy,visible,paused:activity.paused,failed:Boolean(contextError)}));
    return () => {
      window.clearInterval(timer);
    };
  }, [load,active,guidedBusy,visible,activity.paused,Boolean(contextError)]);

  useEffect(()=>{
    const changed=()=>{const shown=document.visibilityState==='visible';setVisible(shown);setWindowFocused(document.hasFocus());if(shown){browserRefreshGate.current.activate(contextRef.current?.helper?.last_seen_at);void load();}};
    const blur=()=>setWindowFocused(false);
    changed();document.addEventListener('visibilitychange',changed);window.addEventListener('focus',changed);window.addEventListener('blur',blur);
    return()=>{document.removeEventListener('visibilitychange',changed);window.removeEventListener('focus',changed);window.removeEventListener('blur',blur);};
  },[load]);

  const wasPaused=useRef(false);
  useEffect(()=>{if(wasPaused.current&&!activity.paused)browserRefreshGate.current.activate(contextRef.current?.helper?.last_seen_at);wasPaused.current=activity.paused;},[activity.paused]);

  const refreshBrowser = useCallback(async(force=false)=>{
    if (context?.helper?.browser_change_token==='offline' || context?.helper?.browser_lifecycle?.confirmedClosed || (!force && !context?.session?.cdp_connected) || refreshLock.current || refreshPending || actionLock.current || guidedLock.current || updateBusy || !activity.ready || activity.paused || !visible || operationBusy || guidedBusy || active || replacingHelper || !context?.helper?.is_online) return;
    const afterOpen = refreshAfterOpen.current;
    if (!force && Date.now() - browserProbe.current < (afterOpen ? 2_000 : BROWSER_REFRESH_MS)) return;
    browserProbe.current=Date.now();
    refreshLock.current=true; setRefreshPending(true);
    const generation = draftGeneration.current;
    try {
      const response=await fetch('/api/operations/activity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({helperId:props.helperId,action:'refresh',force:force || afterOpen}),signal:AbortSignal.timeout(15_000)});
      const value=await readJsonResponse<{status?:string;jobId?:string}>(response,'Could not refresh browser tabs.');
      if (generation !== draftGeneration.current) return;
      if (afterOpen && value.jobId) refreshAfterOpen.current = false;
      setRefreshJobId(value.jobId ?? null); if (!value.jobId) setRefreshPending(false);
      setRefreshError('');await load();
    }     catch(cause){if(generation!==draftGeneration.current)return;if(afterOpen)refreshAfterOpen.current=false;setRefreshPending(false);setRefreshError(errorMessage(cause,'Could not refresh browser tabs. Check the helper and retry.'));}
    finally { refreshLock.current=false; }
  },[refreshPending,awaitingQuestion,activity.ready,activity.paused,visible,operationBusy,guidedBusy,active,replacingHelper,updateBusy,finishedTask,context?.helper?.is_online,context?.helper?.browser_change_token,context?.helper?.browser_lifecycle?.confirmedClosed,context?.session?.cdp_connected,props.helperId,load]);

  const discoveryAttempt=useRef<string|null>(null);
  useEffect(()=>{
    if(viewerStatus?.stage!=='discovering'||!lifecycle||discoveryAttempt.current===lifecycle.id||busy||active||!visible||refreshPending)return;
    discoveryAttempt.current=lifecycle.id;void refreshBrowser(true);
  },[viewerStatus?.stage,lifecycle?.id,busy,active,visible,refreshPending,refreshBrowser]);
  useEffect(()=>{
    if(activity.paused)return;
    if(refreshAfterOpen.current){void refreshBrowser(true);return;}
    if(followsViewer && view==='normal')return;
    if(browserRefreshGate.current.check({paused:activity.paused,busy:Boolean(active)||guidedBusy||operationBusy||refreshPending||busy,visible,focused:windowFocused,heartbeat:context?.helper?.last_seen_at,helperToken:context?.helper?.browser_change_token,snapshotToken:context?.session?.browser_change_token}))void refreshBrowser(true);
  },[followsViewer,view,refreshBrowser,activity.paused,active,guidedBusy,operationBusy,refreshPending,busy,visible,windowFocused,context?.helper?.last_seen_at,context?.helper?.browser_change_token,context?.session?.browser_change_token]);

  useEffect(() => {
    if (!refreshJobId) return;
    let disposed=false, inFlight=false;
    const check=async()=>{if(disposed||inFlight)return;inFlight=true;try {
      const response=await fetch(`/api/jobs/${refreshJobId}`,{cache:'no-store',signal:AbortSignal.timeout(15_000)});
      if(response.status===404||response.status===410){if(!disposed){setRefreshPending(false);setRefreshJobId(null);setRefreshError('The browser check is no longer available. Check the browser again.');}return;}
      const value=await readJsonResponse<{job: {status:string}}>(response,'Could not check browser refresh.');
      if (!disposed && !isRunningJob(value.job)) {setRefreshPending(false);setRefreshJobId(null);void load();}
    } catch(cause) {if(!disposed){setRefreshError(errorMessage(cause,'Could not check browser refresh.'));}}finally{inFlight=false;}};
    void check(); const timer=window.setInterval(()=>void check(),2000);
    return()=>{disposed=true;window.clearInterval(timer);};
  },[refreshJobId,load]);

  useEffect(() => {
    if (!closingJobId) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function checkClose() {
      try {
        const response = await fetch(`/api/jobs/${closingJobId}`, {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        });
        const missing = response.status === 404 || response.status === 410;
        const value = missing ? null : await readJsonResponse<{ job: { status: string } }>(response, 'Could not check browser close.');
        if (controller.signal.aborted) return;
        if (!missing && !value?.job?.status) throw new Error('Browser close status is unavailable.');
        if (missing || !isRunningJob(value?.job)) {
          setClosingJobId(null);
          if (value?.job?.status !== 'completed') setError('Vitriol could not confirm that the browser closed. Check the browser and try again.');
          void load();
          return;
        }
      } catch {
        // Retry temporary connection failures without treating them as a completed close.
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void checkClose(), 2_000);
    }
    void checkClose();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [closingJobId, load]);

  const jobId = job?.id;
  const jobStatus = job?.status;
  useEffect(() => {
    if (!jobId || guidedBusy || activity.paused || replacingHelper || updateBusy || finalizedJobs.current.has(jobId)) return;
    const generation = draftGeneration.current;
    let disposed = false;
    let refreshing = false;
    const isActive = ['queued', 'dispatched', 'running'].includes(jobStatus ?? '');
    async function refreshJob() {
      if (refreshing) return;
      refreshing = true;
      try {
      const response = await fetch(`/api/jobs/${jobId}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      const value = await readJsonResponse<{
        job: NonNullable<ContextResponse['activeJob']>;
        events: Array<{ data: { text?: string } }>;
      }>(response, 'Could not refresh job status.');
      if (!value.job || !Array.isArray(value.events)) throw new Error('Job status response is incomplete. Retry in a moment.');
      if (disposed || generation !== draftGeneration.current || actionLock.current || guidedLock.current || finalizedJobs.current.has(value.job.id)) return;
      setPollError('');
      setJob(value.job);
      setOutputJobId(value.job.id);
      setOutput(jobOutput(value.events)
        || (value.job.result ? JSON.stringify(value.job.result, null, 2) : ''));
      if (isActive && !isRunningJob(value.job)) void load();
      } catch (cause) {
        if (!disposed) setPollError(errorMessage(cause, 'Could not refresh job status. Check your network and retry.'));
      } finally { refreshing = false; }
    }
    void refreshJob();
    const timer = isActive ? window.setInterval(() => void refreshJob(), 2000) : null;
    return () => { disposed = true; if (timer) window.clearInterval(timer); };
  }, [jobId, jobStatus, load, guidedBusy, activity.paused, replacingHelper, updateBusy, newTask]);

  const readiness = connectionState(context, Boolean(contextError));
  useEffect(()=>{if(context?.helper?.is_online)rememberHelperConnection();},[context?.helper?.is_online]);
  const helperReady = !contextError && context?.helper?.is_online === true;
  const snapshotStale = readiness==='connected'&&!foregroundActive&&!guidedBusy&&(context?.helper?.browser_change_token ? context.helper.browser_change_token!==context.session?.browser_change_token : (!context?.session?.updated_at||Date.now()-Date.parse(context.session.updated_at)>SNAPSHOT_STALE_MS));
  const normalCourseVisible = (readiness === 'connected' || foregroundActive || guidedBusy) && !replacingHelper && !closed && viewerStatus?.stage !== 'closing' && (!managed||!viewerStatus||viewerStatus.stage==='ready'||foregroundActive||guidedBusy);
  const hasCourseTab = followsViewer ? /^https?:\/\//.test(viewedTab?.url||'') : Boolean(context?.session?.tabs?.some(tab=>/^https?:\/\//.test(tab.url)));
  const canEndBrowser = helperReady && readiness === 'connected' && !replacingHelper && !closingJobId && !closed && viewerStatus?.stage!=='starting' && viewerStatus?.stage!=='closing';
  const browserReady = readiness === 'connected' && !snapshotStale;
  // Guided Start obtains fresh signed tabs/detection before a course action.
  // An advisory inventory mismatch must not prevent reaching that check.
  const guidedBrowserReady = readiness === 'connected';
  const session = shared.snapshot.revision>0&&shared.snapshot.sessionId!==context?.session?.id?null:context?.session;
  const selected = session?.tabs?.find((tab) => tab.targetId === selectedTarget) ?? null;
  const guidedTarget = followsViewer ? session?.tabs.find(tab=>tab.cdpTargetId===viewedTab?.id && tab.url===viewedTab?.url)?.targetId || '' : selectedTarget;
  const update = context?.helperUpdate;
  const protocolReady = Number(context?.helper?.protocol_version ?? 1) >= 2;
  const courseItems = session?.roster?.courses ?? [];
  const activityItems = session?.roster?.activities
    ?? (session?.detection?.selection?.kind === 'class-activities' ? session.detection.selection.items ?? [] : []);
  const rosterItems = courseItems.length ? courseItems : activityItems;
  const runnable = rosterItems.filter((item) => !item.isBlocked && !/^(?:Successful|Completed(?: Successfully)?)$/i.test(item.status ?? ''));
  const rosterCurrent = Boolean(selected?.cdpTargetId && session?.roster?.url === selected.url && session.roster.cdpTargetId === selected.cdpTargetId);
  const previewReady = rosterCurrent && selected?.targetId === previewTarget;
  const previousBatch = context?.latestBatch;
  const savedBatch = previousBatch?.input?.batch;
  const lastBatchResult = (previousBatch?.result as {result?:{batchResult?:{completed:number;total:number;blocked?:string}}}|undefined)?.result?.batchResult;
  const canResumeBatch = Boolean(savedBatch && ['failed','cancelled','helper-offline','awaiting-input'].includes(previousBatch?.status ?? '')
    && selected && previousBatch?.input?.target?.fingerprint === selected.fingerprint);

  useEffect(() => {
    setSelectedTitles([]);
    setAllowBatchAssessment(false);
  }, [selected?.targetId, selected?.fingerprint]);

  const targetInput = useMemo(() => {
    if (!session || !selected) return undefined;
    return {
      browserSessionId: session.id,
      revision: session.revision,
      targetId: selected.targetId,
      fingerprint: selected.fingerprint,
    };
  }, [selected, session]);

  function runRosterBatch(kind: 'certification' | 'class', titles: string[], resuming = false) {
    if (!targetInput || !rosterCurrent || !titles.length) return;
    const mode = allowBatchAssessment ? 'quiz' : 'read';
    if (resuming && !window.confirm('Check the VM browser first. If a module or quiz is still open, finish or resume it there. Continue from this roster?')) return;
    if (allowBatchAssessment && !window.confirm(`Allow Vitriol to answer and submit assessments in these selected items?\n\n${titles.join('\n')}`)) return;
    const resumeConversation = resuming && previousBatch?.input?.target?.browserSessionId === targetInput.browserSessionId
      ? previousBatch?.input?.conversationId : undefined;
    void run('quiz-learn', {
      capabilityId:'quiz-learn',target:targetInput,batch:{kind,titles},mode,
      ...(allowBatchAssessment ? {assessmentApproved:true,intent:'read-and-assess'} : {}),
      ...(resumeConversation ? {conversationId:resumeConversation} : {newConversation:true}),
      objective: 'Work through the selected roster items in order and verify each result in the portal.',
    }, false);
  }

  async function run(capabilityId: string, capabilityInput: Record<string, unknown>, confirm: boolean) {
    if (actionLock.current || guidedLock.current || busy || active) return;
    if (!helperReady) return setError('Connect the helper before sending an operation.');
    if (operationNeedsBrowser(capabilityId) && !browserReady) return setError('Connect the browser before sending this operation.');
    if (capabilityId === 'open-url' && !isWebUrl(String(capabilityInput.url ?? ''))) return setError('Enter a valid http:// or https:// URL.');
    actionLock.current = true; contextRequest.current += 1;
    const clearIntent=capabilityId==='start-browser'&&managed?signalBrowserIntent(props.helperId,'start-browser',lifecycle?.id??null):null;
    setBusy(true); setActionLabel(capabilityId === 'start-browser' ? 'Starting browser…' : 'Sending request…');
    setError('');
    try {
      await shared.begin();
      const batch = capabilityInput.batch as {kind:'certification'|'class'; titles:string[]} | undefined;
      const response = await fetch('/api/operations/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'plan',
          helperId: props.helperId,
          capabilityId,
          requestId:crypto.randomUUID(),
          sharedClientId:shared.clientId(),
          workflowId:shared.workflowId(),
          capabilityInput,
          ...(batch ? {label:batch.kind === 'class' ? 'Complete selected class activities' : 'Complete selected certification courses'} : {}),
          confirm,
          fingerprint: session?.detection?.fingerprint ?? selected?.fingerprint ?? null,
          evidence: session?.detection?.evidence ?? [],
          confidence: session?.detection?.confidence,
          steps: session?.detection?.action?.steps,
          source: session?.detection ? 'auto-detect' : 'manual-capability',
          targets: [
            ...(selected ? [{ id: selected.targetId, title: selected.title || selected.url }] : []),
            ...(batch?.titles ?? selectedTitles).map((title) => ({ title })),
          ],
        }),
      });
      const value = await readJsonResponse<{ error?: string; plan?: PlanResponse; jobId?: string }>(response, 'Could not queue the action.');
      if (value.jobId) {
        contextRequest.current += 1;
        if (capabilityId === 'open-url') {
          refreshAfterOpen.current = true;
          browserProbe.current = 0;
        }
        setJob({ id: value.jobId, status: 'queued', capability_id: capabilityId });
        setOutput('');
        return;
      }
      if (value.plan) await queueSelectedPlan(value.plan, capabilityId);
      else {clearIntent?.();setError('The server did not return a plan or job. Retry the action.');}
    } catch (cause) {
      clearIntent?.();setError(errorMessage(cause, 'The request failed. Check your network and retry.'));
    } finally {
      await shared.end();
      actionLock.current = false;
      setBusy(false);
    }
  }

  // The operator's action click is the confirmation. Keep the same server-side
  // plan confirmation, ownership, expiry, target and job-signing checks.
  async function queueSelectedPlan(plan: PlanResponse, capabilityId: string) {
    const confirmation = await fetch(`/api/plans/${plan.planId}/confirm`, { method: 'POST' });
    if (!confirmation.ok) throw new Error('The selected action could not be confirmed. Try it again.');
    const response = await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId: plan.planId,sharedClientId:shared.clientId(),workflowId:shared.workflowId()??undefined }),
    });
    const value = await readJsonResponse<{jobId?:string;error?:string}>(response, 'The job could not be queued.');
    if (!value.jobId) throw new Error(value.error || 'The job could not be queued.');
    contextRequest.current += 1;
    if (capabilityId === 'open-url') { refreshAfterOpen.current=true; browserProbe.current=0; }
    setJob({id:value.jobId,status:'queued',capability_id:capabilityId});
    setOutput('');
    return value.jobId;
  }

  function openHelperDownload(installerAvailable: boolean) {
    const link = document.createElement('a');
    link.href = `/helper/download?asset=${installerAvailable ? 'installer' : 'archive'}`;
    link.target = '_blank';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function requestHelperUpdate() {
    const guidedTarget = followsViewer ? session?.tabs.find(tab=>tab.cdpTargetId===viewedTab?.id && tab.url===viewedTab?.url)?.targetId || '' : selectedTarget;
  const update = context?.helperUpdate;
    if (!update?.needed || actionLock.current || guidedLock.current || operationBusy || updateBusy || replacingHelper || active) return;
    setError('');
    if (update.mode === 'download') {
      openHelperDownload(update.installerAvailable);
      const jobActive = Boolean(job && ['queued', 'dispatched', 'running'].includes(job.status));
      setUpdateNote(downloadNote(update.latestVersion, update.installerAvailable, jobActive));
      return;
    }
    actionLock.current = true;
    setUpdateBusy(true);
    try {
      const response = await fetch('/api/operations/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request-helper-update', helperId: props.helperId }),
      });
      const value = await readJsonResponse<{ error?: string; status?: string; version?: string; installerAvailable?: boolean }>(response, 'Could not start the helper update.');
      if (value.status === 'download') {
        setShowManualDownload(true);
        setUpdateNote(`The helper could not install v${value.version} itself. Use the download link, close Vitriol Helper, run the installer, then start it again.`);
        return;
      }
      if (value.status === 'queued') {
        setUpdateNote('');
        setQueuedUpdateVersion(value.version ?? update.latestVersion ?? null);
        await load();
        return;
      }
      setUpdateNote('This helper is already on the latest release.');
    } catch (cause) {
      setError(errorMessage(cause, 'The request failed. Check your network and retry.'));
    } finally {
      actionLock.current = false;
      setUpdateBusy(false);
    }
  }

  async function endSession(forceClose: boolean) {
    if (actionLock.current || closingJobId) return;
    actionLock.current = true; contextRequest.current += 1;
    stopGuided.current?.();
    const clearIntent=managed?signalBrowserIntent(props.helperId,'close-browser',lifecycle?.id??null):null;
    setBusy(true); setActionLabel('Closing the VM browser…');
    setError('');
    try {
    const response = await fetch('/api/operations/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'end-session', helperId: props.helperId, idempotencyKey: crypto.randomUUID(), forceClose }),
    });
    const value = await readJsonResponse<{ status?: string; closeJobId?: string | null }>(response, 'Could not end the session.');
    setForceCloseOffer(false);
    if (value.status === 'ending' && value.closeJobId) setClosingJobId(value.closeJobId);
    else {clearIntent?.();if(value.status!=='ended')setError('Vitriol could not confirm that the browser closed. Check the browser and try again.');}
    await load();
    } catch (cause) {
      clearIntent?.();
      const message = errorMessage(cause, 'Could not end the session. Check your network and retry.');
      setForceCloseOffer(/course run is still active/i.test(message));
      setError(message);
    } finally { actionLock.current = false; setBusy(false); }
  }

  async function finishTask(result: 'completed' | 'failed') {
    if (!job || !isTaskJob(job) || actionLock.current) return;
    const jobId = job.id;
    actionLock.current = true;
    stopGuided.current?.();
    setBusy(true); setActionLabel('Recording task result…'); setError('');
    try {
      const response = await fetch('/api/operations/tasks/finish', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({helperId:props.helperId,jobId,result}),signal:AbortSignal.timeout(20_000)});
      const value = await readJsonResponse<{status: 'completed' | 'failed' | 'stopping'}>(response,'Could not record the task result. Retry when connected.');
      finalizedJobs.current.add(jobId); contextRequest.current += 1;
      setFinishedTask({jobId,result,stopping:value.status==='stopping'});
      setTaskRecordedHere(true);
      setTaskReset(current=>current+1); setOutput(''); setOutputJobId('');
      setJob(current=>current?.id===jobId ? {...current,status:value.status==='stopping'?'running':result} : current);
      await load();
    } catch(cause) {setError(errorMessage(cause,'Could not record the task result. Your task is still available.'));}
    finally {actionLock.current=false;setBusy(false);}
  }

  async function startNewTask(decision?: 'completed'|'failed') {
    if (actionLock.current) return;
    const currentTask=isRunningJob(observedJob)&&isTaskJob(observedJob)?observedJob:job;
    const currentId=isTaskJob(currentTask)&&(isRunningJob(currentTask)||currentTask?.status==='awaiting-input')?currentTask?.id??null:null;
    if (!decision && !finishedTask && (currentId || guidedLock.current)) {
      setReplacement({id:currentId});
      return;
    }
    if (decision && replacement?.id!==currentId) {
      setReplacement(null);setError('The active task changed. Review it before starting a new task.');return;
    }
    setReplacement(null);
    actionLock.current=true;setBusy(true);setError('');
    let clearIntent=managed&&!decision&&(closed||readiness==='browser-offline'||readiness==='browser-unknown')?signalBrowserIntent(props.helperId,'start-browser',lifecycle?.id??null):null;
    const readContext=async()=>readJsonResponse<ContextResponse>(await fetch('/api/operations/context',{cache:'no-store',signal:AbortSignal.timeout(15_000)}),'Could not check the VM browser.');
    const waitUntil=async(ready:(value:ContextResponse)=>boolean,message:string,timeout=90_000)=>{
      const end=Date.now()+timeout;
      do {
        const value=await readContext();
        if(!value.helper?.is_online)throw new Error('The helper is offline. Reconnect it and retry New task.');
        if(ready(value))return value;
        await new Promise(resolve=>setTimeout(resolve,900));
      } while(Date.now()<end);
      throw new Error(message);
    };
    try {
      setActionLabel('Preparing a new task…');
      if(decision) {
        const ownedId=stopGuided.current?.();
        const id=currentId;
        if(ownedId && !id){
          const response=await fetch(`/api/jobs/${encodeURIComponent(ownedId)}`,{method:'DELETE',signal:AbortSignal.timeout(15_000)});
          if(response.status!==404)await readJsonResponse(response,'Could not stop task preparation.');
        }
        if(id) {
          setActionLabel('Recording the previous task result…');
          const response=await fetch('/api/operations/tasks/finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({helperId:props.helperId,jobId:id,result:decision,keepBrowserOpen:true}),signal:AbortSignal.timeout(20_000)});
          const outcome=await readJsonResponse<{status:string}>(response,'Could not record the previous task result.');
          finalizedJobs.current.add(id);setFinishedTask({jobId:id,result:decision,stopping:outcome.status==='stopping'});
        }
      }
      setActionLabel('Waiting for the helper to finish its current operation…');
      const settled=await waitUntil(value=>!guidedLock.current&&!isRunningJob(value.activeJob)&&!value.latestTask?.stopping,'The previous operation is still stopping. Retry New task once it finishes.');
      if(settled.helper?.browser_lifecycle?.confirmedClosed||connectionState(settled,false)!=='connected'){
        if(managed&&!clearIntent)clearIntent=signalBrowserIntent(props.helperId,'start-browser',settled.helper?.browser_lifecycle?.id??null);
        setActionLabel('Starting the VM browser…');
        await shared.begin();
        try {
          const response=await fetch('/api/operations/actions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'plan',helperId:props.helperId,requestId:crypto.randomUUID(),sharedClientId:shared.clientId(),workflowId:shared.workflowId(),capabilityId:'start-browser',capabilityInput:{capabilityId:'start-browser'},confirm:true,source:'manual-capability',targets:[]}),signal:AbortSignal.timeout(20_000)});
          const value=await readJsonResponse<{jobId?:string;plan?:PlanResponse}>(response,'Could not start the VM browser.');
          const startupId=value.jobId??(value.plan?await queueSelectedPlan(value.plan,'start-browser'):undefined);
          if(!startupId)throw new Error('The helper did not accept the browser startup request.');
          await waitUntil(value=>{
            if(value.activeJob?.id===startupId&&['failed','cancelled','expired'].includes(value.activeJob.status))throw new Error('The helper could not start the VM browser. Check the helper and retry New task.');
            const operation=value.helper?.browser_lifecycle;
            if(operation?.id===startupId&&['failed','cancelled','expired'].includes(operation.status))throw new Error('The VM browser launcher failed. Check the helper and retry New task.');
            return (!managed||operation?.id===startupId&&operation.status==='completed')&&connectionState(value,false)==='connected';
          },'The VM browser did not connect. Check the helper and retry New task.',150_000);
        }finally{await shared.end();}
      }
      browserRefreshGate.current.activate();contextRequest.current+=1;draftGeneration.current+=1;draftMode.current=true;
      setRefreshJobId(null);setRefreshPending(false);setRefreshError('');
      dismissedTask.current = isTaskJob(currentTask) ? currentTask?.id ?? null : context?.latestTask?.id ?? null;
      setJob(null);
      setFinishedTask(null);
      setTaskRecordedHere(false);
      setAwaitingQuestion(false);
      setForceCloseOffer(false);
      setSelectedTarget('');
      const resetId=crypto.randomUUID();seenTaskReset.current=resetId;
      shared.edit({taskResetId:resetId,dismissedTaskId:dismissedTask.current,objective:defaultOperationsObjective('independent'),objectiveEdited:false,mode:'independent',chosenIntent:null,answer:'',guidance:'',question:null});
      setSelectedTitles([]);
      setUrl('');
      setOutput('');
      setOutputJobId('');
      setPollError('');
      setView('normal');
      setNewTask(current => current + 1);
    } catch (cause) {
      clearIntent?.();setError(errorMessage(cause, 'Could not stop the current task. Try New task again.'));
    } finally {
      actionLock.current = false;
      setBusy(false);
      void load();
    }
  }

  const displayedJob = job && job.id !== dismissedTask.current ? job : null;
  const verifiedTaskComplete = displayedJob?.status === 'completed' && displayedJob.outcome?.verified === true
    && ['quiz-learn','class-batch','cert-batch','container-batch'].includes(displayedJob.capability_id || '');
  const taskComplete = verifiedTaskComplete || finishedTask?.result === 'completed' && !finishedTask.stopping;
  const freshDraft = newTask > 0 && !isTaskJob(displayedJob);
  const openUrlFields = (id: string) => <>
    <div className="min-w-0 flex-1 space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">Website URL</label>
      <input id={id} type="url" required disabled={!helperReady || !protocolReady} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://" className="h-11 w-full min-w-0 rounded-md border border-slate-300 px-3" />
    </div>
    <Action type="submit" primary disabled={!browserReady || !protocolReady || !isWebUrl(url) || busy || active}>Open URL</Action>
  </>;

  async function request(url: string, options: RequestInit, recovery = false) {
    if (actionLock.current || (!recovery && busy)) return;
    actionLock.current = true; contextRequest.current += 1;
    if(options.method==='DELETE')stopGuided.current?.();
    setBusy(true); setActionLabel('Sending request…');
    setError('');
    try {
      const response = await fetch(url, options);
      if (!response.ok) await readJsonResponse(response, 'The request failed.');
      await load();
    } catch (cause) { setError(errorMessage(cause, 'The request failed. Check your network and retry.')); }
    finally { actionLock.current = false; setBusy(false); }
  }

  if(readiness==='helper-offline' && view==='normal' && !foregroundActive && !awaitingQuestion && !replacingHelper && !taskRecordedHere) {
    return <HelperWelcome helper={context?.helper??null} onCheck={load} onAdvanced={()=>setView('advanced')}/>;
  }
  const taskHeading=freshDraft?<h3 ref={newTaskHeading} tabIndex={-1} className="font-semibold text-slate-950">Start a new task</h3>:null;
  const showTaskSummary = view === 'advanced' || forceCloseOffer || (displayedJob?.capability_id !== 'quick-scrape'
    && ((foregroundActive && isTaskJob(displayedJob) && (!finishedTask || finishedTask.stopping)) || awaitingQuestion
      || (normalCourseVisible && ((isTaskJob(displayedJob) && !finishedTask) || taskRecordedHere))));
  const sessionActions = showTaskSummary ? <section aria-labelledby="current-task-title" className="space-y-3 border-t border-slate-200 pt-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="current-task-title" className="font-semibold text-slate-950">Current task</h2><p role="status" className="mt-1 text-sm leading-6 text-slate-600">{finishedTask ? `Marked ${finishedTask.result} by you.${finishedTask.stopping ? ' Waiting for the current helper job to stop.' : ' You can choose a page and set a new goal.'}` : isTaskJob(job) ? describeTaskJob(job) : 'Choose a course and goal to begin.'}</p></div>{forceCloseOffer && !closed && !lifecycleBusy ? <button type="button" disabled={operationBusy} onClick={()=>void endSession(true)} className="min-h-11 rounded-md bg-rose-700 px-4 text-sm font-semibold text-white disabled:opacity-40">Force close browser</button> : null}</div>
        {isTaskJob(job) && job?.capability_id !== 'quick-scrape' && !finishedTask && !verifiedTaskComplete ? <><p className="text-xs leading-5 text-slate-600">Record your assessment of this task. This does not change or verify the course result in the learning portal.</p><div className="flex flex-wrap gap-3"><button type="button" disabled={operationBusy} onClick={()=>void finishTask('completed')} className="min-h-11 rounded-md border border-slate-300 px-4 text-sm font-semibold text-slate-800 disabled:opacity-40">Mark complete</button><button type="button" disabled={operationBusy} onClick={()=>void finishTask('failed')} className="min-h-11 rounded-md border border-rose-300 px-4 text-sm font-semibold text-rose-800 disabled:opacity-40">Mark failed</button></div></> : null}
      </section> : null;
  const awaitingUpdate = queuedUpdateVersion && update?.needed && update.phaseVersion !== queuedUpdateVersion;
  const updateMessage = awaitingUpdate ? `Update v${queuedUpdateVersion} is queued. Waiting for the helper to report progress.` : updateNote;
  const showConnectionCard = !activity.paused && (Boolean(contextError) || replacingHelper || (!managed&&(view==='advanced'||readiness!=='connected')));

  return (
    <div className="operations-surface min-w-0 space-y-6">
      <Dialog.Root open={Boolean(replacement)} onOpenChange={open=>{if(!open)setReplacement(null);}}>
        <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/50"/>
          <Dialog.Content role="alertdialog" className="fixed left-1/2 top-1/2 z-50 w-[calc(100%_-_2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-xl bg-white p-6 shadow-xl">
            <Dialog.Title className="text-lg font-semibold">How did the current task finish?</Dialog.Title>
            <Dialog.Description className="text-sm text-slate-700">Choose its outcome to stop the current task and start a new one.</Dialog.Description>
            <div className="flex flex-wrap gap-3"><Action onClick={()=>setReplacement(null)}>Cancel</Action><Action primary onClick={()=>void startNewTask('completed')}>Successful</Action><Action onClick={()=>void startNewTask('failed')}>Failed</Action></div>
          </Dialog.Content></Dialog.Portal>
      </Dialog.Root>
      {shared.error?<p role="alert" className="text-sm text-rose-800">{shared.error}</p>:null}
      {!managed&&shared.draft.selectedCdpTarget&&!session?.tabs.some(tab=>tab.cdpTargetId===shared.draft.selectedCdpTarget)?<p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">A newly selected browser tab is waiting for the task list. The task list will update when the helper checks the open tabs.</p>:null}
      {shared.snapshot.manual?<p role="status" className="rounded-md border border-cyan-300 bg-cyan-50 p-4 text-sm font-semibold text-cyan-950">Manual browser control is reserved. Automation is paused on every device.</p>:shared.otherWorkflow?<p role="status" className="text-sm text-slate-700">Another device is preparing this task. Current jobs and questions update here automatically.</p>:null}
      <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-slate-300">
        <div role="tablist" aria-label="Operations mode" className="flex gap-5" onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'normal' : event.key === 'End' ? 'advanced' : view === 'normal' ? 'advanced' : 'normal';
          setView(next);
          event.currentTarget.querySelector<HTMLButtonElement>(`[id="${viewId}-${next}-tab"]`)?.focus();
        }}>
          {(['normal', 'advanced'] as const).map(mode => <button key={mode} type="button" role="tab" id={`${viewId}-${mode}-tab`} aria-controls={`${viewId}-${mode}-panel`} aria-selected={view === mode} tabIndex={view === mode ? 0 : -1} onClick={() => setView(mode)} className={`min-h-11 border-b-2 px-1 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700 ${view === mode ? 'border-cyan-700 text-cyan-900' : 'border-transparent text-slate-600 hover:text-slate-950'}`}>{mode === 'normal' ? 'Normal' : 'Advanced'}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {managed&&view==='normal'&&!lifecycleBusy&&!operationBusy&&helperReady&&(closed||readiness==='browser-unknown'||readiness==='browser-offline')?<Action primary disabled={Boolean(active)||busy} onClick={()=>void run('start-browser',{capabilityId:'start-browser'},true)}>Start browser</Action>:null}
          {canEndBrowser ? <button type="button" disabled={operationBusy} onClick={()=>void endSession(false)} className="min-h-11 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:border-cyan-700 disabled:opacity-40">End browser session</button> : null}
          {activity.ready && !activity.paused && !taskComplete && !foregroundActive && !guidedBusy ? <button type="button" disabled={activity.pending} aria-busy={activity.pending} onClick={() => void activity.pause()} className="min-h-11 rounded-md px-2 text-sm font-medium text-slate-700 hover:bg-white focus-visible:outline-2 focus-visible:outline-cyan-700">{activity.pending ? 'Pausing…' : 'Pause session'}</button> : null}
          <button type="button" disabled={operationBusy||lifecycleBusy} onClick={() => void startNewTask()} className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-slate-950 px-3 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-50"><Plus className="size-4" aria-hidden="true"/>New task</button>
        </div>
      </div>
      {!closed&&!lifecycleBusy&&!freshDraft&&context?.followup&&context.followup.jobId===(displayedJob?.id??context.latestTask?.id) ? <TaskFollowupBar helperId={props.helperId} value={context.followup} paused={activity.paused} onClosing={jobId=>{setClosingJobId(jobId);void load();}}/> : null}
      {taskComplete ? <section role="status" aria-live="polite" className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-emerald-300 bg-emerald-50 px-5 py-4 text-emerald-950"><div><h2 className="flex items-center gap-2 text-lg font-semibold"><Check className="size-5" aria-hidden="true"/>Task complete</h2><p className="mt-1 text-sm">{verifiedTaskComplete ? 'The task result has been verified. You can start your next task.' : 'You marked this task complete. You can start your next task.'}</p></div></section> : null}
      {showConnectionCard ? <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-5" aria-labelledby="connection-title">
        <div className="min-w-0 flex-1" aria-live="polite">
          <h2 id="connection-title" className="text-lg font-semibold text-slate-950">{managed&&viewerStatus?browserStageLabel[viewerStatus.stage]:replacingHelper ? 'Helper update in progress' : snapshotStale ? (refreshPending || backgroundRefresh ? 'Checking the browser again' : 'Browser check needed') : connectionCopy[readiness].title}</h2>
          {!managed&&<p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{replacingHelper ? 'The helper may disconnect while the installer replaces it. Wait for it to reconnect; your browser and course stay open.' : snapshotStale ? (refreshPending || backgroundRefresh ? 'Waiting for the helper to report current browser tabs.' : 'The previous tab snapshot is old. Check the browser before allowing another run.') : connectionCopy[readiness].detail}</p>}
          <p className="mt-2 text-xs text-slate-500">{lastChecked ? 'Connection updates automatically' : 'Checking connection'}{activity.paused ? ' · session paused' : backgroundRefresh ? ' · updating course tabs' : active ? ' · following the current run' : ' · tabs update while the browser is free'}</p>
          {session?.updated_at?<p className="mt-1 text-xs text-slate-500">Browser last checked {formatDisplayDate(session.updated_at)}</p>:null}
          {contextError ? <p className="mt-2 text-sm text-rose-800">{contextError}</p> : null}
          {active&&!backgroundRefresh ? <p className="mt-2 text-sm font-medium text-slate-700">Wait for the current job to finish before sending another operation.</p> : null}
        </div>
        {replacingHelper||managed&&(lifecycleBusy||closed) ? null : readiness === 'unavailable' ? <Action primary disabled={contextBusy} onClick={() => void load()}>{contextBusy ? 'Checking connection…' : 'Retry connection'}</Action>
          : readiness === 'helper-offline' ? <a href="/helper" className="rounded-md bg-slate-950 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800">Set up helper</a>
          : readiness === 'browser-offline' ? <Action primary disabled={!helperReady || busy || Boolean(active)} onClick={() => run('start-browser', { capabilityId: 'start-browser' }, true)}>Start browser</Action>
          : readiness === 'browser-unknown' ? <Action primary disabled={!helperReady || busy || Boolean(active)} onClick={() => run('start-browser', { capabilityId: 'start-browser' }, true)}>Start browser</Action>
          : snapshotStale ? <Action primary disabled={busy || active || refreshPending} onClick={()=>void refreshBrowser(true)}>{refreshPending ? 'Checking browser…' : 'Check browser now'}</Action> : null}
      </section> : null}
      {activity.pending ? <p role="status" aria-busy="true" className="text-sm text-slate-700">Updating session protection…</p> : null}
      {activity.paused ? <section role="status" className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 p-5 text-amber-950"><div><h2 className="font-semibold">Your session is paused</h2><p className="mt-1 max-w-2xl text-sm leading-6">Vitriol stops queuing steps and asks the helper to stop any current run. Your browser tabs, goal and conversation are kept. Resume when you are ready, then inspect the current page again.</p></div><button type="button" disabled={activity.pending} aria-busy={activity.pending} onClick={()=>void activity.resume()} className="min-h-11 rounded-md bg-slate-950 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-800">{activity.pending ? 'Resuming…' : 'Resume session'}</button></section>
        : activity.warning ? <section role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950"><p className="text-sm">Still there? Your session pauses in {Math.max(1,Math.ceil(activity.remainingMs/1000))} seconds without activity on this page.</p><button type="button" disabled={activity.pending} aria-busy={activity.pending} onClick={()=>void activity.resume()} className="min-h-11 rounded-md border border-amber-400 px-4 text-sm font-semibold">{activity.pending ? 'Resuming…' : 'Keep working'}</button></section> : null}
      {refreshError && !normalCourseVisible ? <p role="alert" className="text-sm text-rose-800">{refreshError}</p> : null}
      {taskRecordedHere && finishedTask && !normalCourseVisible && !foregroundActive && !awaitingQuestion && view === 'normal' ? <p role="status" className="text-sm text-slate-700">Marked {finishedTask.result} by you. Reconnect when you are ready for another task.</p> : null}
      {activity.error ? <p role="alert" className="text-sm text-rose-800">{activity.error} <button type="button" disabled={activity.pending} aria-busy={activity.pending} onClick={()=>void activity.check()} className="underline underline-offset-4">{activity.pending ? 'Reconnecting…' : 'Retry session connection'}</button></p> : null}
      {update && (update.needed || replacingHelper || update.error || (view === 'advanced' && update.progressLabel)) ? <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-950"><div><p>{update.progressLabel || `A helper update is available${update.latestVersion ? `: v${update.latestVersion}` : ''}.`}{update.phaseVersion ? ` · v${update.phaseVersion}` : ''}</p>{update.phaseUpdatedAt ? <p className="mt-1 text-xs">Last reported {formatDisplayDate(update.phaseUpdatedAt)}{replacingHelper && Date.now()-Date.parse(update.phaseUpdatedAt)>10*60_000 ? ' · Still waiting for a new report. Check that the helper is running; no completion has been confirmed.' : ''}</p> : null}{replacingHelper ? <p className="mt-1 text-xs">Course starts are paused while the helper is replaced. Your browser, goal and conversation are kept.</p> : null}{update.error ? <p className="mt-2">{update.error}</p> : null}</div>{update.needed ? <button type="button" disabled={operationBusy || guidedBusy || Boolean(active) || updateBusy || replacingHelper || Boolean(awaitingUpdate)} onClick={() => void requestHelperUpdate()} className="min-h-11 rounded-md bg-amber-900 px-4 py-2 font-semibold text-white disabled:opacity-40">{updateBusy ? 'Requesting update…' : replacingHelper ? 'Updating helper…' : 'Update helper'}</button> : null}{updateMessage ? <p className="w-full">{updateMessage}</p> : null}{showManualDownload || (update.error && update.mode === "queue") ? <a className="font-semibold underline" href={`/helper/download?asset=${update.installerAvailable ? "installer" : "archive"}`}>Download the installer</a> : null}</div> : null}
      {view === 'advanced' || !normalCourseVisible ? sessionActions : null}
      {!(managed&&(lifecycleBusy||closed||closingJobId||actionLabel==='Starting browser…'&&operationBusy||actionLabel==='Closing the VM browser…'&&operationBusy))&&(operationBusy || closingJobId || refreshPending || backgroundRefresh || (active && !guidedBusy && !isTaskJob(job)) || (freshDraft && Boolean(finishedTask?.stopping))) ? <div role="status" aria-live="polite" aria-busy="true" data-testid="operations-loading-footer" className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex min-h-8 items-center justify-center gap-2 border-t border-slate-200 bg-white/95 px-4 py-1.5 text-xs text-slate-600 shadow-sm backdrop-blur-sm lg:left-[250px]"><LoaderCircle className="size-3 shrink-0 animate-spin" aria-hidden="true"/><span>{operationBusy ? actionLabel : closingJobId ? 'Closing the course browser…' : freshDraft && (foregroundActive || guidedBusy) ? 'The helper is finishing the previous operation. You can prepare your next task now.' : refreshPending || backgroundRefresh ? 'Checking course browser tabs…' : job?.status === 'queued' ? 'Queued — waiting for the helper…' : 'Waiting for the current helper job…'}</span></div> : null}
      <div role="tabpanel" id={`${viewId}-normal-panel`} aria-labelledby={`${viewId}-normal-tab`} hidden={view !== 'normal'}>
      <div className={`grid min-w-0 items-start gap-4 ${normalCourseVisible ? 'xl:grid-cols-[minmax(20rem,0.65fr)_minmax(0,1.65fr)]' : ''}`}>
      <div className="min-w-0" hidden={!normalCourseVisible}><GuidedRunner shared={shared} key={newTask} freshTask={newTask > 0} preparing={freshDraft} taskHeading={taskHeading} sessionActions={view === 'normal' && normalCourseVisible ? sessionActions : null} courseCoverage={hasCourseTab && context?.courseCoverage?.length ? <CourseCoverage courses={context?.courseCoverage || []} /> : null} helperId={props.helperId} session={session} viewedTab={followsViewer?viewedTab:undefined} selectedTarget={guidedTarget} onSelect={setSelectedTarget}
        ready={guidedBrowserReady && protocolReady && !operationBusy && !guidedBusy && activity.ready && !activity.paused && !replacingHelper && !updateBusy && shared.ready && !shared.snapshot.manual && !shared.otherWorkflow} active={foregroundActive} refreshing={backgroundRefresh || refreshPending} onBusy={onGuidedBusy} onRefresh={load}
        suspended={replacingHelper || updateBusy || operationBusy || shared.snapshot.manual || shared.otherWorkflow} paused={activity.paused||!activity.ready} connection={readiness} onConnect={()=>void run('start-browser',{capabilityId:'start-browser'},true)} onRefreshTabs={()=>void refreshBrowser(true)} refreshError={refreshError} snapshotStale={snapshotStale}
        lastJob={displayedJob} lastOutput={output} outputJobId={outputJobId} taskReset={taskReset} finalized={Boolean(finishedTask) || verifiedTaskComplete} onStopControl={registerGuidedStop} onAwaitingQuestion={setAwaitingQuestion} onTaskStart={()=>{draftGeneration.current+=1;draftMode.current=true;setTaskRecordedHere(false);dismissedTask.current=finishedTask?.jobId ?? displayedJob?.id ?? context?.latestTask?.id ?? null;setJob(null);setOutput('');setOutputJobId('');setFinishedTask(null);contextRequest.current+=1;}} onJob={(next)=>{contextRequest.current+=1;if(isTaskJob(next))draftMode.current=false;setJob(current=>({...next,capability_id:next.capability_id ?? (current?.id===next.id ? current.capability_id : undefined)}));}} />
      </div>
      {(supportsRemoteHelper(context?.helper?.version)?<RemoteBrowserView onDiscover={()=>void refreshBrowser(true)} lifecycle={lifecycle} onStage={onViewerStage} helperId={props.helperId} canPopOut={supportsRemoteHelper(context?.helper?.version,55)} canCloseTab={supportsRemoteHelper(context?.helper?.version,64)} floating={browserFloating} onFloat={()=>setBrowserFloating(true)} onExpand={()=>setBrowserFloating(false)} onClose={()=>setBrowserFloating(false)} onViewedTab={setViewedTab} onTab={id=>{
        const match=session?.tabs.find(tab=>tab.cdpTargetId===id);
        shared.edit({selectedTarget:match?.targetId||'',selectedCdpTarget:id,chosenIntent:null});
      }} onManual={()=>void load()}/>:<section className="rounded-xl border border-slate-300 bg-white p-5"><h2 className="text-xl font-semibold">Update your helper to view the browser</h2><p className="mt-2 text-sm leading-6 text-slate-700">The live browser connection needs Vitriol Helper {REMOTE_HELPER_MIN_VERSION} or later.</p><a href="/helper" className="mt-4 inline-flex min-h-11 items-center font-semibold text-cyan-800 underline">Open helper status</a></section>)}
      </div>
      </div>
      {error ? <div role="alert" className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><AlertTriangle className="size-4" />{error}</div> : null}
      <div role="tabpanel" id={`${viewId}-advanced-panel`} aria-labelledby={`${viewId}-advanced-tab`} hidden={view !== 'advanced'}>
      <div className="space-y-6">
      {context?.helper?.platform==='linux'&&<VmPressurePanel sample={context.helper.vm_pressure}/>}
      {managed&&<section className="rounded-lg border bg-white p-4"><h2 className="font-semibold">VM browser lifecycle</h2><p>{viewerStatus?browserStageLabel[viewerStatus.stage]:'Checking the VM browser…'}</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 text-sm">
          {Object.entries({'Operation requested':lifecycle?.requestedAt,'Helper acknowledged':lifecycle?.acknowledgedAt,'First live image in this viewer':viewerStatus?.imageAt?new Date(viewerStatus.imageAt).toISOString():null,'Tabs discovered':lifecycle?.discoveredAt,'Closure confirmed':lifecycle?.confirmedClosed?lifecycle.finishedAt:null}).map(([name,time])=><div className="contents" key={name}><dt>{name}</dt><dd>{time?<time dateTime={time} title={time}>{new Date(time).toLocaleString('en-GB',{timeZone:'Europe/London',hour12:false})}</time>:'—'}</dd></div>)}
        </dl></section>}

      {job ? (
        <section className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-slate-200">
          <header className="flex items-center justify-between px-5 py-3">
            <span className="text-sm font-semibold">Job {job.id.slice(0, 8)} · {job.status}</span>
            {isRunningJob(job) && !finishedTask ? <button type="button" disabled={operationBusy} className="text-xs font-semibold" onClick={() => void request(`/api/jobs/${job.id}`, { method: 'DELETE' }, true)}>Cancel</button> : null}
          </header>
          <details className="border-t border-white/10"><summary className="cursor-pointer px-5 py-3 text-sm font-medium">Output and diagnostics</summary>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap p-5 font-mono text-xs text-slate-400">{output || (active ? 'Waiting for helper output…' : 'No text output was recorded for this job.')}</pre>
          {job.diagnosis ? <DiagnosisPanel diagnosis={job.diagnosis} /> : null}
          </details>
        </section>
      ) : null}
      {pollError ? <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{pollError} Status refresh will retry automatically.</p> : null}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <Panel className="min-w-0" title="Open tabs" meta={<button className="text-xs font-semibold text-cyan-800" disabled={!helperReady || busy || Boolean(active)} onClick={() => run('list-tabs', { capabilityId: 'list-tabs' }, true)}>Refresh</button>}>
          <div className="max-h-80 space-y-2 overflow-auto p-4">
            <p className="text-xs text-slate-500">Browser connection {session?.cdp_connected === true ? 'connected' : session?.cdp_connected === false ? 'offline' : 'not checked'} · revision {session?.revision ?? 'none'}</p>
            {(session?.tabs ?? []).map((tab) => (
              <button key={tab.targetId} type="button" disabled={busy || Boolean(active)} onClick={() => setSelectedTarget(tab.targetId)} className={`block w-full min-w-0 rounded-md border px-3 py-2 text-left ${selectedTarget === tab.targetId ? 'border-cyan-600 bg-cyan-50' : 'border-slate-200'}`}>
                <span className="block font-medium text-slate-950">{tab.title || 'Untitled tab'}</span>
                <span className="block truncate text-xs text-slate-500">{tab.url}</span>
              </button>
            ))}
            {!session?.tabs?.length ? <p className="text-sm text-slate-500">No tab snapshot yet. Refresh after the helper and Chrome are running.</p> : null}
          </div>
          <div className="flex flex-wrap gap-2 border-t border-slate-200 p-4">
            <Action disabled={!browserReady || !protocolReady || !targetInput || busy || Boolean(active)} onClick={() => targetInput && run('fit-tab', { capabilityId: 'fit-tab', target: targetInput }, false)}>Fit tab</Action>
            <Action disabled={!browserReady || !protocolReady || !targetInput || busy || Boolean(active)} onClick={() => targetInput && run('tab-inspect', { capabilityId: 'tab-inspect', target: targetInput }, true)}>Inspect</Action>
            <Action disabled={!browserReady || !targetInput || busy || Boolean(active)} onClick={() => targetInput && run('learn-capture', { capabilityId: 'learn-capture', target: targetInput }, true)}>Capture</Action>
          </div>
          <details className="border-t border-slate-200 p-4">
            <summary className="cursor-pointer text-sm font-medium text-slate-700">Browser connection tools</summary>
            <div className="mt-3 flex flex-wrap gap-2">
              <Action disabled={!helperReady || !protocolReady || busy || Boolean(active)} onClick={() => run('cdp-check', { capabilityId: 'cdp-check' }, true)}>Check browser connection</Action>
              {browserReady ? <Action disabled={!helperReady || busy || Boolean(active)} onClick={() => run('start-browser', { capabilityId: 'start-browser' }, true)}>Reconnect browser</Action> : null}
            </div>
          </details>
        </Panel>
        <Panel className="min-w-0" title="Launch URL">
          <form className="min-w-0 space-y-3 p-4" onSubmit={(event) => {
            event.preventDefault();
            if (!browserReady || !protocolReady || busy || active) return;
            if (!isWebUrl(url)) { setError('Enter a valid http:// or https:// URL.'); return; }
            void run('open-url', { capabilityId: 'open-url', url: url.trim() }, false);
          }}>
            {openUrlFields('launch-url')}
            {!browserReady ? <p className="text-sm text-slate-600">Connect the browser before opening a URL.</p> : !protocolReady ? <p className="text-sm text-slate-600">Update the helper to enable URL controls.</p> : null}
            <div className="max-h-48 space-y-2 overflow-auto">
              {(context?.recentUrls ?? []).map((item) => (
                <div key={item.url} className="flex items-center justify-between gap-3 text-sm">
                  <button type="button" disabled={!browserReady || !protocolReady || busy || Boolean(active) || !isWebUrl(item.url)} className="min-w-0 flex-1 truncate text-left text-cyan-800 disabled:text-slate-500 disabled:opacity-60" onClick={() => { setUrl(item.url); void run('open-url', { capabilityId: 'open-url', url: item.url }, false); }}>{item.title || item.url}</button>
                  <button type="button" className="text-xs text-slate-500" disabled={busy || Boolean(active) || Boolean(contextError)} onClick={() => void request('/api/operations/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'forget-url', helperId: props.helperId, url: item.url }) })}>Forget</button>
                </div>
              ))}
            </div>
          </form>
        </Panel>
      </div>

      <Panel title={session?.roster?.certTitle || session?.roster?.classTitle || 'Course roster'} meta={<button className="text-xs font-semibold text-cyan-800" disabled={!browserReady || busy || Boolean(active)} onClick={() => {setPreviewTarget(''); void run('cert-status', { capabilityId: 'cert-status', ...(targetInput ? { target: targetInput } : {}) }, true);}}>Read roster</button>}>
        <div className="space-y-2 p-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedTitles.length === runnable.length && runnable.length > 0} onChange={(event) => setSelectedTitles(event.target.checked ? runnable.map((item) => item.title) : [])} /> Select all runnable</label>
          {rosterItems.map((item) => (
            <label key={item.title} className="flex items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2 text-sm">
              <span className="flex items-center gap-2"><input type="checkbox" disabled={item.isBlocked} checked={selectedTitles.includes(item.title)} onChange={(event) => setSelectedTitles((current) => event.target.checked ? [...current, item.title] : current.filter((title) => title !== item.title))} />{item.title}</span>
              <span className="text-xs text-slate-500">{previewReady ? rosterPreviewStatus(item) : item.isBlocked ? item.blockedReason || 'Blocked' : item.status}</span>
            </label>
          ))}
          {context?.vmOnly && <div className="space-y-3">
            {lastBatchResult && <p role="status" className="text-sm text-slate-700">
              {lastBatchResult.completed} of {lastBatchResult.total} selected items verified.
              {lastBatchResult.blocked ? ` Paused at ${lastBatchResult.blocked}.` : ''}
            </p>}
            {previewReady && <p role="status" className="text-sm text-slate-600">Dry run. Review the current roster above before choosing any items to queue.</p>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={allowBatchAssessment} onChange={event=>setAllowBatchAssessment(event.target.checked)} /> Allow assessment actions for this batch</label>
            <div className="flex flex-wrap gap-2">
              <Action disabled={!browserReady || !targetInput || busy || Boolean(active)} onClick={() => {if(selected && targetInput){setPreviewTarget(selected.targetId);void run('cert-status',{capabilityId:'cert-status',target:targetInput},true);}}}>Dry run</Action>
              {courseItems.length > 0 && <Action disabled={!browserReady || !rosterCurrent || !courseItems.some(row=>selectedTitles.includes(row.title)) || busy || Boolean(active)} onClick={() => runRosterBatch('certification', courseItems.filter(row=>selectedTitles.includes(row.title)).map(row=>row.title))}>Complete selected</Action>}
              {activityItems.length > 0 && <Action disabled={!browserReady || !rosterCurrent || !activityItems.some(row=>selectedTitles.includes(row.title)) || busy || Boolean(active)} onClick={() => runRosterBatch('class',activityItems.filter(row=>selectedTitles.includes(row.title)).map(row=>row.title))}>Complete class activities</Action>}
              {savedBatch && canResumeBatch && <Action disabled={!browserReady || !rosterCurrent || busy || Boolean(active)} onClick={() => runRosterBatch(savedBatch.kind,savedBatch.titles,true)}>Resume selected items</Action>}
            </div>
          </div>}
          {!rosterItems.length ? <p className="text-sm text-slate-500">No roster snapshot yet.</p> : null}
          {activityItems.filter((item) => !rosterItems.some((row) => row.title === item.title)).map((item) => (
            <label key={`activity-${item.title}`} className="flex items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2 text-sm">
              <span className="flex items-center gap-2"><input type="checkbox" disabled={item.isBlocked} checked={selectedTitles.includes(item.title)} onChange={(event) => setSelectedTitles((current) => event.target.checked ? [...current, item.title] : current.filter((title) => title !== item.title))} />{item.title}</span>
              <span className="text-xs text-slate-500">Activity · {item.isBlocked ? item.blockedReason || 'Blocked' : item.status}</span>
            </label>
          ))}
          {!context?.vmOnly && <div className="flex flex-wrap gap-2">
            <Action disabled={!browserReady || !selectedTitles.length || busy || Boolean(active)} onClick={() => run('cert-batch', { capabilityId: 'cert-batch', titles: selectedTitles }, false)}>Complete selected</Action>
            <Action disabled={!browserReady || busy || Boolean(active)} onClick={() => run('cert-dry-run', { capabilityId: 'cert-dry-run' }, true)}>Dry-run</Action>
            <Action disabled={!browserReady || !protocolReady || !selected || !activityItems.some((item) => selectedTitles.includes(item.title) && !item.isBlocked) || busy || Boolean(active)} onClick={() => targetInput && run('class-batch', { capabilityId: 'class-batch', target: targetInput, titles: selectedTitles.filter((title) => activityItems.some((item) => item.title === title && !item.isBlocked)) }, false)}>Complete class activities</Action>
          </div>}
        </div>
      </Panel>

      <Panel title="Auto-detect" meta={<button className="text-xs font-semibold text-cyan-800" disabled={!helperReady || !protocolReady || busy || Boolean(active)} onClick={() => run('detect', { capabilityId: 'detect', ...(targetInput ? { target: targetInput } : {}) }, true)}>Detect</button>}>
        <DetectionPanel
          detection={session?.detection}
          vmOnly={context?.vmOnly}
          targetInput={targetInput}
          learnerEnabled={context?.learnerEnabled === true}
          disabled={!helperReady || !protocolReady || busy || Boolean(active)}
          onRun={run}
        />
      </Panel>
      {(context?.captures ?? []).length ? (
        <details className="rounded-lg border border-slate-200 bg-white"><summary className="cursor-pointer p-4 text-sm font-semibold text-slate-700">Recent captures</summary>
          <div className="space-y-2 p-4 text-sm">
            {context?.captures?.map((capture) => <p key={capture.id}>{capture.title} · {capture.fingerprint || 'no fingerprint'}</p>)}
          </div>
        </details>
      ) : null}

      <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 pt-5">
        {!managed&&<button type="button" disabled={!helperReady || !protocolReady || busy || Boolean(active)} onClick={() => run('close-browser', { capabilityId: 'close-browser' }, false)} className="rounded-md border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-40">Close browser</button>}
      </div>


      </div></div>
      </div>

    </div>
  );
}

function downloadNote(version: string | null, installerAvailable: boolean, jobActive: boolean): string {
  const label = version ? `v${version}` : 'the latest helper';
  const wait = jobActive ? ' Wait until the current job finishes before closing the helper.' : '';
  if (installerAvailable) {
    return `${label} is downloading. Close the Vitriol Helper window, run the installer, then start Vitriol Helper again. Pairing stays on this PC. If SmartScreen appears, choose More info, then Run anyway.${wait}`;
  }
  return `${label} is downloading. Close the Vitriol Helper window, extract the ZIP, run the MSI, then start Vitriol Helper again. Pairing stays on this PC.${wait}`;
}

function DetectionPanel(props: {
  detection?: DetectionSnapshot | null;
  vmOnly?: boolean;
  targetInput?: Record<string, unknown>;
  learnerEnabled: boolean;
  disabled: boolean;
  onRun: (capabilityId: string, input: Record<string, unknown>, confirm: boolean) => Promise<void>;
}) {
  const detected = props.detection?.detected;
  const manualOnly = detected === 'server-assessment';
  const learnOffered = ['unknown', 'document-wbt', 'none', 'csod-curriculum', 'csod-learning'].includes(detected || '');
  const actionFor: Record<string, string> = {
    'scorm-player': 'scorm-complete',
    container: 'container-batch',
    'slickquiz-exam': 'slickquiz-solve',
    'csod-curriculum': 'learn-capture',
    'csod-learning': 'learn-capture',
  };
  const recommended = manualOnly ? 'learn-capture' : actionFor[detected || ''];
  const available = recommended && (!props.vmOnly || recommended === 'learn-capture');
  return (
    <div className="space-y-3 p-4 text-sm text-slate-700">
      <p>{props.detection?.detail || detected || 'No detection snapshot yet.'}</p>
      {manualOnly ? <p className="text-amber-800">This is a timed server assessment. Capture it for review; do not submit an attempt automatically.</p> : null}
      {(props.detection?.evidence ?? []).slice(0, 6).map((item) => <p key={item} className="text-slate-500">{item}</p>)}
      {available && props.detection?.action?.label ? <p className="font-medium text-slate-950">Recommended: {props.detection.action.label}</p> : null}
      {available && recommended && props.targetInput ? (
        <Action disabled={props.disabled} onClick={() => props.onRun(recommended, { capabilityId: recommended, target: props.targetInput }, recommended === 'learn-capture')}>
          {manualOnly ? 'Capture assessment' : props.detection?.action?.label || 'Run detected action'}
        </Action>
      ) : null}
      <Action
        disabled={props.disabled || !props.learnerEnabled || !learnOffered || !props.targetInput}
        onClick={() => props.targetInput && props.onRun('quiz-learn', { capabilityId: 'quiz-learn', mode: 'read', target: props.targetInput }, false)}
      >
        Read course material
      </Action>
      {!props.learnerEnabled ? <p><a href="/settings" className="font-semibold text-cyan-800 underline">Connect your AI provider in Settings</a> to enable guided learning.</p> : null}
      {manualOnly ? <p>Learn quiz does not run on a server-scored assessment.</p> : null}
    </div>
  );
}

function Action(props: { children: ReactNode; disabled?: boolean; onClick?: () => void; type?: 'button' | 'submit'; primary?: boolean }) {
  return (
    <button type={props.type ?? "button"} disabled={props.disabled} onClick={props.onClick} className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-700 disabled:cursor-not-allowed disabled:opacity-40 ${props.primary ? "bg-slate-950 text-white hover:bg-cyan-800" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"}`}>
      <Play className="size-3.5" />{props.children}
    </button>
  );
}

function DiagnosisPanel(props: { diagnosis: Diagnosis }) {
  return (
    <div className="border-t border-white/10 p-5 text-sm">
      <p className="font-semibold text-amber-200">{props.diagnosis.likelyCause?.label || props.diagnosis.title}</p>
      <p className="mt-2 text-slate-400">{props.diagnosis.likelyCause?.explanation}</p>
      <p className="mt-2 text-slate-300">{props.diagnosis.likelyCause?.recommendation}</p>
      <p className="mt-2 flex items-center gap-2 text-emerald-300"><Check className="size-4" />{Math.round((props.diagnosis.likelyCause?.confidence || 0) * 100)}% confidence</p>
    </div>
  );
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.name !== 'TypeError' ? cause.message : fallback;
}

const connectionCopy = {
  loading: { title: 'Checking connection…', detail: 'Checking the paired helper and its latest browser snapshot. Browser controls will be available once the connection is confirmed.' },
  unavailable: { title: 'Connection status unavailable', detail: 'The latest status could not be loaded. Retry the connection check before sending browser operations.' },
  'helper-offline': { title: 'Helper offline', detail: 'Open the Helper page to check its connection.' },
  'browser-unknown': { title: 'Helper online · browser not checked', detail: 'Start the browser to connect it, then refresh the tabs. If the browser is already running, refresh the tabs now.' },
  'browser-offline': { title: 'Helper online · browser disconnected', detail: 'The latest snapshot reports no browser connection. Start the browser, then refresh the tabs once the job finishes.' },
  connected: { title: 'Browser connected', detail: 'The helper and browser are connected. Choose a tab or open a website to continue.' },
};
