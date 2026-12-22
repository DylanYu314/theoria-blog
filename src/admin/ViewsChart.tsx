import type { DayCount } from '@/analytics/dashboard';

/**
 * ⭐ #291. Views per day, as a hand-rolled SVG — no chart library, and no script: it is
 * drawn on the server and the hover is the browser's own `<title>` tooltip.
 *
 * One series (people), so no legend box: the heading names it. Bots are NOT a second
 * series here — they are the "excluded" control beside the chart, on purpose: two
 * measures of different size on one axis is the chart mistake to avoid.
 *
 * Marks: bars at most 24px wide, 4px rounded at the top and square at the baseline, a
 * gap between neighbours. Each day has a full-height invisible target, so a one-view
 * day is as easy to hover as the busiest. Colours are classes in ADMIN_CSS, never
 * attributes here, so the stylesheet is the one place a colour lives.
 */

const WIDTH = 720;
const HEIGHT = 200;
const LEFT = 40;
const BOTTOM = 24;
const TOP = 10;
const PLOT_W = WIDTH - LEFT - 8;
const PLOT_H = HEIGHT - TOP - BOTTOM;

/** A clean top for the y-axis: 1, 2 or 5 times a power of ten, at least the maximum. */
export function niceCeiling(max: number): number {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 5, 10]) if (step * power >= max) return step * power;
  return 10 * power;
}

/** A bar with a rounded top and a square foot. */
export function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n));
const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function ViewsChart({ days }: { days: DayCount[] }) {
  const top = niceCeiling(Math.max(0, ...days.map((d) => d.views)));
  const slot = PLOT_W / days.length;
  const barW = Math.max(2, Math.min(24, slot - 2));
  const y = (v: number) => TOP + PLOT_H - (v / top) * PLOT_H;
  const labelled = new Set([0, Math.floor((days.length - 1) / 2), days.length - 1]);

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-labelledby="views-chart-title">
        {/* ⚠️ ONE string child. Given several, React rendered this <title> empty — and
            it is the chart's accessible name. */}
        <title id="views-chart-title">
          {`Views per day by people, ${shortDay(days[0]!.day)} to ${shortDay(days.at(-1)!.day)}`}
        </title>
        {/* Whole numbers only: a tick at 2.5 views is a count nobody can have. */}
        {[0, top / 2, top].filter(Number.isInteger).map((tick) => (
          <g key={tick}>
            <line className="grid" x1={LEFT} x2={WIDTH - 8} y1={y(tick)} y2={y(tick)} />
            <text className="tick" x={LEFT - 6} y={y(tick) + 4} textAnchor="end">
              {compact(tick)}
            </text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = LEFT + i * slot + (slot - barW) / 2;
          return (
            <g key={d.day} className="day">
              <rect className="hit" x={LEFT + i * slot} y={TOP} width={slot} height={PLOT_H} />
              {d.views > 0 && <path className="mark" d={barPath(x, y(d.views), barW, TOP + PLOT_H - y(d.views))} />}
              <title>
                {`${shortDay(d.day)}: ${d.views} ${d.views === 1 ? 'view' : 'views'}` +
                  (d.botViews > 0 ? `, ${d.botViews} by bots, excluded` : '')}
              </title>
              {labelled.has(i) && (
                <text className="tick" x={LEFT + i * slot + slot / 2} y={HEIGHT - 6} textAnchor="middle">
                  {shortDay(d.day)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <details className="astable">
        <summary>As a table</summary>
        <table>
          <thead>
            <tr><th scope="col">Day (UTC)</th><th scope="col">Views</th><th scope="col">Bots, excluded</th></tr>
          </thead>
          <tbody>
            {[...days].reverse().map((d) => (
              <tr key={d.day}><th scope="row">{d.day}</th><td>{d.views}</td><td>{d.botViews}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
