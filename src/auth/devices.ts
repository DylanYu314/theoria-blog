import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { webauthnCredentials } from '@/db/schema';
import { revokeAllSessionsExcept } from './session';

/**
 * Passkeys, plural. ⚠️ There is no limit on how many I may register - the four
 * locks in the plan are about "only one USER ever", not one device.
 * `webauthn_credentials.user_id` points at the singleton `admin_user` and is
 * indexed precisely because it is one-to-many: laptop, phone, tablet, a
 * hardware key in a drawer, all signing in to the same account.
 *
 * ⛔ The only bound is the FLOOR. Revoking the last credential would close the
 * one door I have, from inside the admin panel - `/admin/enrol` stays 404 for
 * as long as any credential exists, so there would be nothing to reopen it.
 */

export interface Device {
  id: string;
  deviceName: string | null;
  backedUp: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export function listDevices(db: Db): Device[] {
  return db
    .select()
    .from(webauthnCredentials)
    .all()
    .map((c) => ({
      id: c.id,
      deviceName: c.deviceName,
      backedUp: c.backedUp,
      createdAt: c.createdAt,
      lastUsedAt: c.lastUsedAt,
    }))
    .sort((a, b) => a.createdAt - b.createdAt);
}

export type RevokeResult =
  | { ok: true }
  | { ok: false; reason: 'last-credential' | 'unknown-credential' };

/**
 * @param currentSessionId kept alive; every other session is revoked, because a
 * removed credential whose session survives has locked out nobody. See
 * revokeAllSessionsExcept().
 *
 * The count and the delete share one transaction. Single-user or not, reading a
 * count and then acting on it in a separate statement is the shape of a race,
 * and the failure here is a permanent lockout.
 */
export function revokeDevice(db: Db, id: string, currentSessionId: string): RevokeResult {
  let result: RevokeResult = { ok: true };

  db.transaction((tx) => {
    const all = tx.select().from(webauthnCredentials).all();

    if (!all.some((c) => c.id === id)) {
      result = { ok: false, reason: 'unknown-credential' };
      return;
    }

    if (all.length <= 1) {
      result = { ok: false, reason: 'last-credential' };
      return;
    }

    tx.delete(webauthnCredentials).where(eq(webauthnCredentials.id, id)).run();
  });

  if (result.ok) revokeAllSessionsExcept(db, currentSessionId);
  return result;
}
