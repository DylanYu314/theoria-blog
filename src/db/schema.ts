import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * Schema v1. See docs/adr/0001-architecture.md - every published page is read
 * from these tables at request time, so the indexes here are on the hot path.
 *
 * Timestamps are unix epoch seconds (integer), not ISO strings: SQLite compares
 * and indexes integers directly, and there is no timezone to get wrong.
 */

const now = sql`(unixepoch())`;

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [uniqueIndex('categories_slug_idx').on(t.slug)]);

export const series = sqliteTable('series', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [uniqueIndex('series_slug_idx').on(t.slug)]);

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [uniqueIndex('tags_slug_idx').on(t.slug)]);

export const posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  /** ⭐ #409. `private` is finished and mine; with a `scheduled_for`, the job opens it then. */
  status: text('status', { enum: ['draft', 'scheduled', 'private', 'published', 'archived'] })
    .notNull()
    .default('draft'),
  categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
  seriesId: text('series_id').references(() => series.id, { onDelete: 'set null' }),
  parentPostId: text('parent_post_id'),
  seriesOrdinal: integer('series_ordinal'),
  previewToken: text('preview_token'),
  publishedAt: integer('published_at'),
  scheduledFor: integer('scheduled_for'),
  ogImageUrl: text('og_image_url'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull().default(now),
  updatedAt: integer('updated_at').notNull().default(now),
  /** ⭐ #320, drizzle/0011. Set while the post is in Trash; it is then always a draft. */
  trashedAt: integer('trashed_at'),
}, (t) => [
  uniqueIndex('posts_slug_idx').on(t.slug),
  uniqueIndex('posts_preview_token_idx').on(t.previewToken),
  // The public list query: published posts, newest first.
  index('posts_status_published_idx').on(t.status, t.publishedAt),
  index('posts_series_idx').on(t.seriesId, t.seriesOrdinal),
  index('posts_parent_idx').on(t.parentPostId),
  // The scheduled-publishing sweep.
  index('posts_status_scheduled_idx').on(t.status, t.scheduledFor),
  // ⭐ #320. The 30-day Trash sweep.
  index('posts_trashed_idx').on(t.trashedAt),
]);

/**
 * The source-language body lives here too, as the row whose translationStatus
 * is 'source'. That is deliberate: one code path renders every locale, rather
 * than one path for the original and another for translations.
 *
 * `html` is rendered once at publish and stored. See ADR-0001.
 */
export const postTranslations = sqliteTable('post_translations', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  title: text('title').notNull(),
  summary: text('summary'),
  docJson: text('doc_json').notNull(),
  html: text('html').notNull(),
  plainText: text('plain_text').notNull(),
  tocJson: text('toc_json'),
  wordCount: integer('word_count').notNull().default(0),
  readingSeconds: integer('reading_seconds').notNull().default(0),
  translationStatus: text('translation_status', {
    enum: ['source', 'machine', 'reviewed', 'human', 'stale'],
  }).notNull().default('source'),
  sourceRevisionId: text('source_revision_id'),
  /** ⭐ #346. JSON: the blocks a translator broke, for the review. */
  translationNotes: text('translation_notes'),
  /** ⭐ #347. What I did to one that is not public. NULL: only the machine has touched it. */
  myPart: text('my_part', { enum: ['read', 'edited'] }),
  /** ⭐ #349. A translation's social card. ⚠️ The English one is on `posts`. */
  ogImageUrl: text('og_image_url'),
  createdAt: integer('created_at').notNull().default(now),
  updatedAt: integer('updated_at').notNull().default(now),
}, (t) => [uniqueIndex('post_translations_post_locale_idx').on(t.postId, t.locale)]);

/**
 * Every save. Written often, read almost never - which is why doc_json is a
 * compressed BLOB here while post_translations.html is not. The `codec` column
 * exists so the compression format can change later without migrating every
 * row.
 */
export const postRevisions = sqliteTable('post_revisions', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  docJson: text('doc_json').notNull(),
  codec: text('codec', { enum: ['none', 'br'] }).notNull().default('none'),
  createdAt: integer('created_at').notNull().default(now),
  /** ⭐ #302/#317, drizzle/0009. What made it: a button, a publish, or the editor unasked. */
  kind: text('kind', { enum: ['save', 'autosave', 'publish'] }).notNull().default('save'),
  /** NULL on rows written before 0009, which held only the body. */
  title: text('title'),
  summary: text('summary'),
}, (t) => [index('post_revisions_post_locale_created_idx').on(t.postId, t.locale, t.createdAt)]);

/**
 * Slugs of posts deleted permanently (#144).
 *
 * ⛔ Deleting the row is not enough. A published post has been at a public URL,
 * and a bare delete makes that URL answer 404 - "there is nothing here, and
 * there may never have been". This table is what lets it answer **410 Gone**,
 * and what keeps the slug reserved so a new post cannot silently take over a URL
 * someone bookmarked.
 *
 * ⚠️ Keyed by SLUG, not by post id. The post is gone; the slug is the only thing
 * an incoming request can be matched against.
 */
