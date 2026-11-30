import { z } from 'zod';
import { boundedJson } from '@/lib/bounded-json';
import { coordinationHeaders, runningCoordinationJob } from '@/lib/codex-coordination';
import { queryOne } from '@/lib/db';
import { vmHelperId } from '@/lib/helper-policy';
import { authenticateHelper } from '@/lib/security';

const binding = { requestId: z.string().uuid(), jobId: z.string().uuid() };
const exchange = z.discriminatedUnion('kind', [
  z.object({ ...binding, kind: z.literal('request'), observation: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ ...binding, kind: z.literal('poll') }).strict(),
  z.object({ ...binding, kind: z.literal('close') }).strict(),
]);

export async function POST(request: Request) {
  const helper = await authenticateHelper(request);
  if (!helper || vmHelperId() !== helper.helperId) return new Response(null, { status: 401 });
  const parsed = exchange.safeParse(await boundedJson(request, 96_000).catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const data = parsed.data;
  const binding = [helper.helperId, helper.userId, data.jobId, data.requestId];
  if (data.kind === 'request') {
    const row = await queryOne(
      `update codex_coordination c set job_id=$3,request_id=$4,request_expires_at=least(c.expires_at,now()+interval '70 seconds'),
        observation=$5::jsonb,reply=null
       where c.helper_id=$1 and c.user_id=$2 and c.expires_at>now()
         and (c.request_id is null or c.request_expires_at<=now())
         and exists (
           select 1 from jobs j join plans p on p.id=j.plan_id
           where j.id=$3 and j.user_id=c.user_id and j.helper_id=c.helper_id and j.status='running'
             and not j.cancel_requested and j.capability_id='quiz-learn' and p.input->>'intent'='coordinate'
         ) returning c.request_id`, [...binding, JSON.stringify(data.observation)]);
    return Response.json({ connected: Boolean(row) }, { headers: coordinationHeaders });
  }
  const scope = 'c.helper_id=$1 and c.user_id=$2 and c.job_id=$3 and c.request_id=$4';
  if (data.kind === 'close') {
    await queryOne(`update codex_coordination c set request_id=null,job_id=null,
      request_expires_at=null,observation=null,reply=null where ${scope} returning c.helper_id`, binding);
    return new Response(null, { status: 204, headers: coordinationHeaders });
  }
  const row = await queryOne<{ reply: unknown }>(`select c.reply from codex_coordination c
    where ${scope} and c.request_expires_at>now() and c.expires_at>now() and ${runningCoordinationJob}`, binding);
  return Response.json({ connected: Boolean(row), action: row?.reply ?? null }, { headers: coordinationHeaders });
}
