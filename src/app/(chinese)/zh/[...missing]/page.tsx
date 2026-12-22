import type { Metadata } from 'next';
import { NotFoundContent } from '@/app/(public)/NotFoundContent';
import { WORDS } from '@/i18n/words';

/**
 * ⭐ #348. A wrong address under /zh is a 404 in Chinese, not the English one.
 *
 * ⛔ #275. The words, and not `notFound()`, whose body is empty without JavaScript. The 404
 * itself comes from src/proxy.ts, which every address under /zh passes through; `noindex`
 * is for the day it does not.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: WORDS.zh.notFound.tab, robots: { index: false } };

export default function Missing() {
  return <NotFoundContent locale="zh" />;
}
