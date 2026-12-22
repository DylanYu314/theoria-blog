-- Revisions say what made them, and carry the title and summary. Issues #302 (part 2)
-- and #317.
--
-- ⚠️ Until now a revision held only `doc_json`, so "restore" could only ever have
-- brought back the body. Old rows keep NULL title/summary and are shown as such —
-- nothing is invented for them.
--
-- `kind`: 'save' (a button), 'publish' (a save that published), 'autosave' (the
-- editor, unasked). Old rows were all made by a button, so they default to 'save'.
ALTER TABLE `post_revisions` ADD `kind` text DEFAULT 'save' NOT NULL CHECK (`kind` IN ('save', 'autosave', 'publish'));
--> statement-breakpoint
ALTER TABLE `post_revisions` ADD `title` text;
--> statement-breakpoint
ALTER TABLE `post_revisions` ADD `summary` text;
