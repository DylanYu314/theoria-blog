'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * ⛔ This exists because the mechanism had no way in. POST /api/auth/recovery
 * was built and tested in #8, and the only thing pointing at it sent me to
 * /admin/security - a page that 404s when I have no session, which is precisely
 * the state a recovery code is for. Ten printed codes and nowhere to type one.
 *
 * Same class as the recovery-codes command that could not run on the droplet
 * and found the same way: by following my own instructions
 * instead of reading them.
 *
 * /admin/sign-in is the only admin page reachable logged out, so it lives here.
 *
 * ⛔ #145. That fix gave the mechanism a way in. This one is about the way in
 * being findable: it was a 0.9rem #666 inline link under the sign-in button, and
 * I went looking for it, with the printed codes in my hand, and did not find it.
 *
 * ⚠️ The one moment this is needed is the moment I am locked out, on a device
 * that cannot sign in, and not calm. That is the worst possible moment to be
 * hunting for a low-contrast link, so it is a labelled section with a heading
 * now, not a footnote.
 */
export function RecoveryForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [state, setState] = useState<'idle' | 'working'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function redeem(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setState('working');

    try {
      const response = await fetch('/api/auth/recovery', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      });

      if (!response.ok) throw new Error('That code was not accepted.');

      router.refresh();
      router.push('/admin/security');
    } catch (caught) {
      setState('idle');
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    }
  }

  if (!open) {
    return (
      <section className="otherway">
        <h2>No passkey on this device?</h2>
        <p>
          If your passkey is synced — iCloud Keychain, Google Password Manager, a password manager —
          it is already here: press <strong>Sign in with passkey</strong> above and pick it. If it
          lives on one device only, use a recovery code.
        </p>
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          Use a recovery code
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={redeem} className="otherway">
      <h2>Recovery code</h2>
      <label htmlFor="code">One of the ten codes I printed</label>
      <input
        id="code"
        type="text"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="XXXXX-XXXXX"
        required
      />
      <span className="row">
        <button type="submit" disabled={state === 'working' || code.trim().length === 0}>
          {state === 'working' ? 'Checking…' : 'Redeem code'}
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>
          Back
        </button>
      </span>
      <p className="meta">
        A code works once, and takes you to Security only — where you can register a new passkey for
        this device. Redeeming one signs out every other session.
      </p>
      {error && <div className="msg err">{error}</div>}
    </form>
  );
}
