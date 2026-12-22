import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import {
  BOT_SILENCE_DAYS,
  WINDOWS,
  botControl,
  countries,
  countryMismatches,
  likesByPost,
  nowSeconds,
  topPosts,
  topReferrers,
  viewsOverTime,
} from '@/analytics/dashboard';
import type { BotControl, Ranked, Window } from '@/analytics/dashboard';
import { ViewsChart } from '@/admin/ViewsChart';

export const dynamic = 'force-dynamic';

/**
 * ⭐ #291, §2.8. Who reads what — for me only.
 *
 * ⛔ The counts on this page appear nowhere a reader can see: /privacy promises it, and
 * a test walks the import graph so no public page can reach the queries behind it.
 *
 * ⭐ Two controls are ON the page rather than in a test, because they are about the
 * live data: "excluded: N", which must not sit at zero for a week (§2.8), and the
 * country totals agreeing with the view totals (Part 9's Phase 4 acceptance).
 */

function parseWindow(raw: string | string[] | undefined): Window {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return (WINDOWS as readonly number[]).includes(n) ? (n as Window) : 30;
}

const number = (n: number) => n.toLocaleString('en-GB');

function RankedTable({ caption, rows, unit, empty }: { caption: string; rows: Ranked[]; unit: string; empty: string }) {
  if (rows.length === 0) return <p className="empty">{empty}</p>;
  const most = Math.max(1, ...rows.map((r) => r.value));
  return (
    <table className="ranked">
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr><th scope="col">{caption}</th><th scope="col">{unit}</th><th scope="col"><span className="visually-hidden">Bar</span></th></tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <th scope="row">{row.label}</th>
            <td>{number(row.value)}</td>
            <td><span className={`bar bar-${Math.round((row.value / most) * 20)}`} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BotTile({ control }: { control: BotControl }) {
  if (control.state === 'no-data') {
    return <div><dt>Bots excluded, last {BOT_SILENCE_DAYS} days</dt><dd>—</dd></div>;
  }
  return (
    <div className={control.state === 'silent' ? 'alarm' : undefined}>
      <dt>Bots excluded, last {BOT_SILENCE_DAYS} days</dt>
      <dd>excluded: {number(control.excluded)}</dd>
    </div>
  );
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const days = parseWindow((await searchParams).days);
  const now = nowSeconds();
  const series = viewsOverTime(db(), now, days);
  const total = series.reduce((n, d) => n + d.views, 0);
  const bots = botControl(db(), now);
  const mismatches = countryMismatches(db(), now, days);
  const liked = likesByPost(db());

  return (
    <main className="wide stats analytics">
      <h1>Analytics</h1>
      <p className="lede">
        Counted without cookies — see <a href="/privacy#views">/privacy</a>. Rolled up hourly, so today can be up to an
        hour behind. Days are UTC.
      </p>

      <nav className="filters" aria-label="Time range">
        {WINDOWS.map((w) => (
          <a key={w} href={`/admin/analytics?days=${w}`} aria-current={w === days ? 'page' : undefined}>
            Last {w} days
          </a>
        ))}
      </nav>

      <dl className="statgrid">
        <div><dt>Views, last {days} days</dt><dd>{number(total)}</dd></div>
        <div><dt>Likes, all time</dt><dd>{number(liked.total)}</dd></div>
        <BotTile control={bots} />
      </dl>

      {bots.state === 'silent' && (
        <p className="msg warn" role="alert">
          ⚠️ <strong>No bot has been excluded in {BOT_SILENCE_DAYS} days.</strong> That means the filter is broken, not
          that the internet changed (§2.8). Check that <code>isbot</code> still runs in <code>recordView</code>.
        </p>
      )}
      {bots.state === 'too-few' && (
        <p className="hint">
          Too few readers to judge the bot filter: {bots.daysWithViews} of the last {BOT_SILENCE_DAYS} days had a view.
          Zero bots means something once every day has one.
        </p>
      )}

      <h2>Views per day</h2>
      <ViewsChart days={series} />

      {mismatches.length === 0 ? (
        <p className="hint control-ok">✓ Country totals equal view totals on every day shown.</p>
      ) : (
        <div className="msg warn" role="alert">
          ⚠️ <strong>Country totals disagree with view totals</strong> — the geo path is losing rows:
          <ul>
            {mismatches.map((m) => (
              <li key={m.day}>{m.day}: {m.views} views, {m.byCountry} by country</li>
            ))}
          </ul>
        </div>
      )}

      <h2>Top posts</h2>
      <RankedTable caption="Post" unit="Views" rows={topPosts(db(), now, days)} empty="No views in this range." />

      <h2>Where readers came from</h2>
      <RankedTable caption="Site" unit="Views" rows={topReferrers(db(), now, days)} empty="No views in this range." />

      <h2>Countries</h2>
      <RankedTable caption="Country" unit="Views" rows={countries(db(), now, days)} empty="No views in this range." />

      <h2>Most liked</h2>
      <RankedTable caption="Post" unit="Likes" rows={liked.posts} empty="No likes yet." />
    </main>
  );
}
