'use client';

import { useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';

/**
 * WebAuthn registration must run in the browser - navigator.credentials.create()
 * cannot be reached from the server or from curl. That is why this page exists
 * at all: without it there is no way to enrol the first passkey.
 */
export function EnrolForm() {
  const [token, setToken] = useState('');
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function enrol(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setState('working');

    try {
      const optionsResponse = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-enrolment-token': token.trim() },
        body: JSON.stringify({ step: 'options' }),
      });

      if (optionsResponse.status === 404) {
        throw new Error(
          'Registration is closed. Either a passkey already exists, or the enrolment token is wrong.',
        );
      }
      if (!optionsResponse.ok) throw new Error('Could not start enrolment.');

      const options = await optionsResponse.json();
      const attestation = await startRegistration({ optionsJSON: options });

      const verifyResponse = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-enrolment-token': token.trim() },
        body: JSON.stringify({
          step: 'verify',
          response: attestation,
          challenge: options.challenge,
          deviceName: navigator.userAgent.slice(0, 80),
        }),
      });

      if (!verifyResponse.ok) {
        const body = await verifyResponse.json().catch(() => ({}));
        throw new Error(body.error ?? 'Enrolment could not be verified.');
      }

      setState('done');
    } catch (caught) {
      setState('idle');
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    }
  }

  if (state === 'done') {
    return (
      <div className="msg ok">
        <strong>Passkey enrolled.</strong> You are signed in.
        <p>
          Now generate your recovery codes and print them — a one-user passkey system is one lost
          device from permanent lockout.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={enrol}>
      <label htmlFor="token">Enrolment token</label>
      <input
        id="token"
        type="password"
        autoComplete="off"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        placeholder="BLOG_ENROLMENT_TOKEN from .env.prod"
        required
      />
      <button type="submit" disabled={state === 'working' || token.trim().length === 0}>
        {state === 'working' ? 'Waiting for your device…' : 'Enrol this device'}
      </button>
      {error && <div className="msg err">{error}</div>}
    </form>
  );
}
