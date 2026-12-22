-- The social card of a translation. Issue #349.
--
-- The English one stays on `posts.og_image_url`, where it has been since #118. A card shows a
-- title, and each language has its own.
ALTER TABLE `post_translations` ADD `og_image_url` text;
