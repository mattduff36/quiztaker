import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateHelper } from '@/lib/security';
import { compareVersions, getLatestHelperRelease } from '@/lib/releases';
import { queryOne, queryRows } from '@/lib/db';
import { retryDatabaseConflict } from '@/lib/database-retry';
import { recoverHelperJobs } from '@/lib/job-recovery';
import { enforceOperatorIdle } from '@/lib/operator-activity';
import { reportedUpdatePhase } from '@/lib/helper-update';

const schema = z.object({
  vmPressure: z.object({
    sampledAt: z.string().datetime(),
    memoryBytes: z.number().int().nonnegative().safe(),
    memoryHighBytes: z.number().int().nonnegative().safe().nullable(),
    memoryMaxBytes: z.number().int().nonnegative().safe().nullable(),
    memoryStallPercent10s: z.number().min(0).max(100).nullable(),
    oomKills: z.number().int().nonnegative().safe().nullable(),
    cpuThrottledPeriodsPercent: z.number().min(0).max(100).nullable(),
    cpuSampleSeconds: z.number().int().nonnegative().safe().nullable(),
  }).nullable().optional(),
  status: z.enum(['online', 'busy']),
  browserChangeToken:z.string().regex(/^(?:[a-f0-9]{64}|offline)$/).optional(),
  activeJobId: z.string().uuid().optional(),
  attentionJobId: z.string().uuid().optional(),
  version: z.string().min(1).max(50),
  cdpPort: z.number().int().min(1024).max(65535),
  protocolVersion: z.number().int().min(1).max(100).optional(),
  capabilities: z.array(z.object({
    id: z.string().min(1).max(80),
    version: z.number().int().positive(),
  })).max(50).optional(),
  supportsSelfUpdate: z.boolean().optional(),
  updateError: z.string().max(500).optional(),
  updatePhase: z.enum(['preparing', 'downloading', 'installing', 'failed']).optional(),
  updateVersion: z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
}).refine(value => !value.updatePhase || Boolean(value.updateVersion));

const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[a-f0-9]{64}$/i;

export async function POST(request: Request) {
  try {
    return await handleHeartbeat(request);
  } catch (error) {
    console.error('Helper heartbeat failed', error);
    return NextResponse.json({ error: 'Heartbeat could not be saved. The helper will retry.' }, { status: 503 });
  }
}

async function handleHeartbeat(request: Request) {
  const helper = await authenticateHelper(request);
  if (!helper) return NextResponse.json({ error: 'Unauthorized helper' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid heartbeat' }, { status: 400 });
  const reportedVersion = parsed.data.version;
  const row = await retryDatabaseConflict(() => queryOne<{
    update_requested_version: string | null;
    update_requested_at: unknown;
    supports_self_update: boolean;
  }>(
    `update helpers
     set status = $2, active_job_id = $3, version = $4, cdp_port = $5,
         protocol_version = $6, supported_capabilities = $7::jsonb,
         supports_self_update = $8, update_error = coalesce($9, update_error),
         vm_pressure = $10::jsonb, last_seen_at = now()
     where id = $1
     returning update_requested_version, update_requested_at, supports_self_update`,
    [
      helper.helperId,
      parsed.data.status,
      parsed.data.activeJobId ?? null,
      reportedVersion,
      parsed.data.cdpPort,
      parsed.data.protocolVersion ?? 1,
      JSON.stringify(parsed.data.capabilities ?? []),
      parsed.data.supportsSelfUpdate === true,
      parsed.data.updateError ?? null,
      parsed.data.vmPressure ? JSON.stringify(parsed.data.vmPressure) : null,
    ],
  ));
  // Commit heartbeat first; recovery must acquire jobs before helpers, never the reverse.
  if(parsed.data.browserChangeToken)await queryRows('update helpers set browser_change_token=$2 where id=$1',[helper.helperId,parsed.data.browserChangeToken]);
  await recoverHelperJobs(helper.userId, helper.helperId);
  await enforceOperatorIdle(helper.userId,helper.helperId);

  let requestedVersion = row?.update_requested_version ?? null;
  let requestedAt = row?.update_requested_at ?? null;
  const phase = reportedUpdatePhase({ requestedVersion, reportedVersion, phase: parsed.data.updatePhase, phaseVersion: parsed.data.updateVersion });
  if (phase?.reconnected) {
    await queryRows(
      `update helpers
       set update_requested_version = null, update_requested_at = null, update_error = null,
           update_phase = 'reconnected', update_phase_version = $2, update_phase_updated_at = now()
       where id = $1 and update_requested_version = $2`,
      [helper.helperId, phase.version],
    );
    requestedVersion = null;
    requestedAt = null;
  } else if (phase) {
    await queryRows(`update helpers set update_phase = $3, update_phase_version = $2, update_phase_updated_at = now()
      where id = $1 and update_requested_version = $2`, [helper.helperId, phase.version, phase.phase]);
  }

  const update = row?.supports_self_update
    ? await pendingUpdate(helper.helperId, reportedVersion, requestedVersion, requestedAt)
    : null;
  const resolved = parsed.data.attentionJobId && !parsed.data.activeJobId ? await queryOne<{id:string}>(
    `select id from jobs where id=$1 and helper_id=$2 and user_id=$3
      and (status='completed' or outcome->'operatorResolution'->>'reportedBy'='operator')`,
    [parsed.data.attentionJobId,helper.helperId,helper.userId],
  ) : null;
  return NextResponse.json({ ok: true, minimumProtocolVersion: 2, update, taskResolved: resolved?.id ?? null });
}

async function pendingUpdate(
  helperId: string,
  currentVersion: string,
  requestedVersion: string | null,
  requestedAt: unknown,
): Promise<{
  version: string;
  requestedAt: string;
  downloadUrl: string;
  sha256: string;
  installerUrl: string | null;
  installerSha256: string | null;
} | null> {
  if (!requestedVersion || !requestedAt) return null;
  const release = await getLatestHelperRelease({minimumVersion:requestedVersion,notBefore:Date.parse(isoTimestamp(requestedAt))}).catch(() => null);
  if (!release || !RELEASE_VERSION.test(release.version) || !SHA256.test(release.sha256)) return null;
  if (compareVersions(release.version, currentVersion) <= 0) return null;
  if (compareVersions(release.version, requestedVersion) < 0) return null;

  let offeredAt = isoTimestamp(requestedAt);
  if (release.version !== requestedVersion) {
    const bumped = await queryOne<{ update_requested_at: unknown }>(
      `update helpers
       set update_requested_version = $2, update_requested_at = now(), update_error = null,
           update_phase = 'requested', update_phase_version = $2, update_phase_updated_at = now()
       where id = $1
       returning update_requested_at`,
      [helperId, release.version],
    );
    if (!bumped?.update_requested_at) return null;
    offeredAt = isoTimestamp(bumped.update_requested_at);
  }

  return {
    version: release.version,
    requestedAt: offeredAt,
    downloadUrl: release.downloadUrl,
    sha256: release.sha256.toLowerCase(),
    installerUrl: release.installerUrl,
    installerSha256: release.installerSha256 ? release.installerSha256.toLowerCase() : null,
  };
}

function isoTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return new Date(value).toISOString();
  return new Date().toISOString();
}
