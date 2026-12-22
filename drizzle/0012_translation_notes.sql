-- What a machine translation needs me to look at. Issue #346.
--
-- A block whose links and formatting did not survive the translator is saved as plain
-- words. Which blocks those were is known only at that moment, so it is written down
-- here, as JSON, for the review (#347). NULL: nothing to look at.
ALTER TABLE `post_translations` ADD `translation_notes` text;
