-- Secret preview links. Issue #319.
--
-- ⛔ Only a HASH of each token is stored. The token itself is shown to me once, when
-- the link is made, and lives only in the url I send — so a copy of this database (a
-- Litestream replica, a backup) holds no working link.
CREATE TABLE `preview_links` (
	`id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `preview_links_token_idx` ON `preview_links` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `preview_links_post_idx` ON `preview_links` (`post_id`);
