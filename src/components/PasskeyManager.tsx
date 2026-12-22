'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { Device } from '@/auth/devices';

/**
 * ⚠️ No cap on how many passkeys I register. The four locks are about "only one
 * USER ever", not one device - laptop, phone, tablet, a key in a drawer, all
 * signing in to the same account.
 *
 * ⛔ The only bound is the floor: the last one cannot be removed, or I close the
 * one door I have from inside this page.
 */

function describe(device: Device): string {
  return device.deviceName?.trim() || 'Unnamed passkey';
}

const when = (seconds: number | null) =>
  seconds === null ? 'never' : new Date(seconds * 1000).toLocaleString();

export function PasskeyManager({ devices, canRevoke }: { devices: Device[]; canRevoke: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  /**
   * Re-opens the 10-minute window. Called only after a 403, so a window that is
   * already open costs zero extra touches - which is the whole reason signing in
   * starts the clock.
   */
  async function elevate(): Promise<void> {
    const optionsResponse = await fetch('/api/auth/elevate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ step: 'options' }),
    });
    if (!optionsResponse.ok) throw new Error('Could not start re-authentication.');

    const options = await optionsResponse.json();
    const assertion = await startAuthentication({ optionsJSON: options });

    const verifyResponse = await fetch('/api/auth/elevate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ step: 'verify', response: assertion, challenge: options.challenge }),
    });
    if (!verifyResponse.ok) throw new Error('That passkey was not accepted.');
  }

  /**
   * Try, and on a 403 re-elevate and try once more. ⚠️ Once, not in a loop: a
   * retry loop against a route that always 403s spins forever and hides the
   * actual reason behind a stream of authenticator prompts.
   */
  async function withElevation(run: () => Promise<Response>): Promise<Response> {
    const first = await run();
    if (first.status !== 403) return first;
    await elevate();
    return run();
  }

  async function addPasskey() {
    setError(null);
    setNote(null);
    setBusy('add');

    try {
      const optionsResponse = await withElevation(() =>
        fetch('/api/admin/devices', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ step: 'options' }),
        }),
      );
      if (!optionsResponse.ok) throw new Error('Could not start registration.');

      const options = await optionsResponse.json();
      const attestation = await startRegistration({ optionsJSON: options });

      const verifyResponse = await fetch('/api/admin/devices', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          step: 'verify',
          response: attestation,
          challenge: options.challenge,
          deviceName: navigator.userAgent.slice(0, 80),
        }),
      });
      if (!verifyResponse.ok) {
        const body = await verifyResponse.json().catch(() => ({}));
        throw new Error(body.error ?? 'Registration could not be verified.');
      }

      setNote('Passkey added. You can now sign in from this device.');
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  async function revoke(device: Device) {
    if (!confirm(`Remove ${describe(device)}? It will no longer be able to sign in.`)) return;

    setError(null);
    setNote(null);
    setBusy(device.id);

    try {
      const response = await withElevation(() =>
        fetch('/api/admin/devices', {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: device.id }),
        }),
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? 'Could not remove that passkey.');
      }

      setNote('Passkey removed, and every other session signed out.');
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section>
      <h2>Passkeys</h2>
      <ul className="devices">
        {devices.map((device) => (
          <li key={device.id}>
            <div>
              <strong>{describe(device)}</strong>
              <div className="meta">
                added {when(device.createdAt)} · last used {when(device.lastUsedAt)} ·{' '}
                {device.backedUp ? 'synced by the authenticator' : 'this device only'}
              </div>
            </div>
            <button
              type="button"
              className="danger"
              onClick={() => revoke(device)}
              disabled={!canRevoke || busy !== null}
              title={
                canRevoke
                  ? undefined
                  : 'This is the only passkey left. Add another before removing it.'
              }
            >
              {busy === device.id ? 'Removing…' : 'Remove'}
            </button>
          </li>
        ))}
      </ul>

      <button type="button" onClick={addPasskey} disabled={busy !== null}>
        {busy === 'add' ? 'Waiting for your device…' : 'Add a passkey'}
      </button>
      <p style={{ marginTop: '.9rem', fontSize: '.85rem', color: '#666' }}>
        Register as many as you like — one per device you write from. Adding or removing one asks
        you to touch an authenticator if you have not in the last 10 minutes.
      </p>

      {note && <div className="msg ok">{note}</div>}
      {error && <div className="msg err">{error}</div>}
    </section>
  );
}
