import { NextResponse } from 'next/server';
import { z } from 'zod';
import { deriveHelperSecret } from '@quiztaker/core';
import { queryOne } from '@/lib/db';
import { getServerEnv } from '@/lib/env';
import { hashPairingCodeForOrigin } from '@/lib/pairing-code';
import { vmHelperId } from '@/lib/helper-policy';

const schema = z.object({
  code: z.string().min(6).max(20),
  deviceName: z.string().min(1).max(200),
  platform: z.enum(['win32', 'linux']),
  architecture: z.enum(['x64', 'arm64']),
  version: z.string().min(1).max(50),
}).refine(device => device.platform === 'win32' || device.architecture === 'arm64');

export async function POST(request: Request) {
  if (vmHelperId()) return NextResponse.json({ error: 'Vitriol is pinned to the paired VM.' }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid pairing request' }, { status: 400 });
  try {
    const helper = await queryOne<{ id: string }>(
      `select id from claim_pairing_code($1, $2, $3, $4, $5)`,
      [
        hashPairingCodeForOrigin(parsed.data.code, new URL(request.url).origin),
        parsed.data.deviceName,
        parsed.data.platform,
        parsed.data.architecture,
        parsed.data.version,
      ],
    );
    if (!helper) return NextResponse.json({ error: 'Pairing code is invalid or expired' }, { status: 404 });
    return NextResponse.json({
      helperId: helper.id,
      deviceSecret: deriveHelperSecret(getServerEnv().HELPER_MASTER_KEY, helper.id),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Pairing failed';
    const status = /invalid or expired/i.test(message) ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
