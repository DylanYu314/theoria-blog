'use client';

import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { useEffect, useState } from 'react';

/**
 * A reading progress bar (#114).
 *
 * ⛔ No inline style and no inline <script>. §2.4 step 6 exists so the public
 * CSP can drop 'unsafe-inline' from style-src, and an inline style here would
 * put it straight back. The width is set through a CSS custom property on a
 * class that lives in post.css.
 *
 * ⚠️ A percentage cannot be expressed as a class without a rule per value. So
 * the value is ROUNDED TO 5% BUCKETS and post.css carries 21 rules keyed off
 * `data-percent`. Twenty-one rules is a cheap price for not reintroducing
 * 'unsafe-inline', and at a glance nobody can tell 62% from 60%.
 */
/** ⛔ Must match the step used to generate the rules in post.css. */
export const BUCKET = 5;

export function ReadingProgress({ locale = 'en' }: { locale?: Locale }) {
  const [percent, setPercent] = useState(0);

  useEffect(() => {
    const update = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      // ⚠️ A page shorter than the viewport has nothing to scroll. Dividing by
      // zero would give NaN and the bar would vanish rather than sit at zero.
      if (scrollable <= 0) {
        setPercent(0);
        return;
      }
      const raw = (window.scrollY / scrollable) * 100;
      // ⭐ Rounded to 5, so it maps onto one of the 21 CSS rules.
      const bucket = Math.min(100, Math.max(0, Math.round(raw / BUCKET) * BUCKET));
      setPercent(bucket);
    };

    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={WORDS[locale].progress}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      data-percent={percent}
    >
      <div className="progress-bar" data-percent={percent} />
    </div>
  );
}
