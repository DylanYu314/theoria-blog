-- ⚠️ SUPERSEDED: `post_search_cjk` is rebuilt as a BIGRAM index in
-- 0002_cjk_bigram_search.sql. The trigram tokenizer below could not match any
-- query under three characters, and most Chinese words are exactly two.
-- Everything said about `post_search` still holds. Issue #9.

-- Two full-text indexes, shipped together from the first search commit.
--
-- ⛔ `unicode61` does not segment Chinese. A zh query returns zero rows with no
-- error, which is the kind of failure found from a reader's bug report six
-- months later. Measured against SQLite 3.53.4:
--
--     unicode61  "English"   -> 1 matched
--     unicode61  "中文测试"   -> 0        <- silent
--     trigram    "中文测"     -> 1 matched
--
-- Retrofitting the second index later means a full reindex, so both go in now.
-- See docs/adr/0002-stack.md and issue #9 for the gap neither one closes
-- (a two-character CJK query misses both).
--
-- Both are app-maintained: rows are written in the same transaction as the
-- post, so an index row can never outlive the post it describes.

CREATE VIRTUAL TABLE `post_search` USING fts5(
	post_id UNINDEXED,
	locale UNINDEXED,
	title,
	summary,
	body,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `post_search_cjk` USING fts5(
	post_id UNINDEXED,
	locale UNINDEXED,
	title,
	summary,
	body,
	tokenize = 'trigram'
);
