import type { Metadata } from 'next';
import { AppShell } from '@/components/app-shell';
import { HelperOnboarding } from '@/components/helper-onboarding';
import { PageFrame, Panel } from '@/components/page-frame';
import { requireAuthenticatedUser } from '@/lib/auth';
import { queryOne } from '@/lib/db';
import { getLatestHelperRelease } from '@/lib/releases';
import { vmHelperId } from '@/lib/helper-policy';
import { CodexCoordination } from '@/components/codex-coordination';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Helper',
  description: 'Check the browser helper and connect Codex.',
};

export default async function HelperPage() {
  const user = await requireAuthenticatedUser();
  const vmId = vmHelperId();
  const [helper, release] = await Promise.all([
    queryOne<{
      device_name: string;
      last_seen_at: string | null;
      version: string;
      status: string;
      is_online: boolean;
    }>(
      `select device_name, last_seen_at, version, status,
              last_seen_at > now() - interval '30 seconds' as is_online
       from helpers
       where user_id = $1 and revoked_at is null and ($2::text is null or id::text = $2)
       order by paired_at desc
       limit 1`,
      [user.id, vmId],
    ),
    vmId ? null : getLatestHelperRelease(),
  ]);
  const lastSeenAt = helper?.last_seen_at ?? undefined;

  if (vmId) return (
    <AppShell email={user.email}>
      <PageFrame title="VM helper" description="Use View Browser in Operations to see or control the course browser from this device.">
        <Panel title="Connection" className="mb-6">
          <div className="p-5 text-sm text-slate-700">
            <p role="status">{helper?.is_online ? 'Online' : 'Offline'}{helper ? ` · ${helper.device_name} · v${helper.version}` : ''}</p>
            <a href="/" className="mt-3 inline-flex min-h-11 items-center font-semibold text-cyan-800 underline">Open Operations</a>
          </div>
        </Panel>
        <Panel title="Co-ordinate with Codex"><CodexCoordination /></Panel>
      </PageFrame>
    </AppShell>
  );

  return (
    <AppShell email={user.email}>
      <PageFrame
        eyebrow="Local execution"
        title="Windows helper"
        description="The helper makes outbound HTTPS requests only. Browser control, sign-in cookies, and the interactive Chrome profile remain on your PC. Course captures and private artifacts can be uploaded to the control plane."
      >
        <HelperOnboarding
          download={{
            status: release ? 'available' : 'unavailable',
            url: release ? '/helper/download' : null,
          }}
          connection={{
            state: helper ? (helper.is_online ? 'online' : 'offline') : 'not-paired',
            helperName: helper?.device_name,
            lastSeenAt,
            activity: helper?.status,
          }}
        />
        <Panel title="Trust boundary" className="mt-6">
          <div className="grid gap-6 p-6 text-sm leading-6 text-slate-600 md:grid-cols-3">
            <Boundary title="Cloud stores">Confirmed plans, job state, normalized history, and encrypted private artifacts.</Boundary>
            <Boundary title="PC stores">Chrome profile, SSO cookies, local logs, and offline automation cache.</Boundary>
            <Boundary title="Never exposed">Port 9222 is loopback-only. The helper opens no inbound network listener.</Boundary>
          </div>
        </Panel>
      </PageFrame>
    </AppShell>
  );
}

function Boundary(props: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="font-semibold text-slate-950">{props.title}</h3>
      <p className="mt-2">{props.children}</p>
    </div>
  );
}