export const deletedSlugs = sqliteTable('deleted_slugs', {
  slug: text('slug').primaryKey(),
  /** Kept only so the admin list can say what the reserved slug used to be. */
  title: text('title'),
  /** ⚠️ A draft never had a public URL, so there is nothing for 410 to mean. */
  wasPublished: integer('was_published', { mode: 'boolean' }).notNull().default(false),
  deletedAt: integer('deleted_at').notNull().default(now),
});

export const postTags = sqliteTable('post_tags', {
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  tagId: text('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
}, (t) => [
  primaryKey({ columns: [t.postId, t.tagId] }),
  // Both directions: the reverse index is what drives related-posts.
  index('post_tags_tag_idx').on(t.tagId, t.postId),
]);

export const categoryTranslations = sqliteTable('category_translations', {
  categoryId: text('category_id').notNull().references(() => categories.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  name: text('name').notNull(),
  description: text('description'),
}, (t) => [primaryKey({ columns: [t.categoryId, t.locale] })]);

export const seriesTranslations = sqliteTable('series_translations', {
  seriesId: text('series_id').notNull().references(() => series.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  name: text('name').notNull(),
  description: text('description'),
}, (t) => [primaryKey({ columns: [t.seriesId, t.locale] })]);

export const tagTranslations = sqliteTable('tag_translations', {
  tagId: text('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  name: text('name').notNull(),
}, (t) => [primaryKey({ columns: [t.tagId, t.locale] })]);

/**
 * ⭐ #218, ADR-0004 D3. An ordered list I build — see drizzle/0005_folders.sql
 * for why `position` is deliberately not unique.
 */
export const folders = sqliteTable('folders', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  createdAt: integer('created_at').notNull().default(now),
  updatedAt: integer('updated_at').notNull().default(now),
}, (t) => [uniqueIndex('folders_slug_idx').on(t.slug)]);

export const folderTranslations = sqliteTable('folder_translations', {
  folderId: text('folder_id').notNull().references(() => folders.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  name: text('name').notNull(),
  description: text('description'),
}, (t) => [primaryKey({ columns: [t.folderId, t.locale] })]);

export const folderPosts = sqliteTable('folder_posts', {
  folderId: text('folder_id').notNull().references(() => folders.id, { onDelete: 'cascade' }),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
}, (t) => [
  primaryKey({ columns: [t.folderId, t.postId] }),
  index('folder_posts_order_idx').on(t.folderId, t.position),
  index('folder_posts_post_idx').on(t.postId),
]);

/**
 * ⭐ #245. What a link looked like when last fetched — see drizzle/0006_link_embeds.sql.
 * ⛔ `thumbnail_url` is on the media host or null, never a provider's.
 */
export const linkEmbeds = sqliteTable('link_embeds', {
  urlHash: text('url_hash').primaryKey(),
  url: text('url').notNull(),
  kind: text('kind', { enum: ['youtube', 'link'] }).notNull(),
  videoId: text('video_id'),
  title: text('title'),
  description: text('description'),
  siteName: text('site_name'),
  thumbnailUrl: text('thumbnail_url'),
  fetchedAt: integer('fetched_at').notNull().default(now),
  expiresAt: integer('expires_at').notNull(),
}, (t) => [check('link_embeds_kind', sql`${t.kind} IN ('youtube', 'link')`)]);

// ---------------------------------------------------------------------------
// Views — #289, §2.8. See drizzle/0007_views.sql for why each table is shaped as it is.
// ---------------------------------------------------------------------------

export const visitorSalts = sqliteTable('visitor_salts', {
  day: text('day').primaryKey(),
  salt: text('salt').notNull(),
  createdAt: integer('created_at').notNull().default(now),
});

export const viewUnique = sqliteTable('view_unique', {
  day: text('day').notNull(),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  visitorHash: text('visitor_hash').notNull(),
  referrerHost: text('referrer_host').notNull().default(''),
  country: text('country').notNull().default('XX'),
  isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [
  primaryKey({ columns: [t.day, t.postId, t.visitorHash] }),
  index('view_unique_post_day_idx').on(t.postId, t.day),
]);

export const viewDaily = sqliteTable('view_daily', {
  day: text('day').notNull(),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  views: integer('views').notNull().default(0),
  botViews: integer('bot_views').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.day, t.postId] })]);

export const referrerDaily = sqliteTable('referrer_daily', {
  day: text('day').notNull(),
  host: text('host').notNull(),
  views: integer('views').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.day, t.host] })]);

export const countryDaily = sqliteTable('country_daily', {
  day: text('day').notNull(),
  country: text('country').notNull(),
  views: integer('views').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.day, t.country] })]);

