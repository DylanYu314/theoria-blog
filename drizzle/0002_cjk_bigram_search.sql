-- ⛔ Replaces the `trigram` CJK index with a BIGRAM index. Issue #9.
---
-- `trigram` cannot match a query shorter than three characters, and most
-- Chinese words are exactly two: 中文, 测试, 北京, 搜索, 文章. So a two-character
-- query returned nothing from `post_search` (wrong tokenizer) AND nothing from
-- `post_search_cjk` (too short). Both indexes, zero results, no error - the
-- exact failure the second index was added to prevent.
---
-- Measured on SQLite 3.53.4, 2000 posts / 2.4M Han characters:
---
--     MATCH "中文"      trigram  -> 0
--     MATCH "中文"*     trigram  -> 0     prefix does not rescue it
--     LIKE  %中文%      trigram  -> 1     but 8.13 ms - a full scan. FTS5's
--                                        LIKE optimisation needs 3 literal
--                                        characters too, so it falls back.
--                                        A plain TEXT column scans in 7.08 ms:
--                                        the index buys nothing.
---
-- ⭐ Instead, the app writes every adjacent pair inside each run of Han
-- characters, space-separated, and `unicode61` tokenises on those spaces:
---
--     这是一篇中文测试文章  ->  这是 是一 一篇 篇中 中文 文测 测试 试文 文章
---
-- A query becomes a PHRASE of consecutive bigrams, so FTS5's position lists do
-- the substring matching:
---
--     中文       -> "中文"                   0.023 ms   (350x the LIKE scan)
--     中文测试    -> "中文 文测 测试"
--     北京搜索引擎 -> "北京 京搜 搜索 索引 引擎"
---
-- ⚠️ A phrase, never an AND. A post containing 中文 and 测试 far apart must NOT
-- match 中文测试; that decoy is a fixture in tests/search-tokenizers.test.ts.
---
-- Index size is 8,573,785 bytes against trigram's 8,575,492 - within 0.02%. So
-- this is not a third index, it REPLACES trigram and does strictly more.
---
-- ⚠️ No `prefix=` here on purpose. `prefix='1'` doubles the index to 17.2 MB to
-- take a single-character query from 0.33 ms to 0.11 ms - and that query matches
-- every document in the corpus, so it is not a query anyone wants answered.
-- `"北"*` already works without it.
---
-- ⛔ Dropped and recreated rather than migrated: there is no content yet, and
-- doing this after Phase 1's publish transaction starts writing search rows
-- would mean reindexing real posts.

DROP TABLE IF EXISTS `post_search_cjk`;
--> statement-breakpoint
CREATE VIRTUAL TABLE `post_search_cjk` USING fts5(
	post_id UNINDEXED,
	locale UNINDEXED,
	title,
	summary,
	body,
	tokenize = 'unicode61'
);
