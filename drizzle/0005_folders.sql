-- Folders. Issue #218, ADR-0004 D3.
--
-- ⭐ A folder is an ordered list I build, and a post can be in several at
-- different positions. `posts.series_id` is one column and cannot say that, so
-- this is a new table rather than a reuse of `series`.
--
-- ⚠️ The name lives in folder_translations, the shape tags, categories and series
-- already have, so Phase 6 can translate a folder's name without moving its url.
--
-- ⭐ `position` is NOT unique, on purpose. Saving a folder rewrites its whole
-- order in one transaction (src/db/queries/folders.ts), so inserting in the
-- middle is just a new list. A unique index would make every reorder collide
-- with itself half way through the rewrite.
CREATE TABLE `folders` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `folders_slug_idx` ON `folders` (`slug`);--> statement-breakpoint
CREATE TABLE `folder_translations` (
	`folder_id` text NOT NULL,
	`locale` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	PRIMARY KEY(`folder_id`, `locale`),
	FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `folder_posts` (
	`folder_id` text NOT NULL,
	`post_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`folder_id`, `post_id`),
	FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `folder_posts_order_idx` ON `folder_posts` (`folder_id`,`position`);--> statement-breakpoint
-- The reverse direction: which folders a post is in, for its page and its purge.
CREATE INDEX `folder_posts_post_idx` ON `folder_posts` (`post_id`);
