import type BetterSqlite3 from 'better-sqlite3';

/**
 * ⭐ #118, #245, #349. Every url a ROW names: the current social cards, in each language, and
 * the thumbnails of link embeds. No document mentions these, and the sweep DELETES what nobody
 * mentions. So it is here, where a test can reach it, and not in the script.
 */
export function rowUrls(sqlite: BetterSqlite3.Database): string[] {
  const rows = sqlite
    .prepare(
      `SELECT og_image_url AS url FROM posts WHERE og_image_url IS NOT NULL
       UNION ALL SELECT og_image_url FROM post_translations WHERE og_image_url IS NOT NULL
       UNION ALL SELECT thumbnail_url FROM link_embeds WHERE thumbnail_url IS NOT NULL`,
    )
    .all() as { url: string }[];
  return rows.map((row) => row.url);
}
