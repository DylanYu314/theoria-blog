import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { registrationIsOpen } from '@/auth/webauthn';
import { EnrolForm } from '@/components/EnrolForm';

export const dynamic = 'force-dynamic';

/**
 * ⛔ Lock 1 of 4 on "only one user ever": this page does not exist once a
 * credential has been registered. 404, not 403 - no reason to confirm it is
 * there. The route handler enforces the same rule independently, because a page
 * that renders is not the same as a route that accepts.
 */
export default function EnrolPage() {
  if (!registrationIsOpen(db())) notFound();

  return (
    <main>
      <h1>Enrol the first passkey</h1>
      <p className="lede">
        This page works exactly once. After a passkey exists it returns 404, and adding another
        device requires an elevated session.
      </p>
      <EnrolForm />
    </main>
  );
}
