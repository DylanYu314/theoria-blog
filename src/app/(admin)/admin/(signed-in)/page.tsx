import { notFound } from 'next/navigation';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';

export const dynamic = 'force-dynamic';

/**
 * ⭐ requireAdmin() is the authority. src/proxy.ts also checks the cookie shape,
 * but that is an optimisation - a matcher change would silently remove it, and
 * this call would still be here.
 */
export default async function AdminHome() {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  return (
    <main>
      <h1>Admin</h1>
      <p className="lede">Signed in.</p>
      <ul>
        <li>
          <a href="/admin/posts">Posts</a> — everything written, including drafts
        </li>
        <li>
          <a href="/admin/posts/new">New post</a> — write and publish
        </li>
        <li>
          <a href="/admin/security">Security</a> — passkeys and recovery codes
        </li>
      </ul>
    </main>
  );
}
