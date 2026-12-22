-- What I have done to a translation that is not public. Issue #347.
--
-- `translation_status` says whether readers may see it. One I have edited but not finished,
-- or read and taken down again, is `machine` to them — and still mine, so nothing may
-- write over it without asking. NULL: nobody has touched what the machine wrote.
ALTER TABLE `post_translations` ADD `my_part` text CHECK (`my_part` IN ('read', 'edited'));
