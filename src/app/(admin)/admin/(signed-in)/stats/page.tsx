import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { storageStats, writingStats } from '@/db/queries/stats';

export const dynamic = 'force-dynamic';

const number = (n: number) => n.toLocaleString('en-GB');
const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(bytes < 10_485_760 ? 2 : 1)} MB`;

function monthLabel(key: string): string {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * ⭐ #287. What I have written, and how much room it takes.
 *
 * ⚠️ The bars are plain elements sized by a CLASS — `.bar-N` for N in 0…20 — never an
 * inline style: the admin CSP allows inline styles, but a habit that only works on one
 * side of the site is a habit that leaks to the other.
 */
export default async function StatsPage() {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const writing = writingStats(db());
  const storage = storageStats(db().$client);
  const busiest = Math.max(1, ...writing.perMonth.map((m) => m.posts));

  return (
    <main className="wide stats">
      <h1>Stats</h1>
      <p className="lede">Published posts only, by the date each was first published (UTC).</p>

      <dl className="statgrid">
        <div><dt>Posts</dt><dd>{number(writing.posts)}</dd></div>
        <div><dt>Words</dt><dd>{number(writing.totalWords)}</dd></div>
        <div><dt>Words per post</dt><dd>{number(writing.wordsPerPost)}</dd></div>
        <div><dt>Current streak</dt><dd>{writing.streaks.current} {writing.streaks.current === 1 ? 'week' : 'weeks'}</dd></div>
        <div><dt>Longest streak</dt><dd>{writing.streaks.longest} {writing.streaks.longest === 1 ? 'week' : 'weeks'}</dd></div>
      </dl>
      <p className="hint">A streak is weeks in a row with at least one post. This week counts once it has one; until then the streak runs to last week.</p>

      <h2>Posts per month</h2>
      {writing.perMonth.length === 0 ? (
        <p className="empty">Nothing published yet.</p>
      ) : (
        <table className="permonth">
          <thead>
            <tr><th scope="col">Month</th><th scope="col">Posts</th><th scope="col">Words</th><th scope="col"><span className="visually-hidden">Bar</span></th></tr>
          </thead>
          <tbody>
            {[...writing.perMonth].reverse().map((month) => (
              <tr key={month.month}>
                <th scope="row">{monthLabel(month.month)}</th>
                <td>{month.posts}</td>
                <td>{number(month.words)}</td>
                <td><span className={`bar bar-${Math.round((month.posts / busiest) * 20)}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>The database</h2>
      <p>
        {megabytes(storage.bytes)} in all. ⚠️ §2.2 says this starts to matter at 500 MB.
      </p>
      <table className="storage">
        <thead><tr><th scope="col">Table, with its indexes</th><th scope="col">Size</th></tr></thead>
        <tbody>
          {storage.tables.map((table) => (
            <tr key={table.name}><th scope="row"><code>{table.name}</code></th><td>{megabytes(table.bytes)}</td></tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
