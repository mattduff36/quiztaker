import { z } from 'zod';
import { boundedJson } from '@/lib/bounded-json';
import { coordinationHeaders, hashCoordinationToken, runningCoordinationJob } from '@/lib/codex-coordination';
import { queryOne } from '@/lib/db';
import { vmHelperId } from '@/lib/helper-policy';

const replySchema = z.object({ requestId: z.string().uuid(), action: z.record(z.string(), z.unknown()) }).strict();

function credentials(request: Request) {
  const token = /^Bearer ([\w-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  const helperId = vmHelperId();
  return token && helperId ? [helperId, hashCoordinationToken(token)] : null;
}

export async function GET(request: Request) {
  const auth = credentials(request);
  if (!auth) return new Response(null, { status: 401 });
  const row = await queryOne<{ pending: unknown }>(
    `select case when c.request_expires_at>now() and c.reply is null and ${runningCoordinationJob}
      then jsonb_build_object('requestId',c.request_id,'observation',c.observation,'expiresAt',c.request_expires_at)
      else null end as pending
     from codex_coordination c where c.helper_id=$1 and c.token_hash=$2 and c.expires_at>now()`, auth);
  if (!row) return new Response(null, { status: 401 });
  return Response.json(row, { headers: coordinationHeaders });
}

export async function POST(request: Request) {
  const auth = credentials(request);
  if (!auth) return new Response(null, { status: 401 });
  const parsed = replySchema.safeParse(await boundedJson(request, 12_000).catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const row = await queryOne(
    `update codex_coordination c set reply=$4::jsonb
     where c.helper_id=$1 and c.token_hash=$2 and c.expires_at>now()
       and c.request_id=$3 and c.request_expires_at>now() and c.reply is null and ${runningCoordinationJob}
     returning c.request_id`, [...auth, parsed.data.requestId, JSON.stringify(parsed.data.action)]);
  return new Response(null, { status: row ? 204 : 409, headers: coordinationHeaders });
}
