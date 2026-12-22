-- Link embeds. Issue #245, §2.2 and §2.4.
--
-- ⭐ What a link looked like when I last published: title, description, site, and
-- a thumbnail RE-HOSTED to R2 — never the provider's url, so reading a post sends
-- nothing to a third party. ⛔ The provider's `html` is never stored: YouTube
-- becomes our own player, everything else a card.
--
-- ⚠️ Keyed by a hash of the url, so a long url is not the primary key, and with an
-- `expires_at`: a card is refreshed by a publish after it expires, never on a read.
-- The published HTML is rendered once, so a stale row changes no page by itself.
CREATE TABLE `link_embeds` (
	`url_hash` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`kind` text NOT NULL,
	`video_id` text,
	`title` text,
	`description` text,
	`site_name` text,
	`thumbnail_url` text,
	`fetched_at` integer DEFAULT (unixepoch()) NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT "link_embeds_kind" CHECK(`kind` IN ('youtube', 'link'))
);
