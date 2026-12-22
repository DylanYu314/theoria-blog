-- The generated palette. Issue #149, ADR-0003.
--
-- ⭐ WHY A TABLE RATHER THAN A FILE ON DISK.
--
-- Publishing must never require a rebuild or a redeploy, and the container's
-- filesystem is not where durable state lives - Litestream replicates the
-- database, not the image. A row is replicated; a written file is lost the next
-- time the container is recreated, which auto-deploy does every hour it finds a
-- new image.
--
-- ⛔ NOTHING IS EVER DELETED FROM THIS TABLE, and that is a correctness
-- requirement rather than laziness. HTML is cached at the edge for an hour, and
-- rendered HTML is stored at publish - so a page referencing .tc-a3b7c1 can
-- outlive the last post that uses that colour. Remove the rule and those pages
-- render that text unstyled, with nothing to notice, because the page is
-- otherwise fine.
--
-- At 25 bytes a rule, a thousand distinct colours across the blog's whole
-- history is 25 KB. Pruning is safe only after a full edge purge, never before.
--
-- ⚠️ The VALUE is stored, not the class name. The class is a pure function of
-- the value (#a3b7c1 -> tc-a3b7c1), so storing both would be storing the same
-- fact twice and inviting them to disagree.
CREATE TABLE `palette_values` (
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`first_seen_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY (`kind`, `value`)
);
