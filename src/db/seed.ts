/**
 * The seed corpus and the routine that writes it, importable so a test can run
 * the real thing against a small list (#98).
 *
 * ⛔ Deliberately NOT the CLI. `cli-seed-dev.ts` calls main() at module load,
 * so importing it to test the seeding would seed fifty posts into whatever
 * DATABASE_URL happened to be set - the same reason `seed-guard.ts` is its own
 * module.
 */
import { sql } from 'drizzle-orm';
import { savePost } from './queries/publish';
import { parseCategory, parseTags } from '@/lib/taxonomy-slug';
import { createFolder, saveFolder } from './queries/folders';
import { renderPost } from '../render/publish';
import type { Db } from './client';
import { RefusedToSeed } from './seed-guard';
import type { PostStatus } from './queries/publish';

export const DAY = 86_400;

/**
 * ⚠️ Deliberately awkward, not tidy. A corpus of fifty unrelated titles would
 * flatter the list: every row would look distinct and finding one would be
 * easy. A real blog has series, near-duplicate titles, and drafts I abandoned -
 * and those are what make a chronological list hard to use.
 */
export const TITLES: [string, PostStatus][] = [
  ['Why I am building my own blog engine', 'published'],
  ['Notes on SQLite: WAL mode, and why Litestream needs it', 'published'],
  ['Notes on SQLite: pragmas I did not know I needed', 'published'],
  ['Notes on SQLite: the foreign keys that were decorative', 'published'],
  ['A control that passes for the wrong reason', 'published'],
  ['Setting up Cloudflare in front of a droplet', 'published'],
  ['Setting up Cloudflare: the WAF rules I got wrong', 'published'],
  ['What a 526 actually means', 'published'],
  ['Passkeys, part 1: what WebAuthn is doing', 'published'],
  ['Passkeys, part 2: enrolment', 'published'],
  ['Passkeys, part 3: recovery codes', 'draft'],
  ['Passkeys, part 4: losing a device', 'draft'],
  ['Docker on a shared box without disturbing the neighbour', 'published'],
  ['The hourly deploy that rolls itself back', 'published'],
  ['Reading a health endpoint properly', 'published'],
  ['On writing documentation for a version of me in a hurry', 'published'],
  ['TipTap, and what a ProseMirror document actually is', 'published'],
  ['Rendering once at publish instead of on every request', 'published'],
  ['Shiki, and why an unknown language must not throw', 'published'],
  ['The difference between a capability and a tool', 'draft'],
  ['Why my tests were green while the thing was broken', 'published'],
  ['Fixtures that overlap hide real bugs', 'published'],
  ['A denylist, never an allowlist', 'published'],
  ['What I learned from seven controls passing wrongly', 'published'],
  ['Notes on CSS: a layout I keep rewriting', 'draft'],
  ['Notes on CSS: dark mode without a flash', 'draft'],
  ['Notes on CSS: the grid I finally understood', 'archived'],
  ['An old post I no longer stand behind', 'archived'],
  ['First attempt at explaining ADRs', 'archived'],
  ['Second attempt at explaining ADRs', 'published'],
  ['Litestream to R2, end to end', 'published'],
  ['Backups I have never restored are not backups', 'published'],
  ['Restoring from R2, actually doing it', 'draft'],
  ['The rate limiter that logs nothing', 'draft'],
  ['GHCR storage grows forever', 'published'],
  ['Deleting untagged versions would have destroyed everything', 'published'],
  ['On asking what is actually present on a machine', 'published'],
  ['A mechanism with no way in is not a feature', 'published'],
  ['Squash merges and dead branches', 'published'],
  ['Conventional commits, and why I bothered', 'published'],
  ['Writing in my own voice in a public repo', 'draft'],
  ['What Phase 2 is for', 'draft'],
  ['Images: the part I have been putting off', 'draft'],
  ['SEO without becoming a different person', 'scheduled'],
  ['A reading experience worth reading', 'scheduled'],
  ['Categories, tags and series: the data model', 'scheduled'],
  ['Search on a small site', 'scheduled'],
  ['The privacy policy, and guard 3', 'draft'],
  ['One year of this', 'draft'],
  ['Notes on SQLite: full-text search with FTS5', 'published'],
  ['Notes on SQLite: bigrams for CJK', 'published'],
  ['A post with a deliberately, extravagantly, unreasonably long title that runs on well past the point where any list column could hope to contain it', 'published'],
];

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

