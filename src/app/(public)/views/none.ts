import { notFound } from 'next/navigation';
import { DEFAULT_LOCALE } from '@/publish/surfaces';

/**
 * ⛔ #348. Until I have read a first translation there is no Chinese site: its home, archive
 * and search are 404s like its posts, not empty pages. English keeps its "nothing yet".
 */
export function noneInTranslation(locale: string): void {
  if (locale !== DEFAULT_LOCALE) notFound();
}