// ---------------------------------------------------------------------------
// Likes — #290. See drizzle/0008_likes.sql: the salt is per 30-day epoch.
// ---------------------------------------------------------------------------

export const likeSalts = sqliteTable('like_salts', {
  epoch: integer('epoch').primaryKey(),
  salt: text('salt').notNull(),
  createdAt: integer('created_at').notNull().default(now),
});

export const likes = sqliteTable('likes', {
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  epoch: integer('epoch').notNull(),
  visitorHash: text('visitor_hash').notNull(),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [primaryKey({ columns: [t.postId, t.epoch, t.visitorHash] })]);

// ---------------------------------------------------------------------------
// Preview links — #319. Only the token's hash; see drizzle/0010_preview_links.sql.
// ---------------------------------------------------------------------------

export const previewLinks = sqliteTable('preview_links', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  createdAt: integer('created_at').notNull().default(now),
  expiresAt: integer('expires_at').notNull(),
  revokedAt: integer('revoked_at'),
}, (t) => [uniqueIndex('preview_links_token_idx').on(t.tokenHash), index('preview_links_post_idx').on(t.postId)]);

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/**
 * "Only one user ever" is a database constraint first and application logic
 * second. The CHECK is the lock that cannot be bypassed by a route I forget to
 * guard, a migration I write badly, or a future me in a hurry.
 */
export const adminUser = sqliteTable('admin_user', {
  id: integer('id').primaryKey(),
  displayName: text('display_name').notNull(),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [check('admin_user_singleton', sql`${t.id} = 1`)]);

export const webauthnCredentials = sqliteTable('webauthn_credentials', {
  id: text('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => adminUser.id, { onDelete: 'cascade' }),
  publicKey: text('public_key').notNull(),
  counter: integer('counter').notNull().default(0),
  transports: text('transports'),
  deviceName: text('device_name'),
  backedUp: integer('backed_up', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull().default(now),
  lastUsedAt: integer('last_used_at'),
}, (t) => [index('webauthn_credentials_user_idx').on(t.userId)]);

/** Single-use, server-side, 5 minutes. Never trust a challenge the client kept. */
export const webauthnChallenges = sqliteTable('webauthn_challenges', {
  id: text('id').primaryKey(),
  challenge: text('challenge').notNull(),
  kind: text('kind', { enum: ['registration', 'authentication'] }).notNull(),
  expiresAt: integer('expires_at').notNull(),
  consumedAt: integer('consumed_at'),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [index('webauthn_challenges_expires_idx').on(t.expiresAt)]);

/** Ten codes, argon2id-hashed, shown once. The hash is stored, never the code. */
export const recoveryCodes = sqliteTable('recovery_codes', {
  id: text('id').primaryKey(),
  codeHash: text('code_hash').notNull(),
  usedAt: integer('used_at'),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [index('recovery_codes_used_idx').on(t.usedAt)]);

/**
 * Opaque token; only its SHA-256 is stored, so a database leak does not hand
 * anyone a live session. `scope` is what keeps a recovery session out of the
 * editor: it can reach /admin/security and nothing else.
 */
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull(),
  scope: text('scope', { enum: ['full', 'recovery'] }).notNull().default('full'),
  elevatedUntil: integer('elevated_until'),
  expiresAt: integer('expires_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull().default(now),
  revokedAt: integer('revoked_at'),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [
  uniqueIndex('sessions_token_hash_idx').on(t.tokenHash),
  index('sessions_expires_idx').on(t.expiresAt),
]);

export const authAttempts = sqliteTable('auth_attempts', {
  id: text('id').primaryKey(),
  ipHash: text('ip_hash').notNull(),
  kind: text('kind', { enum: ['webauthn', 'recovery'] }).notNull(),
  succeeded: integer('succeeded', { mode: 'boolean' }).notNull(),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [index('auth_attempts_ip_created_idx').on(t.ipHash, t.createdAt)]);

// ---------------------------------------------------------------------------
// Infrastructure
// ---------------------------------------------------------------------------

export const jobs = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  payload: text('payload'),
  status: text('status', { enum: ['pending', 'running', 'done', 'failed'] })
    .notNull()
    .default('pending'),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  runAfter: integer('run_after').notNull().default(now),
  createdAt: integer('created_at').notNull().default(now),
}, (t) => [index('jobs_status_run_after_idx').on(t.status, t.runAfter)]);

/** Site title, bio, social links - so changing copy never needs a deploy. */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull().default(now),
});

/**
 * ⭐ #149. Every colour and size any post has ever used, so palette.css can
 * carry a rule for each. ⛔ Append-only - see drizzle/0004_palette_values.sql
 * for why removing one is a correctness problem, not a tidy-up.
 */
export const paletteValues = sqliteTable('palette_values', {
  kind: text('kind').notNull(),
  value: text('value').notNull(),
  firstSeenAt: integer('first_seen_at').notNull().default(now),
}, (t) => [primaryKey({ columns: [t.kind, t.value] })]);
