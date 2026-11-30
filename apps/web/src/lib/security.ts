import { timingSafeEqual } from 'node:crypto';
import { deriveHelperSecret } from '@quiztaker/core';
import { queryOne } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { isOperationalHelper } from '@/lib/helper-policy';

export function hasValidRequestOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function authenticateHelper(request: Request) {
  const helperId = request.headers.get('x-helper-id');
  const authorization = request.headers.get('authorization');
  const supplied = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!helperId || !supplied || !isOperationalHelper(helperId)) return null;

  const expected = deriveHelperSecret(getServerEnv().HELPER_MASTER_KEY, helperId);
  const left = Buffer.from(supplied);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;

  const data = await queryOne<{ id: string; user_id: string; status: string }>(
    `select id, user_id, status
     from helpers
     where id = $1 and revoked_at is null`,
    [helperId],
  );
  if (!data || data.status === 'revoked') return null;
  return { helperId: data.id as string, userId: data.user_id as string };
}