function doc(title: string, paragraphs: number) {
  const content: unknown[] = [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: title }] },
  ];
  for (let i = 0; i < paragraphs; i += 1) {
    content.push({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text:
            `This is paragraph ${i + 1} of a seeded post. It exists so the word count ` +
            'is not zero and the reading time is plausible. The text is repetitive on ' +
            'purpose, because the point of this corpus is the shape of the list, not ' +
            'the prose in any one entry of it.',
        },
      ],
    });
  }
  return { type: 'doc', content };
}

/**
 * ⭐ How far from now each scheduled post publishes, in days (#98).
 *
 * ⛔ One of these MUST be negative. A post whose moment came and went is the
 * interesting row - it is the state I would never think to create by hand, and
 * the one most likely to be rendered wrongly. A corpus of tidy future dates
 * would test the easy half.
 *
 * ⚠️ Spread unevenly, so the list cannot be sorted correctly by accident.
 */
export const SCHEDULED_OFFSET_DAYS = [-4, 2, 11, 26];

export function scheduledForOrdinal(ordinal: number, now: number): number {
  const offset = SCHEDULED_OFFSET_DAYS[ordinal % SCHEDULED_OFFSET_DAYS.length]!;
  return now + offset * DAY;
}

/**
 * ⭐ #217. Tags, and AWKWARD ones — my rule that fifty tidy rows hide
 * the problem. Each row of this rotation is there for a reason:
 *
 *   - `SQLite` and `sqlite` on different posts: one tag, first spelling wins
 *   - `C`, `C++` and `C#`: three tags that a careless slug would make one
 *   - `数学`: a slug that needs escaping in a url
 *   - empty rows: posts with no tags at all
 *   - ⛔ every DRAFT also gets `Unpublished idea`, so one tag exists that only
 *     drafts carry — its page must 404, and a page that lists drafts is caught
 *   - `Once`, on exactly one published post: the thin tag
 */
const TAG_ROTATION: string[][] = [
  ['SQLite', 'Search'],
  ['sqlite'],
  ['Rust', 'C++'],
  ['C', 'C#'],
  ['数学', 'Maths'],
  ['maths', 'Machine Learning'],
  [],
  ['Ops'],
  [],
  ['Writing', 'ops'],
];

export function seedTagsFor(index: number, status: PostStatus, onlyPublished: boolean): string[] {
  const tags = [...TAG_ROTATION[index % TAG_ROTATION.length]!];
  if (status === 'draft') tags.push('Unpublished idea');
  if (onlyPublished) tags.push('Once');
  return tags;
}

/**
 * ⭐ #242. Categories, awkward on purpose like the tags: `Engineering` and
 * `engineering` on different posts (one category), a CJK name, uncategorised
 * posts, and ⛔ every DRAFT in `Ideas` — a category only drafts are in, whose
 * page must 404.
 */
const CATEGORY_ROTATION = ['Engineering', 'engineering', 'Life', '生活', '', 'Notes', ''];

export function seedCategoryFor(index: number, status: PostStatus): string {
  return status === 'draft' ? 'Ideas' : CATEGORY_ROTATION[index % CATEGORY_ROTATION.length]!;
}

/**
 * ⭐ #218. Folders, awkward the way the issue asked: twenty posts in ONE folder,
 * added in an order that is NEITHER date order nor its reverse, with drafts among
 * them (so a gap in the numbering would show); a CJK-named folder sharing posts
 * with it at different positions (a post with two nexts); a folder of drafts only
 * (which must 404); and an empty one (which must 404 too).
 */
