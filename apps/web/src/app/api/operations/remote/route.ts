import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/auth';
import { hasValidRequestOrigin } from '@/lib/security';
import { browserClosedSql, browserLifecycleSql, remoteViewer } from '@/lib/remote-relay';
import { boundedJson } from '@/lib/bounded-json';
import { isOperationalHelper, vmHelperId } from '@/lib/helper-policy';
import { relayChannel, relayStream } from '@/lib/remote-stream';
const schema=z.object({
  helperId:z.string().uuid(),clientId:z.string().uuid(),sessionId:z.string().uuid(),
  action:z.enum(['open','poll','keepalive','close','control','release','input','view-tab']),publicKey:z.string().max(100).optional(),
  command:z.object({seq:z.number().int().positive(),expiresAt:z.number().int(),iv:z.string().max(20),ciphertext:z.string().max(40_000)}).optional(),
}).strict();

export async function GET(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return Response.json({ error: 'Invalid request origin' }, { status: 403 });
  }
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const query = new URL(request.url).searchParams;
  const scope = schema.pick({ helperId: true, clientId: true, sessionId: true }).safeParse({
    helperId: query.get('helperId'), clientId: query.get('clientId'), sessionId: query.get('sessionId'),
  });
  if (!scope.success || !isOperationalHelper(scope.data.helperId)) {
    return Response.json({ error: 'Invalid browser viewer' }, { status: 400 });
  }
  const { helperId, clientId, sessionId } = scope.data;
  const shared = helperId === vmHelperId();
  let sequence = 0;
  return relayStream(request, relayChannel('v', sessionId), async client => {
    const { rows: [session] } = await client.query(
      `select s.helper_key, s.ready, s.frame_seq, s.acknowledged_seq, s.status, ${browserClosedSql} as browser_closed, ${browserLifecycleSql} as browser_lifecycle,
          case when s.frame_seq > $5 and (s.frame->>'expiresAt')::bigint > extract(epoch from clock_timestamp()) * 1000
            then s.frame end as frame,
          coalesce(h.remote_session_id = s.id and h.remote_lease_until > clock_timestamp(), false) as reserved,
          coalesce(h.remote_session_id is distinct from s.id and h.remote_lease_until > clock_timestamp(), false) as blocked
        from remote_sessions s join helpers h on h.id = s.helper_id and h.user_id = s.user_id
        where s.id=$1 and s.user_id=$2 and s.helper_id=$3 and s.client_id=$4
          and h.revoked_at is null and s.expires_at > clock_timestamp()`,
      [sessionId, user.id, helperId, clientId, sequence],
    );
    if (!session) return null;
    if (session.frame) sequence = Number(session.frame_seq);
    return {
      helperKey: session.helper_key, browserClosed:session.browser_closed, lifecycle:session.browser_lifecycle, frame:session.browser_closed?null:session.frame, acknowledgedSeq: Number(session.acknowledged_seq),
      shared, manual: !session.browser_closed && (shared || session.reserved) && session.ready, reserved: !shared && session.reserved, controlBlocked: !shared && session.blocked,
      status: session.status, serverNow: Date.now(),
    };
  });
}

export async function POST(request:Request) {
  if(!hasValidRequestOrigin(request))return Response.json({error:'Invalid request origin'},{status:403});
  const user=await getAuthenticatedUser();
  if(!user)return Response.json({error:'Unauthorized'},{status:401});
  if(Number(request.headers.get('content-length'))>50_000)return Response.json({error:'Input too large'},{status:413});
  const parsed=schema.safeParse(await boundedJson(request,50_000).catch(()=>null));
  if(!parsed.success)return Response.json({error:'Invalid remote request'},{status:400});
  try{
    const result=await remoteViewer(user.id,parsed.data);
    return Response.json({...result,serverNow:Date.now()},{headers:{'Cache-Control':'no-store'}});
  }
  catch(error){return Response.json({error:error instanceof Error?error.message:'Browser relay unavailable'},{status:409});}
}
