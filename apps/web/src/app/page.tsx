import { vmHelperId } from '@/lib/helper-policy';
import type { Metadata } from 'next';
import { requireAuthenticatedUser } from '@/lib/auth';
import { queryOne } from '@/lib/db';
import { AppShell } from '@/components/app-shell';
import { OperationsClient } from '@/components/operations-client';
import { PageFrame } from '@/components/page-frame';
import { HelperWelcome } from '@/components/helper-welcome';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Operations',
  description: 'Authorize and monitor local learning automation.',
};

interface HelperPresence {
  id: string;
  device_name: string;
  version: string;
  is_online: boolean;
}

export default async function Home() {
  const user = await requireAuthenticatedUser();
  const helper = await queryOne<HelperPresence>(
    `select presence.* from helper_presence presence
     join helpers on helpers.id = presence.id
     where presence.user_id = $1 and presence.revoked_at is null and ($2::text is null or presence.id::text = $2)
     order by (presence.is_online is true) desc,
              (helpers.platform = 'linux') desc, presence.last_seen_at desc nulls last
     limit 1`,
    [user.id, vmHelperId()],
  );

  return (
    <AppShell email={user.email}>
      <PageFrame title="Operations" compact fluid>
        {!helper ? (
          vmHelperId() ? <p role="status">The VM helper is unavailable.</p> : <HelperWelcome helper={null}/>
        ) : (
          <>
            <OperationsClient helperId={String(helper.id)} />
          </>
        )}
      </PageFrame>
    </AppShell>
  );
}