export function seedFolderPlan(statuses: PostStatus[]): { name: string; indices: number[] }[] {
  const n = statuses.length;
  const scrambled = [...new Set(Array.from({ length: n }, (_, k) => (k * 17 + 3) % n))];
  const startHere = scrambled.slice(0, Math.min(20, n));
  const drafts = statuses.flatMap((status, index) => (status === 'draft' ? [index] : []));
  return [
    { name: 'Start here', indices: startHere },
    // shares its first two with Start here, in the opposite order
    { name: '数学 notes', indices: [startHere[1]!, startHere[0]!, ...scrambled.slice(20, 23)].filter((i) => i !== undefined) },
    { name: 'Drafts only', indices: drafts.slice(0, 3) },
    { name: 'Empty', indices: [] },
  ];
}

export interface SeedResult {
  seeded: number;
  /** ⭐ #218. How many folders, and how many posts each holds. */
  folders: Record<string, number>;
  counts: Record<string, number>;
  /** ⭐ #212. Which post was pinned, so the caller reports rather than guesses. */
  pinned: string | null;
}

/**
 * Writes the corpus. Returns what it wrote, so the caller reports rather than
 * guesses.
 *
 * ⭐ `scheduled_for` goes through savePost, since #318 gave it a real write path
 * — the direct UPDATE that stood in for it until then is gone, as this comment
 * promised it would be. ⚠️ One offset is still NEGATIVE: under a running server the
 * scheduled job publishes that post on its first tick, which is the "missed its
 * time" case #104 asked about, made on purpose.
 */
export async function seedPosts(
  db: Db,
  titles: [string, PostStatus][],
  now: number,
): Promise<SeedResult> {
  let seeded = 0;
  let scheduledOrdinal = 0;

  /**
   * ⭐ #212. ONE pinned post, and deliberately the OLDEST published one rather
   * than a convenient recent one.
   *
   * The whole reason pinning shipped unnoticed is that `desc(posts.pinned)` and no
   * sort at all produce identical output when the pinned post is already first by
   * date. A corpus that pins the newest post would flatter it the same way. Pinning
   * the oldest means the home page is visibly wrong the moment pinning breaks.
   *
   * ⚠️ `titles` is newest-first, so the LAST published entry is the oldest one.
   */
  let pinIndex = -1;
  for (const [index, [, status]] of titles.entries()) {
    if (status === 'published') pinIndex = index;
  }

  const firstPublished = titles.findIndex(([, status]) => status === 'published');
  const parsedTags = (index: number, status: PostStatus) => {
    const parsed = parseTags(seedTagsFor(index, status, index === firstPublished));
    if ('error' in parsed) throw new Error(`seed tags: ${parsed.error}`);
    return parsed.tags;
  };

  const parsedCategory = (index: number, status: PostStatus) => {
    const parsed = parseCategory(seedCategoryFor(index, status));
    if ('error' in parsed) throw new Error(`seed category: ${parsed.error}`);
    return parsed.category;
  };

  const ids: string[] = [];
  for (const [index, [title, status]] of titles.entries()) {
    // Spread edits over ~14 months, newest first, with uneven gaps so the
    // dates do not look generated.
    const age = Math.floor(index * 8.4 + (index % 5) * 3) * DAY;
    const updatedAt = now - age;
    const paragraphs = 3 + (index % 9);
    const rendered = await renderPost(doc(title, paragraphs));

    const scheduledFor = status === 'scheduled' ? scheduledForOrdinal(scheduledOrdinal++, now) : undefined;
    const outcome = savePost(db, {
      slug: `${slugify(title)}-${index}`,
      locale: 'en',
      title,
      summary: `A seeded post for the /admin/posts stress test (#${index + 1}).`,
      docJson: doc(title, paragraphs),
      status,
      pinned: index === pinIndex,
      tags: parsedTags(index, status),
      category: parsedCategory(index, status),
      scheduledFor,
      rendered,
      now: updatedAt,
    });

    ids.push(outcome.id);
    seeded += 1;
  }

  const folders: Record<string, number> = {};
  for (const { name, indices } of seedFolderPlan(titles.map(([, status]) => status))) {
    const made = createFolder(db, { name });
    if (!made.ok) throw new Error(`seed folder: ${made.error}`);
    const saved = saveFolder(db, { id: made.id, name, description: '', postIds: indices.map((i) => ids[i]!) });
    if (!saved.ok) throw new Error(`seed folder: ${saved.error}`);
    folders[name] = indices.length;
  }

  const counts = titles.reduce<Record<string, number>>((acc, [, status]) => {
    acc[status] = (acc[status] ?? 0) + 1;
    return acc;
  }, {});

  return { seeded, folders, counts, pinned: pinIndex >= 0 ? titles[pinIndex]![0] : null };
}

