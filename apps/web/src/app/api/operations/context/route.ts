import {browserLifecycleSql} from '@/lib/remote-relay';
import { vmHelperId } from '@/lib/helper-policy';
import {readTaskFollowup} from '@/lib/task-followup';
import { NextResponse } from 'next/server';
import { capabilityManifest } from '@quiztaker/core';
import { getAuthenticatedUser } from '@/lib/auth';
import { queryOne, queryRows } from '@/lib/db';
import { describeHelperUpdate } from '@/lib/helper-update';
import { readPublicLlmConnection } from '@/lib/llm-provider';
import { parityEnabled } from '@/lib/parity';
import { getLatestHelperRelease } from '@/lib/releases';
import { readRelevantJob, recoverHelperJobs } from '@/lib/job-recovery';
import { enforceOperatorIdle, readOperatorActivity } from '@/lib/operator-activity';
import { readCourseCoverage } from '@/lib/course-coverage';
import { readLatestTask } from '@/lib/task-completion';

export const dynamic = 'force-dynamic';

async function learnerStatus(userId: string) {
  const connection = await readPublicLlmConnection(userId);
  return {
    learnerEnabled: connection.ready,
    llmConnection: {
      source: connection.source,
      ready: connection.ready,
      provider: connection.provider,
      model: connection.model,
    },
  };
}

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const helper = await queryOne<Record<string, unknown>>(
    `select ${browserLifecycleSql} as browser_lifecycle, presence.id, presence.device_name, presence.version, presence.is_online, presence.status,
            h.protocol_version, h.supported_capabilities,h.browser_change_token,h.last_seen_at,h.vm_pressure,h.platform,
            h.supports_self_update, h.update_requested_version, h.update_error,
            h.update_phase, h.update_phase_version, h.update_phase_updated_at
     from helper_presence presence
     join helpers h on h.id = presence.id
     where presence.user_id = $1 and presence.revoked_at is null and ($2::text is null or presence.id::text = $2)
     order by (presence.is_online is true) desc,
              (h.platform = 'linux') desc, presence.last_seen_at desc nulls last
     limit 1`,
    [user.id, vmHelperId()],
  );
  const llm = await learnerStatus(user.id);
  if (!helper) {
    return NextResponse.json({
      helper: null,
      parityEnabled: parityEnabled(),
      ...llm,
      capabilities: capabilityManifest(),
    });
  }
  const helperId = String(helper.id);
  await enforceOperatorIdle(user.id,helperId);
  await recoverHelperJobs(user.id, helperId);
  const [session, recentUrls, activeJob, captures, activity, latestTask, latestBatch] = await Promise.all([
    queryOne(
      `select id, revision, cdp_connected, tabs, roster, detection, updated_at,browser_change_token
       from browser_sessions
       where user_id = $1 and helper_id = $2 and closed_at is null
       order by updated_at desc limit 1`,
      [user.id, helperId],
    ),
    queryRows(
      `select url, title, seen_count, last_seen_at
       from recent_urls
       where user_id = $1 and forgotten_at is null
       order by last_seen_at desc limit 40`,
      [user.id],
    ),
    readRelevantJob(user.id, helperId),
    queryRows(
      `select id, title, fingerprint, captured_at
       from learning_captures
       where user_id = $1
       order by captured_at desc limit 8`,
      [user.id],
    ),
    readOperatorActivity(user.id,helperId),
    readLatestTask(user.id,helperId),
    vmHelperId() ? queryOne(
      `select id, status, input, result from jobs where user_id=$1 and helper_id=$2
       and capability_id='quiz-learn' and input ? 'batch' order by created_at desc, id desc limit 1`,
      [user.id,helperId],
    ) : null,
  ]);
  const release = vmHelperId() ? null : await getLatestHelperRelease().catch(() => null);
  const helperUpdate = describeHelperUpdate({
    currentVersion: String(helper.version ?? '0.0.0'),
    protocolVersion: Number(helper.protocol_version ?? 1),
    supportsSelfUpdate: helper.supports_self_update === true,
    requestedVersion: typeof helper.update_requested_version === 'string' ? helper.update_requested_version : null,
    error: typeof helper.update_error === 'string' ? helper.update_error : null,
    phase: typeof helper.update_phase === 'string' ? helper.update_phase : null,
    phaseVersion: typeof helper.update_phase_version === 'string' ? helper.update_phase_version : null,
    phaseUpdatedAt: helper.update_phase_updated_at as string | Date | null,
    release,
  });
  return NextResponse.json({
    helper,
    vmOnly: Boolean(vmHelperId()),
    appBuild:process.env.VERCEL_GIT_COMMIT_SHA??null,
    followup:await readTaskFollowup(user.id,helperId),
    operatorActivity: activity,
    helperUpdate,
    courseCoverage: await readCourseCoverage(user.id).catch(() => []),
    session,
    recentUrls,
    activeJob,
    latestTask,
    latestBatch,
    captures,
    parityEnabled: parityEnabled(),
    ...llm,
    capabilities: capabilityManifest(),
  });
}
