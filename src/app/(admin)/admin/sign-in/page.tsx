import { SignInForm } from '@/components/SignInForm';
import { RecoveryForm } from '@/components/RecoveryForm';

export const dynamic = 'force-dynamic';

export default function SignInPage() {
  return (
    <main>
      <h1>Sign in</h1>
      {/* ⚠️ "Touch your device" is no help at a device with nothing to touch,
          which is the whole of #145. The alternative is named right here. */}
      <p className="lede">
        No username, no password. Touch your device — or use a recovery code below.
      </p>
      <SignInForm />
      <RecoveryForm />
    </main>
  );
}
