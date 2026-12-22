import { SITE } from '@/site';
import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import {
  NotAuthorisedError,
  NotElevatedError,
  requireElevatedAdmin,
} from '@/auth/requireAdmin';
import {
  finishRegistration,
  origin as expectedOrigin,
  startRegistration,
} from '@/auth/webauthn';
import { revokeDevice } from '@/auth/devices';
import type { AdminContext } from '@/auth/requireAdmin';

export const dynamic = 'force-dynamic';

/**
 * Passkey management. ⭐ Every handler here calls requireElevatedAdmin('any'):
 * 'any' so a recovery session can use it - that is the entire point of a printed
 * code - and elevated so a 14-day cookie on an unattended browser cannot add a
 * stranger's key.
 *
 * ⚠️ 404 for "no session" and 403 for "window lapsed" are deliberately
 * different. Collapsing them would make a working passkey look like a missing
 * route, which is the state I would waste an evening in.
 */
type Gate = { ok: true; context: AdminContext } | { ok: false; response: NextResponse };

async function gate(request: Request): Promise<Gate> {
  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return { ok: false, response: NextResponse.json({ error: refusedOrigin(error) }, { status: 400 }) };
  }

  try {
    return { ok: true, context: await requireElevatedAdmin('any') };
  } catch (error) {
    if (error instanceof NotElevatedError) {
      return {
        ok: false,
        response: NextResponse.json({ error: 'elevation required' }, { status: 403 }),
      };
    }
    if (error instanceof NotAuthorisedError) {
      return { ok: false, response: NextResponse.json({ error: 'not found' }, { status: 404 }) };
    }
    throw error;
  }
}

/** Register another passkey. There is no cap on how many. */
export async function POST(request: Request) {
  const gated = await gate(request);
  if (!gated.ok) return gated.response;

  const database = db();
  const body = (await request.json().catch(() => ({}))) as {
    step?: string;
    response?: unknown;
    challenge?: string;
    deviceName?: string;
  };

  if (body.step === 'options') {
    // startRegistration() already sets excludeCredentials from the existing
    // rows, so an authenticator I have already enrolled refuses rather than
    // silently creating a duplicate row for the same key.
    const options = await startRegistration(database, SITE.author);
    return NextResponse.json(options, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.step === 'verify' && body.response && body.challenge) {
    const result = await finishRegistration(
      database,
      body.response as Parameters<typeof finishRegistration>[1],
      body.challenge,
      typeof body.deviceName === 'string' ? body.deviceName.slice(0, 80) : undefined,
    );
    if (!result.ok) return NextResponse.json({ error: result.reason }, { status: 400 });
    return NextResponse.json({ ok: true, credentialId: result.credentialId });
  }

  return NextResponse.json({ error: 'bad request' }, { status: 400 });
}

/** ⛔ Refuses the last credential - that removal is a permanent lockout. */
export async function DELETE(request: Request) {
  const gated = await gate(request);
  if (!gated.ok) return gated.response;

  const body = (await request.json().catch(() => ({}))) as { id?: string };
  if (typeof body.id !== 'string') {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }

  const result = revokeDevice(db(), body.id, gated.context.session.id);
  if (!result.ok) {
    return NextResponse.json(
      {
        error:
          result.reason === 'last-credential'
            ? 'that is the only passkey left - add another before removing this one'
            : 'unknown passkey',
      },
      { status: result.reason === 'last-credential' ? 409 : 404 },
    );
  }

  return NextResponse.json({ ok: true });
}
