-- Likes, without cookies. Issue #290, §2.2 and §2.8.
--
-- ⛔ `like_salts` is the privacy argument, exactly as `visitor_salts` is for views — but
-- per 30-DAY EPOCH, not per day, because a like has to stay deduplicated longer than a
-- view does. A visitor's hash is hmac(salt_for(epoch), ip + '|' + user-agent); the salt
-- is 32 random bytes made on the first like of an epoch and HARD-DELETED by the job
-- runner when that epoch ends. After that, the stored hashes cannot be recomputed from
-- an address or joined to the next epoch's. The address is never written to disk.
CREATE TABLE `like_salts` (
	`epoch` integer PRIMARY KEY NOT NULL,
	`salt` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
-- ⭐ One row per post, per visitor, per epoch: liking twice is one like, and the
-- primary key is what says so (`INSERT … ON CONFLICT DO NOTHING`). The count a reader
-- sees is count(*) by post_id, which the key's leading column serves.
CREATE TABLE `likes` (
	`post_id` text NOT NULL,
	`epoch` integer NOT NULL,
	`visitor_hash` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY(`post_id`, `epoch`, `visitor_hash`),
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE cascade
);
