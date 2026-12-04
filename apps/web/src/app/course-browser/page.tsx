import type { Metadata } from 'next';
import Link from 'next/link';
import { RemoteBrowserView } from '@/components/remote-browser';
import { requireAuthenticatedUser } from '@/lib/auth';
import { queryOne } from '@/lib/db';
import { vmHelperId } from '@/lib/helper-policy';
import { supportsRemoteHelper } from '@quiztaker/core/remote';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Course browser' };

export default async function CourseBrowserPage({searchParams}:{searchParams:Promise<{tab?:string}>}) {
  const user = await requireAuthenticatedUser();
  const {tab} = await searchParams;
  const helper = await queryOne<{id:string;version:string}>(
    `select h.id, h.version from helpers h join helper_presence p on p.id=h.id
     where h.user_id=$1 and h.revoked_at is null and ($2::uuid is null or h.id=$2)
     order by p.is_online desc, h.last_seen_at desc nulls last limit 1`,
    [user.id,vmHelperId()],
  );
  if (!helper || !supportsRemoteHelper(helper.version,55)) return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="text-xl font-semibold">Course browser</h1>
      <p>The full-size browser needs a connected helper running version 1.0.55 or later.</p>
      <Link href="/" className="font-semibold text-cyan-800 underline">Return to Operations</Link>
    </main>
  );
  return <main className="h-dvh overflow-hidden bg-slate-950">
    <RemoteBrowserView helperId={helper.id} canCloseTab={supportsRemoteHelper(helper.version,64)} fullPage responsive={supportsRemoteHelper(helper.version,56)} fitLargeViewport={supportsRemoteHelper(helper.version,57)}
      selectedCdpTargetId={tab && /^[\w-]{1,200}$/.test(tab) ? tab : undefined}/>
  </main>;
}
