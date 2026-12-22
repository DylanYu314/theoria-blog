'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { startAuthentication } from '@simplewebauthn/browser';

export function SignInForm() {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'working'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setError(null);
    setState('working');

    try {
      const optionsResponse = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ step: 'options' }),
      });
      if (!optionsResponse.ok) throw new Error('Could not start sign-in.');

      const options = await optionsResponse.json();
      const assertion = await startAuthentication({ optionsJSON: options });

      const verifyResponse = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ step: 'verify', response: assertion, challenge: options.challenge }),
      });

      // One generic message: an unknown credential and a bad assertion must be
      // indistinguishable from outside.
      if (!verifyResponse.ok) throw new Error('That passkey was not accepted.');

      // refresh() so the server components re-render with the new session
      // cookie; push() alone can serve a cached logged-out render.
      router.refresh();
      router.push('/admin');
    } catch (caught) {
      setState('idle');
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    }
  }

  return (
    <>
      <button type="button" onClick={signIn} disabled={state === 'working'}>
        {state === 'working' ? 'Waiting for your device…' : 'Sign in with passkey'}
      </button>
      {error && <div className="msg err">{error}</div>}
    </>
  );
}
