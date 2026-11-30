import { createHash } from 'node:crypto';

export const coordinationHeaders = { 'Cache-Control': 'no-store' };

export function hashCoordinationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const runningCoordinationJob = `exists (
  select 1 from jobs j join plans p on p.id=j.plan_id
  where j.id=c.job_id and j.helper_id=c.helper_id and j.user_id=c.user_id
    and j.capability_id='quiz-learn' and j.status='running' and not j.cancel_requested
    and p.input->>'intent'='coordinate'
)`;
