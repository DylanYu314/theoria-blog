import { SITE } from '@/site';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { adminUser, webauthnChallenges, webauthnCredentials } from '@/db/schema';
import { nowSeconds } from './session';

/**
 * ⛔ rpID is the blog hostname, NOT the apex. On `yoursite.example` a credential would
 * be usable on every subdomain, MiO's included. A passkey is bound to the exact
 * hostname that registered it, which is also why BLOG_DOMAIN and
 * BLOG_SITE_ADDRESS are kept separate in the compose file.
 */
export function rpID(env: Record<string, string | undefined> = process.env): string {
  return env.BLOG_DOMAIN ?? 'localhost';
}

export function origin(env: Record<string, string | undefined> = process.env): string {
  const id = rpID(env);
  return id === 'localhost' ? 'http://localhost:3000' : `https://${id}`;
}

export const RP_NAME = SITE.name;
export const CHALLENGE_TTL_SECONDS = 5 * 60;

/** Lock 1 of 4: a credential already existing closes registration for good. */
export function credentialCount(db: Db): number {
  return db.select().from(webauthnCredentials).all().length;
}

export function registrationIsOpen(db: Db): boolean {
  return credentialCount(db) === 0;
}

/**
 * Challenges are stored server-side, single-use, and expire in 5 minutes.
 * A challenge the client kept is not evidence of anything.
 */
function storeChallenge(db: Db, challenge: string, kind: 'registration' | 'authentication'): void {
  const now = nowSeconds();
  db.insert(webauthnChallenges)
    .values({ id: ulid(), challenge, kind, expiresAt: now + CHALLENGE_TTL_SECONDS, createdAt: now })
    .run();
}

function consumeChallenge(db: Db, challenge: string, kind: 'registration' | 'authentication'): boolean {
  const now = nowSeconds();
  const row = db
    .select()
    .from(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.challenge, challenge),
        eq(webauthnChallenges.kind, kind),
        isNull(webauthnChallenges.consumedAt),
        gt(webauthnChallenges.expiresAt, now),
      ),
    )
    .get();

  if (!row) return false;

  db.update(webauthnChallenges)
    .set({ consumedAt: now })
    .where(eq(webauthnChallenges.id, row.id))
    .run();
  return true;
}

export function deleteExpiredChallenges(db: Db, now: number = nowSeconds()): void {
  db.delete(webauthnChallenges).where(lt(webauthnChallenges.expiresAt, now)).run();
}

export async function startRegistration(db: Db, displayName: string) {
  const existing = db.select().from(webauthnCredentials).all();

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpID(),
    userName: displayName,
    userDisplayName: displayName,
    attestationType: 'none',
    // Usernameless: click Sign in, touch the sensor.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: existing.map((c) => ({ id: c.id })),
  });

  storeChallenge(db, options.challenge, 'registration');
  return options;
}

export async function finishRegistration(
  db: Db,
  response: RegistrationResponseJSON,
  expectedChallenge: string,
  deviceName?: string,
): Promise<{ ok: true; credentialId: string } | { ok: false; reason: string }> {
  if (!consumeChallenge(db, expectedChallenge, 'registration')) {
    return { ok: false, reason: 'challenge is unknown, expired or already used' };
  }

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin(),
    expectedRPID: rpID(),
    requireUserVerification: true,
  }).catch(() => null);

  if (!verification?.verified || !verification.registrationInfo) {
    return { ok: false, reason: 'registration could not be verified' };
  }

  const { credential, credentialBackedUp } = verification.registrationInfo;
  const now = nowSeconds();

  db.transaction((tx) => {
    // Lock 2 of 4: the singleton row. CHECK (id = 1) in the schema means a
    // second user cannot exist even if this code is wrong.
    tx.insert(adminUser)
      .values({ id: 1, displayName: SITE.author, createdAt: now })
      .onConflictDoNothing()
      .run();

    tx.insert(webauthnCredentials)
      .values({
        id: credential.id,
        userId: 1,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: credential.transports ? JSON.stringify(credential.transports) : null,
        deviceName: deviceName ?? null,
        backedUp: credentialBackedUp,
        createdAt: now,
      })
      .run();
  });

  return { ok: true, credentialId: credential.id };
}

export async function startAuthentication(db: Db) {
  const options = await generateAuthenticationOptions({
    rpID: rpID(),
    userVerification: 'required',
    // No allowCredentials: the passkey is discoverable, so the authenticator
    // offers it without a username.
  });
  storeChallenge(db, options.challenge, 'authentication');
  return options;
}

export async function finishAuthentication(
  db: Db,
  response: AuthenticationResponseJSON,
  expectedChallenge: string,
): Promise<{ ok: true; credentialId: string } | { ok: false; reason: string }> {
  if (!consumeChallenge(db, expectedChallenge, 'authentication')) {
    return { ok: false, reason: 'challenge is unknown, expired or already used' };
  }

  const stored = db
    .select()
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.id, response.id))
    .get();

  if (!stored) return { ok: false, reason: 'unknown credential' };

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin(),
    expectedRPID: rpID(),
    requireUserVerification: true,
    credential: {
      id: stored.id,
      publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
      counter: stored.counter,
    },
  }).catch(() => null);

  if (!verification?.verified) return { ok: false, reason: 'assertion could not be verified' };

  db.update(webauthnCredentials)
    .set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: nowSeconds() })
    .where(eq(webauthnCredentials.id, stored.id))
    .run();

  return { ok: true, credentialId: stored.id };
}