// ---------------------------------------------------------------------------
// Seeding twice (#91)
// ---------------------------------------------------------------------------

/** How many posts are already here. */
export function corpusSize(db: Db): number {
  return db.all<{ n: number }>(sql`SELECT count(*) AS n FROM posts`)[0]?.n ?? 0;
}

/**
 * ⛔ Refuses to seed on top of an existing corpus, and says what to do instead.
 *
 * Before this, the second run died on the first colliding slug with a raw
 * `SqliteError: UNIQUE constraint failed: posts.slug` and a stack trace through
 * drizzle. ⚠️ Worse than untidy: `savePost` opens a transaction PER POST, so the
 * run left the database **part-seeded** — measured at 1 row in, crash, 20 rows
 * out. "Run it again" then failed earlier, on the first post, with no hint that
 * anything had been written.
 */
export function assertEmptyCorpus(db: Db, url: string): void {
  const n = corpusSize(db);
  if (n === 0) return;

  throw new RefusedToSeed(
    `${url} already has ${n} post${n === 1 ? '' : 's'}, and seeding expects an empty database.\n\n` +
      `  start over:        rm ${url}* && DATABASE_URL=${url} npm run db:migrate\n` +
      `  or replace them:   DATABASE_URL=${url} npm run seed:dev -- --reset`,
  );
}

/**
 * Empties the corpus so it can be seeded again. Returns what it removed, so the
 * caller reports a number it was told rather than one it assumed.
 *
 * ⛔ `post_search` and `post_search_cjk` are deleted EXPLICITLY. They are FTS5
 * virtual tables written by hand, and foreign keys do not reach them - so
 * deleting only `posts` would leave orphaned index rows behind. That bloat is
 * invisible from the UI, because listAdminPosts joins the ids back to posts and
 * silently drops the ones that no longer exist. It would only surface as an
 * index growing on every reset forever.
 *
 * The relational children (translations, revisions, tags) DO cascade -
 * `foreign_keys = ON` is set per connection in client.ts.
 *
 * ⛔ AND `deleted_slugs`, which is #193 and cost me the first command of §2.4's
 * acceptance test. A slug reserved by #144's permanent delete OUTLIVES the post,
 * on purpose - that is the whole point of the table, so a new post cannot
 * quietly take over a URL somebody bookmarked. In a dev database being emptied
 * on purpose it is protecting nothing, and it blocks exactly the slugs the seed
 * is about to recreate: the seed threw part way through and left the corpus
 * half built.
 *
 * ⚠️ Only here, in the reset. Nothing else may clear a reservation.
 */
export function resetCorpus(db: Db): number {
  const removed = corpusSize(db);
  db.run(sql`DELETE FROM post_search`);
  db.run(sql`DELETE FROM post_search_cjk`);
  db.run(sql`DELETE FROM posts`);
  // ⭐ #217. post_tags cascades with the posts; the tags themselves do not, and a
  // reseed would otherwise keep the first run's spellings forever.
  db.run(sql`DELETE FROM tags`);
  db.run(sql`DELETE FROM categories`);
  // ⭐ #218. folder_posts cascades with the posts; the folders themselves do not.
  db.run(sql`DELETE FROM folders`);
  db.run(sql`DELETE FROM deleted_slugs`);
  return removed;
}
