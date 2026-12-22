-- Trash: delete becomes soft. Issue #320.
--
-- A trashed post is a DRAFT with `trashed_at` set: off the site the moment it is
-- trashed (every public query already filters on status = 'published'), out of every
-- admin list but Trash, and deleted for good by the job runner 30 days later through
-- the existing permanent delete (#144). Restoring clears the column, so it comes back
-- as the draft it already is — never straight to published.
ALTER TABLE `posts` ADD `trashed_at` integer;
--> statement-breakpoint
CREATE INDEX `posts_trashed_idx` ON `posts` (`trashed_at`);
