import { vmHelperId } from '@/lib/helper-policy';
import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { queryOne } from '@/lib/db';
import { readPublicLlmConnection } from '@/lib/llm-provider';
import type { ServiceStatusSnapshot } from '@/lib/service-status';
import { MAINTENANCE_CAPABILITIES } from '@/lib/task-completion';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

/** Read presence without queuing probes, recovering jobs or renewing operator activity. */
export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
    const [presence, assistant] = await Promise.all([
      queryOne<{ is_online: boolean; last_seen_at: string | null; browser_change_token:string|null; cdp_connected: boolean | null; browser_checked_at: string | null; task_active: boolean; learner_working: boolean }>(
        `select h.is_online, h.last_seen_at, live.browser_change_token,b.cdp_connected, b.updated_at as browser_checked_at,
          coalesce(t.status in ('queued','dispatched','running','awaiting-input'),false) as task_active,
          coalesce(h.status='busy' and a.status='running' and a.capability_id='quiz-learn',false) as learner_working
         from helper_presence h
         join helpers live on live.id=h.id and live.user_id=h.user_id
         left join lateral (
           select cdp_connected, updated_at from browser_sessions
           where user_id = $1 and helper_id = h.id and closed_at is null
           order by updated_at desc limit 1
         ) b on true
         left join jobs a on a.id=h.active_job_id and a.user_id=$1 and a.helper_id=h.id
         left join lateral (
           select status from jobs where user_id=$1 and helper_id=h.id
           and not(capability_id=any($2::text[]))
           order by created_at desc,id desc limit 1
         ) t on true
         where h.user_id = $1 and h.revoked_at is null and ($3::text is null or h.id::text = $3)
         order by (h.is_online is true) desc, (live.platform = 'linux') desc,
                  h.last_seen_at desc nulls last limit 1`, [user.id, MAINTENANCE_CAPABILITIES, vmHelperId()]),
      readPublicLlmConnection(user.id),
    ]);
    const snapshot: ServiceStatusSnapshot = {
      checkedAt: new Date().toISOString(),
      helper: presence ? { online: presence.is_online === true, lastSeenAt: presence.last_seen_at } : null,
      browser: presence?.browser_change_token ? {connected:presence.browser_change_token!=='offline',checkedAt:presence.last_seen_at}
        : presence?.cdp_connected != null ? { connected: presence.cdp_connected === true, checkedAt: presence.browser_checked_at } : null,
      assistant: { ready: assistant.ready, source: assistant.source, provider: assistant.provider },
      activity: { session: presence?.is_online === true && presence?.cdp_connected === true, task: presence?.task_active === true,
        learnerWorking: presence?.learner_working === true },
    };
    return NextResponse.json(snapshot, { headers });
  } catch {
    return NextResponse.json({ error: 'Service status is unavailable.' }, { status: 503, headers });
  }
}
