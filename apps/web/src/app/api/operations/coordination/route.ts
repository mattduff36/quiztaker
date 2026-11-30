import { randomBytes } from 'node:crypto';
import { getAuthenticatedUser } from '@/lib/auth';
import { queryOne } from '@/lib/db';
import { vmHelperId } from '@/lib/helper-policy';
import { hasValidRequestOrigin } from '@/lib/security';
import { coordinationHeaders, hashCoordinationToken } from '@/lib/codex-coordination';

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || !hasValidRequestOrigin(request)) return new Response(null, { status: 403 });
  const helperId = vmHelperId();
  if (!helperId) return new Response(null, { status: 404 });
  const token = randomBytes(32).toString('base64url');
  const link = await queryOne<{ expires_at: string }>(
    `insert into codex_coordination as c(helper_id,user_id,token_hash,expires_at)
     select id,user_id,$3,now()+interval '4 hours' from helpers
     where id=$1 and user_id=$2 and platform='linux' and revoked_at is null
     on conflict (helper_id) do update set token_hash=excluded.token_hash,
       expires_at=excluded.expires_at, request_id=null, job_id=null,
       request_expires_at=null, observation=null, reply=null
     where c.user_id=excluded.user_id returning expires_at`,
    [helperId, user.id, hashCoordinationToken(token)],
  );
  if (!link) return new Response(null, { status: 404 });
  return Response.json({ token, expiresAt: link.expires_at }, { headers: coordinationHeaders });
}

export async function DELETE(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || !hasValidRequestOrigin(request)) return new Response(null, { status: 403 });
  await queryOne('delete from codex_coordination where helper_id=$1 and user_id=$2 returning helper_id',
    [vmHelperId(), user.id]);
  return new Response(null, { status: 204, headers: coordinationHeaders });
}
