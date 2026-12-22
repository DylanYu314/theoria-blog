-- Permanent delete, and the slug it leaves behind. Issue #144.
--
-- ⛔ WHY A TABLE RATHER THAN JUST DELETING THE ROW.
--
-- Archive was the only way to take a post down, and it is the right tool for
-- something I might want back. It is the wrong tool for a post that should
-- never have existed. But a published post has been at a public URL, and
-- deleting the row alone makes that URL answer 404 - "there is nothing here,
-- and there may never have been".
--
-- 410 is the honest answer: it existed, and it is deliberately gone. Search
-- engines drop a 410 faster than a 404, and the row is also what keeps the slug
-- RESERVED, so a new post months later cannot quietly take over a URL someone
-- bookmarked and land them on something unrelated.
--
-- ⚠️ `slug` is the primary key, not a post id. The post is gone; the slug is
-- the only thing a request can be matched against.
--
-- ⚠️ post_search and post_search_cjk are FTS5 virtual tables with no foreign
-- keys and no triggers, so nothing here cleans them up. The delete does it
-- explicitly, in the same transaction. See src/db/queries/delete-post.ts.
CREATE TABLE `deleted_slugs` (
	`slug` text PRIMARY KEY NOT NULL,
	`title` text,
	`was_published` integer DEFAULT 0 NOT NULL,
	`deleted_at` integer DEFAULT (unixepoch()) NOT NULL
);
