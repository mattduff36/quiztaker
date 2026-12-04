import { REMOTE_LEASE_MS, validRemotePublicKey, validSealedRemote, type SealedRemote } from '@quiztaker/core/remote';
import { queryRows, withTransaction, type SqlQuery } from '@/lib/db';
import { operatorActivity } from '@/lib/operator-activity';
import { isOperationalHelper, vmHelperId } from '@/lib/helper-policy';
const relayDatabase={transaction:withTransaction,pause:(userId:string,helperId:string)=>operatorActivity(userId,helperId,'pause')};

export interface RemoteRow {
  id: string; helper_id: string; client_id: string; viewer_key: string; helper_key: string | null;
  ready: boolean; frame: SealedRemote | null; frame_seq: number; command: (SealedRemote & {viewOnly?:boolean}) | null;
  command_seq: number; acknowledged_seq: number; status: string; expires_at: string;
}
// Only a verified close is authoritative. A missed heartbeat or capture failure is transient.
export const browserClosedSql = `case when h.browser_change_token='offline' and not exists (
  select 1 from browser_sessions b where b.user_id=h.user_id and b.helper_id=h.id
    and b.closed_at is null and b.cdp_connected
) then coalesce((
  select j.capability_id='close-browser' and j.result->'result'->>'closed'='true'
  from jobs j where j.user_id=h.user_id and j.helper_id=h.id and j.status='completed'
    and j.capability_id in ('start-browser','close-browser')
  order by j.created_at desc limit 1
), false) else false end`;
// The command and the current inventory are read in one database snapshot.
export const browserLifecycleSql = `(select jsonb_build_object(
  'id',j.id,'operation',j.capability_id,'status',j.status,'requestedAt',j.created_at,
  'acknowledgedAt',coalesce((select e.occurred_at from job_events e where e.job_id=j.id and e.user_id=j.user_id and e.event='accepted' order by e.sequence limit 1),j.started_at),'finishedAt',j.finished_at,
  'confirmedClosed',j.capability_id='close-browser' and j.status='completed' and coalesce(j.result->'result'->>'closed'='true',false) and h.browser_change_token='offline' and not coalesce(b.cdp_connected,false),
  'connected',coalesce(h.browser_change_token<>'offline' and b.cdp_connected,false),
  'discoveredAt',case when b.updated_at>=j.created_at and jsonb_array_length(b.tabs)>0 and b.cdp_connected then coalesce((
    select t.finished_at from jobs t where t.user_id=h.user_id and t.helper_id=h.id and t.status='completed'
      and t.created_at>=j.created_at and t.capability_id in ('list-tabs','start-browser')
      and jsonb_typeof(t.result->'result'->'browserSession'->'tabs')='array'
      and t.result->'result'->'browserSession'->'tabs' <> '[]'::jsonb
    order by t.created_at,t.id limit 1),case when h.browser_change_token is null or b.browser_change_token=h.browser_change_token then b.updated_at end) end)
  from jobs j left join lateral (select updated_at,tabs,cdp_connected,browser_change_token from browser_sessions where user_id=h.user_id and helper_id=h.id and closed_at is null order by updated_at desc limit 1) b on true
  where j.user_id=h.user_id and j.helper_id=h.id and j.capability_id in ('start-browser','close-browser') order by j.created_at desc,j.id desc limit 1)`;
