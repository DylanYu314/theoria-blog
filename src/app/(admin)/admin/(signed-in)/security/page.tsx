import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { unusedRecoveryCodeCount } from '@/auth/recovery';
import { listDevices } from '@/auth/devices';
import { PasskeyManager } from '@/components/PasskeyManager';

export const dynamic = 'force-dynamic';

/**
 * The only page a scope='recovery' session may reach, hence `requireAdmin('any')`.
 * Everywhere else defaults to 'full', so a recovery session is rejected.
 *
 * ⭐ A recovery session may do everything ON this page - add a passkey, remove
 * one, see what is left. That is what a printed code is for, and it is what
 * handles the device being stolen rather than merely lost: I can remove the
 * thief's credential, not only add mine alongside it. The floor rule protects
 * me either way, and it applies to every session equally.
 */
export default async function SecurityPage() {
  try {
    await requireAdmin('any');
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const database = db();
  const codes = unusedRecoveryCodeCount(database);
  const devices = listDevices(database);

  return (
    <main>
      <h1>Security</h1>
      <p className="lede">Passkeys and recovery codes.</p>

      <PasskeyManager devices={devices} canRevoke={devices.length > 1} />

      <section>
        <h2>Recovery codes</h2>
        <p>
          <strong>{codes}</strong> unused code{codes === 1 ? '' : 's'} left.
        </p>
        {codes === 0 && (
          <div className="msg err">
            <strong>No recovery codes.</strong> A one-user passkey system is one lost device from
            permanent lockout. Generate them on the droplet with{' '}
            <code>docker exec blog-prod-web-1 node /app/recovery-codes.cjs</code> and print them.
          </div>
        )}
        {codes > 0 && codes <= 3 && (
          <div className="msg err">
            Only {codes} left. Regenerate with <code>--replace</code> and print the new set.
          </div>
        )}
      </section>
    </main>
  );
}
