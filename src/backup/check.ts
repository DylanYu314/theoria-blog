import Database from 'better-sqlite3';

/**
 * ⭐ #382. Is this file a database I could run the blog from?
 *
 * ⚠️ Counts, never content: the drill's log outlives the drill.
 */
export interface BackupVerdict {
  ok: boolean;
  problems: string[];
  posts: number;
  published: number;
  migrations: number;
}

export function checkDatabase(path: string): BackupVerdict {
  const verdict: BackupVerdict = { ok: false, problems: [], posts: 0, published: 0, migrations: 0 };
  let database;
  try {
    // ⛔ fileMustExist: without it a wrong path makes an empty database, which is sound and useless.
    database = new Database(path, { fileMustExist: true });
    const integrity = database.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') verdict.problems.push('integrity_check found damage');
    if ((database.pragma('foreign_key_check') as unknown[]).length > 0) verdict.problems.push('rows point at rows that are not there');
    const count = (sql: string) => (database!.prepare(sql).get() as { n: number }).n;
    verdict.migrations = count('SELECT count(*) AS n FROM _migrations');
    verdict.posts = count('SELECT count(*) AS n FROM posts');
    verdict.published = count("SELECT count(*) AS n FROM posts WHERE status = 'published'");
    if (verdict.migrations === 0) verdict.problems.push('no migration has ever been applied to it');
  } catch (error) {
    verdict.problems.push(error instanceof Error ? error.message : String(error));
  } finally {
    database?.close();
  }
  verdict.ok = verdict.problems.length === 0;
  return verdict;
}