async function ownHelper(sql: SqlQuery, userId: string, helperId: string, readBrowserState=false) {
  if (!isOperationalHelper(helperId)) throw new Error('Choose the active VM helper.');
  const [helper] = await sql<{ remote_session_id: string | null; remote_lease_until: string | null; browser_closed:boolean;browser_lifecycle?:import('./browser-lifecycle').BrowserLifecycle }>(
    `select remote_session_id,remote_lease_until,${readBrowserState?browserClosedSql:'false'} as browser_closed,${readBrowserState?browserLifecycleSql:'null'} as browser_lifecycle from helpers h where id=$1 and user_id=$2 and revoked_at is null for update of h`, [helperId,userId]);
  if (!helper) throw new Error('Helper not found');
  return helper;
}
async function prune(sql: SqlQuery, helperId: string, userId: string) {
  await sql('delete from remote_sessions where helper_id=$1 and user_id=$2 and expires_at<=now()', [helperId,userId]);
  await sql(`update remote_sessions set frame=null where helper_id=$1 and user_id=$2 and (frame->>'expiresAt')::bigint <= extract(epoch from clock_timestamp())*1000`, [helperId,userId]);
  await sql(`update remote_sessions set command=null where helper_id=$1 and user_id=$2 and (command->>'expiresAt')::bigint <= extract(epoch from clock_timestamp())*1000`, [helperId,userId]);
}
export async function remoteViewer(userId: string, input: {
  helperId: string; clientId: string; sessionId: string; action: 'open'|'poll'|'keepalive'|'close'|'control'|'release'|'input'|'view-tab';
  publicKey?: string; command?: SealedRemote;
},deps=relayDatabase) {
  const shared = vmHelperId() === input.helperId;
  // Use the ordinary cancellation path before reserving control. Never call it while holding helpers.
  if (shared && input.action === 'close') {
    // A shared viewer owns only its encrypted endpoint. The VM and the
    // running automation job outlive any individual Chrome tab.
    return deps.transaction(async sql => {
      await sql('delete from remote_sessions where id=$1 and client_id=$2 and user_id=$3 and helper_id=$4',
        [input.sessionId,input.clientId,userId,input.helperId]);
      return {closed:true,manual:false};
    });
  }
  if (input.action === 'control' && !shared) {
    await deps.transaction(async sql=>{
      await ownHelper(sql,userId,input.helperId);
      const [owned]=await sql('select id from remote_sessions where id=$1 and user_id=$2 and helper_id=$3 and client_id=$4 and expires_at>now()',
        [input.sessionId,userId,input.helperId,input.clientId]);
      if(!owned)throw new Error('Browser viewer expired. Reconnect.');
    });
    await deps.pause(userId,input.helperId);
  }
  return deps.transaction(async sql => {
    const helper = await ownHelper(sql,userId,input.helperId,true);
    await prune(sql,input.helperId,userId);
    if (input.action === 'open') {
      if (!validRemotePublicKey(input.publicKey)) throw new Error('Invalid viewer key');
      const [{count}] = await sql<{count:string}>('select count(*) from remote_sessions where helper_id=$1 and user_id=$2',[input.helperId,userId]);
      if (Number(count)>=4) throw new Error('Too many browser viewers. Close another viewer first.');
      // Reopening is explicit: a lost endpoint key never reuses a previous crypto session.
      await sql('delete from remote_sessions where helper_id=$1 and user_id=$2 and client_id=$3',[input.helperId,userId,input.clientId]);
      await sql(`insert into remote_sessions(id,user_id,helper_id,client_id,viewer_key,expires_at)
        values($1,$2,$3,$4,$5,now()+interval '15 seconds')`,[input.sessionId,userId,input.helperId,input.clientId,input.publicKey]);
    }
    const [session] = await sql<RemoteRow>('select * from remote_sessions where id=$1 and user_id=$2 and helper_id=$3 and client_id=$4 for update',
      [input.sessionId,userId,input.helperId,input.clientId]);
    if (!session && input.action==='close') return {closed:true,manual:false};
    if (!session) throw new Error('Browser viewer expired. Reconnect.');
    const leaseLive = Boolean(helper.remote_lease_until && new Date(helper.remote_lease_until).getTime()>Date.now());
    const mine = helper.remote_session_id === session.id && leaseLive;
    if (input.action === 'close' || input.action === 'release') {
      // Keep the admission barrier until the helper acknowledges it is idle (or
      // the bounded lease expires); release cannot race an in-flight input.
      await sql(`update helpers set remote_session_id=null where id=$1 and user_id=$2 and remote_session_id=$3`,[input.helperId,userId,session.id]);
      await sql('update remote_sessions set ready=false,command=null where id=$1 and user_id=$2',[session.id,userId]);
      if(input.action==='close') await sql('delete from remote_sessions where id=$1 and user_id=$2',[session.id,userId]);
      return {closed:input.action==='close',manual:false,controlBlocked:leaseLive};
    }
    if (input.action === 'control' && !shared) {
      if (leaseLive && !mine) throw new Error('Another device has manual control.');
      await sql(`update helpers set remote_session_id=$3,remote_lease_until=now()+($4::int*interval '1 millisecond') where id=$1 and user_id=$2`,
        [input.helperId,userId,session.id,REMOTE_LEASE_MS]);
      await sql(`update remote_sessions set ready=false,status='Stopping automation before manual control' where id=$1 and user_id=$2`,[session.id,userId]);
      session.ready=false;
    } else if (mine && !shared) {
      await sql(`update helpers set remote_lease_until=now()+($3::int*interval '1 millisecond') where id=$1 and user_id=$2`,[input.helperId,userId,REMOTE_LEASE_MS]);
    }
    await sql(`update remote_sessions set expires_at=now()+interval '15 seconds' where id=$1 and user_id=$2`,[session.id,userId]);
    if(input.action==='input'||input.action==='view-tab') {
      if(helper.browser_closed)throw new Error('The VM browser is closed.');
      if(input.action==='input'&&((!shared && !mine) || !session.ready)) throw new Error('Manual control is not ready.');
      if(!validSealedRemote(input.command,Date.now(),8_000) || input.command.ciphertext.length>40_000) throw new Error('Invalid or expired input');
      if(input.command.seq<=Number(session.command_seq)) {
        if(input.command.seq===Number(session.command_seq)) return {accepted:true,duplicate:true};
        throw new Error('Input sequence replayed');
      }
      if(session.command) throw new Error('Waiting for the previous input. Refresh the browser image.');
      await sql(`update remote_sessions set command=$3::jsonb,command_seq=$4 where id=$1 and user_id=$2`,
        [session.id,userId,JSON.stringify({...input.command,...(input.action==='view-tab'?{viewOnly:true}:{})}),input.command.seq]);
      return {accepted:true};
    }
    return {sessionId:session.id,helperKey:session.helper_key,browserClosed:helper.browser_closed===true,lifecycle:helper.browser_lifecycle,frame:helper.browser_closed||input.action==='keepalive'?null:session.frame,acknowledgedSeq:Number(session.acknowledged_seq),
      shared, manual:!helper.browser_closed && (shared || mine) && session.ready, reserved:!shared && (mine || input.action==='control'),controlBlocked:!shared && leaseLive&&!mine,status:session.status};
  });
}
export async function remoteHelper(userId:string,helperId:string,input:{
  idle:boolean; updates:Array<{sessionId:string;publicKey:string;frame?:SealedRemote;ack?:number;status?:string}>;
},deps=relayDatabase) {
  return deps.transaction(async sql=>{
    const helper=await ownHelper(sql,userId,helperId);
    await prune(sql,helperId,userId);
    const sessions=await sql<RemoteRow>('select * from remote_sessions where helper_id=$1 and user_id=$2 order by id for update',[helperId,userId]);
    const leaseLive=Boolean(helper.remote_lease_until && new Date(helper.remote_lease_until).getTime()>Date.now());
    const shared = vmHelperId() === helperId;
    const [active]=await sql(`select id from jobs where helper_id=$1 and user_id=$2 and status in ('dispatched','running') limit 1`,[helperId,userId]);
    const idle=input.idle && !active;
    if(leaseLive && !helper.remote_session_id && idle) {
      await sql('update helpers set remote_lease_until=null where id=$1 and user_id=$2',[helperId,userId]);
    }
    for(const update of input.updates) {
      const session=sessions.find(s=>s.id===update.sessionId);
      if(!session) continue;
      if(!validRemotePublicKey(update.publicKey)) throw new Error('Invalid helper key');
      if(session.helper_key && session.helper_key!==update.publicKey) throw new Error('Endpoint key changed. Reconnect the viewer.');
      const frame=update.frame;
      if(frame && (!validSealedRemote(frame) || frame.seq<=Number(session.frame_seq))) throw new Error('Invalid frame sequence');
      if(update.ack!==undefined && (!Number.isSafeInteger(update.ack)||update.ack<Number(session.acknowledged_seq)||update.ack>Number(session.command_seq))) throw new Error('Invalid input acknowledgement');
      await sql(`update remote_sessions set helper_key=$3,frame=coalesce($4::jsonb,frame),
        frame_seq=coalesce($5,frame_seq),acknowledged_seq=coalesce($6,acknowledged_seq),status=$7 where id=$1 and user_id=$2`,
        [session.id,userId,update.publicKey,frame?JSON.stringify(frame):null,frame?.seq??null,update.ack??null,update.status||'Connected']);
    }
    const result=[];
    for(const session of sessions) {
      const reserved=leaseLive && helper.remote_session_id===session.id;
      const ready=shared || (reserved && idle);
      await sql('update remote_sessions set ready=$3 where id=$1 and user_id=$2',[session.id,userId,ready]);
      // Consume before delivery: a lost response may lose an input but can never replay it.
      const command=ready||session.command?.viewOnly===true?session.command:null;
      if(command) await sql('update remote_sessions set command=null where id=$1 and user_id=$2',[session.id,userId]);
      result.push({sessionId:session.id,clientId:session.client_id,viewerKey:session.viewer_key,shared,reserved:!shared && reserved,manual:ready,command,
        leaseUntil:shared?new Date(session.expires_at).getTime():reserved?new Date(helper.remote_lease_until!).getTime():0});
    }
    // Older VM helpers require this per-exchange permission bit to deliver an input.
    // A zero automation lease allows job polling to continue between commands.
    const deliveringSharedInput=shared && result.some(session=>session.command && !session.command.viewOnly);
    return {sessions:result,manualReserved:shared?deliveringSharedInput:leaseLive,
      leaseUntil:!shared&&leaseLive?new Date(helper.remote_lease_until!).getTime():0};
  });
}
export async function remoteControlStatus(userId:string,helperId:string) {
  const [row]=await queryRows<{manual:boolean}>(`select (remote_lease_until>now()) as manual from helpers where id=$1 and user_id=$2 and revoked_at is null`,[helperId,userId]);
  return row?.manual===true;
}
