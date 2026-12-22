-- Views, counted without cookies. Issue #289, §2.8.
--
-- ⛔ `visitor_salts` is the whole privacy argument. A visitor's hash is
-- hmac(salt_for(day), ip + '|' + user-agent); the salt is 32 random bytes made on the
-- first view of a UTC day and HARD-DELETED after 48 hours by the job runner (#288).
-- Once it is gone nobody, me included, can turn a hash back into an address, and one
-- day's hashes cannot be joined to the next's. The raw address is never written to
-- disk at all.
CREATE TABLE `visitor_salts` (
	`day` text PRIMARY KEY NOT NULL,
	`salt` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
-- ⭐ One row per visitor, per post, per day — so a reload is not a second view. §2.2
-- also names a per-hit `view_events`; a table of every reload is one nothing reads,
-- so this IS the event table. Pruned after 90 days; the daily rollups below are kept.
--
-- ⚠️ A bot's view is STORED with is_bot = 1, never dropped: "excluded: N" on the
-- dashboard is the control that the filter works (§2.8).
CREATE TABLE `view_unique` (
	`day` text NOT NULL,
	`post_id` text NOT NULL,
	`visitor_hash` text NOT NULL,
	`referrer_host` text DEFAULT '' NOT NULL,
	`country` text DEFAULT 'XX' NOT NULL,
	`is_bot` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY(`day`, `post_id`, `visitor_hash`),
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `view_unique_post_day_idx` ON `view_unique` (`post_id`,`day`);--> statement-breakpoint
-- The nightly rollups. Human views only in `views`; bots counted apart.
CREATE TABLE `view_daily` (
	`day` text NOT NULL,
	`post_id` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	`bot_views` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`day`, `post_id`),
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `referrer_daily` (
	`day` text NOT NULL,
	`host` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`day`, `host`)
);
--> statement-breakpoint
CREATE TABLE `country_daily` (
	`day` text NOT NULL,
	`country` text NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`day`, `country`)
);
