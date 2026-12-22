import { asc } from 'drizzle-orm';
import type { Db } from '../client';
import { paletteValues as paletteValuesTable } from '../schema';
import { paletteCss } from '@/render/palette';
import { paletteHref } from '@/render/palette-url';
import type { PaletteValue } from '@/render/palette';

/**
 * ⭐ #149, ADR-0003. The accumulated palette, and the stylesheet made from it.
 *
 * ⛔ ONE SOURCE. The href's version and the file's bytes are both derived from
 * these rows by the same pure function, so they cannot disagree — which matters
 * more here than usual, because a version that does not change when the bytes do
 * is a stylesheet readers hold, immutable, for a year.
 */

/**
 * ⚠️ `onConflictDoNothing`, not "select then insert". The value is already there
 * most of the time — every post I write in red is the same red — and a
 * check-then-act would be two statements where one does.
 */
export function recordPaletteValues(db: Db, values: readonly PaletteValue[]): void {
  if (values.length === 0) return;
  db.insert(paletteValuesTable)
    .values(values.map((entry) => ({ kind: entry.kind, value: entry.value })))
    .onConflictDoNothing()
    .run();
}

/** ⚠️ Ordered, so the generated file's bytes — and therefore its url — are stable. */
export function paletteValues(db: Db): PaletteValue[] {
  const rows = db
    .select({ kind: paletteValuesTable.kind, value: paletteValuesTable.value })
    .from(paletteValuesTable)
    .orderBy(asc(paletteValuesTable.kind), asc(paletteValuesTable.value))
    .all();
  return rows.map((row) => ({ kind: row.kind as PaletteValue['kind'], value: row.value }));
}

export function paletteStylesheet(db: Db): { css: string; href: string } {
  const css = paletteCss(paletteValues(db));
  return { css, href: paletteHref(css) };
}
