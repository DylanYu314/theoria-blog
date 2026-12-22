# 0004 — Tags, categories and folders

## Status

**Accepted — 2026-10-19.** The three choices in it are mine, asked and answered that
day: tags are **free text, matched by slug**; there are **categories as well as
tags**; a post can be in **many folders**. Everything else follows from those and
from #154's rule for urls.

⚠️ Accepted, not built. #217 (tags) is first and is built with this ADR; #242
(categories) and #218 (folders) follow it.

## Context

Phase 3 is *structure and findability*. A reader arriving at one post has no way to
find the others like it, and at fifty posts a chronological list is a wall (#216).

**What already exists, which I had wrong.** #217 said "no tags, no categories, no
join table". Migration `0000` created `tags`, `tag_translations`, `post_tags` (both
index directions), `categories`, `category_translations`, `series`,
`series_translations`, and on `posts` the columns `category_id`, `series_id`,
`series_ordinal` and `parent_post_id`. **Nothing reads or writes any of them** — the
pinning shape (#212): a mechanism with no way in.

**What I asked for:**

| | tags (#217) | categories (#242) | folders (#218) |
|---|---|---|---|
| per post | any number | one, or none | any number |
| order | none — dates | none — dates | ⭐ **mine, explicit** |
| reading | browse | browse | next, next, next |

**Three constraints already decided elsewhere:**

- ⛔ **#154: an old url 404s.** A permanently deleted post's slug is reserved, and
  nothing answers 410. A tag, category or folder page is a url too.
- ⛔ **Search Console is verified and indexing** (#120), so a url I publish and later
  break is a real cost, not a hypothetical one.
- ⛔ **The edge holds every public page for an hour**, and the free plan purges by url
  only — so whatever a publish can change must be listed by `surfacesFor()`, or it is
  stale for exactly one TTL with nothing to say so.

## Decision

### D1. A tag is free text; its slug is its identity

I type tags on the post. The form suggests the ones I have used before. Two names that
make the same slug **are the same tag** — `Maths` and `maths` are one — and the first
spelling is the one shown everywhere.

**The slug rule**, one function for all three kinds:

| | becomes |
|---|---|
| letters and digits, in **any** script | kept, lower-cased — `数学` stays `数学` |
| `+` | kept — `C++` is `c++`, not `c` |
| `#` | `-sharp` — `C#` is `c-sharp`, not `c` |
| anything else, in runs | one `-`, trimmed from the ends |
| nothing left | ⛔ refused — `!!!` is not a tag |

⚠️ The `+` and `#` rows exist because without them `C`, `C++` and `C#` are one tag.
That is the near-duplicate failure in the other direction: not two spellings of one
thing, but three things under one name.

### D2. A category is one per post, created where I write

`posts.category_id`, nullable, as `0000` built it. Picked in the post form from the
categories that exist, or typed to make a new one. Same slug rule.

### D3. A folder is its own table, and `series` stays unused

A folder is an ordered list I build, and a post can be in several at different
positions. `posts.series_id` is a single column, so it cannot say that. **New tables:**
`folders` (id, slug, name) and `folder_posts` (folder_id, post_id, position).

⚠️ **Not a reuse of `series`.** A table called `series` that the interface calls
"folder" is a translation every future reader of the code has to make. The `series`
tables and `posts.series_id`, `series_ordinal` and `parent_post_id` stay as they are —
unused, nullable, costing nothing. Dropping them means rebuilding `posts`, the table
every page reads, to remove columns nothing touches.

**"Next" inside a folder** follows the folder **only when the url says which**:
`/posts/<slug>?folder=<folder-slug>`. A post in two folders has two different nexts,
so the folder cannot be inferred from the post. Arriving any other way, prev/next stays
chronological, exactly as #133 built it. A `?folder=` naming a folder the post is not
in is ignored, not an error.

### D4. Urls, and what happens when one stops meaning anything

```
/tags/<slug>     /categories/<slug>     /folders/<slug>
```

- ⛔ **A listing with no published post 404s.** A tag on drafts only, an emptied
  category, a folder of archived posts. A page that lists nothing is the thin page
  that makes a site look abandoned
- ⛔ **A removed or renamed one 404s**, the way #154 decided for posts. There is no
  redirect table
- there is **no rename** for tags in this phase. A tag goes away when no post carries
  it; its row stays, and its page 404s

### D5. None of them are in the sitemap

The sitemap lists posts. Tag, category and folder pages are **navigation** — a crawler
finds them by following the links on every post, which is how a reader finds them too.

⭐ This sidesteps #217's worry entirely: a tag with one post is a thin page *in a
sitemap*, where I am asking for it to be indexed. Linked from a post, it is a link.

### D6. Publishing purges the taxonomy the post had BEFORE and AFTER

⛔ Removing a tag from a post changes **that tag's** page — it listed the post until
now. So `surfacesFor()` gets the union of the old and new tag slugs, category and
folders, read inside the save. Purging only the new ones leaves the old page listing
a post that is no longer tagged, for an hour.

### D7. Drafts never leak through a tag

Every public query filters `status = 'published'`, and these are public queries. A
tag page that listed a draft would publish its title.

### Amendment, 2026-10-19 — D3 as built (#218)

Two things D3 did not say, both found while building it:

- **The name is in `folder_translations`**, not on `folders`. D3 said `(id, slug,
  name)`; every other taxonomy keeps its name per locale so Phase 6 can translate it
  without moving the url, and a folder should not be the one exception. `folders` is
  `(id, slug)`, `folder_translations` is `(folder_id, locale, name, description)`.
- ⛔ **`/posts/<slug>?folder=<folder>` is never edge-cached.** Cloudflare's cache rule
  keeps the query string in the key (*ignore query string* is off), so an in-folder
  view is its **own** cache entry, and purging `/posts/<slug>` does not touch it. Its
  prev/next come from the folder's order, so a reorder would leave every member's
  in-folder view pointing at the old next for an hour — or cost a purge of every
  member on every reorder. The proxy answers those requests `private, no-store`
  instead; the bare post url is unchanged. The cost is one origin render per
  in-folder read, which is a SQLite read and a stored html column.

**Purges, as built.** A post's save, archive, restore or delete purges the folder
pages it is in and `/folders`. A folder's save purges its page, `/folders`,
`/archive` (which links to `/folders` only while one has a published post), and the
bare page of each published post whose membership changed — or every published
member, when the name changed, because a post's page shows the names of its folders.
A reorder alone purges no post page at all, which is what the rule above buys.

`/folders` itself 404s when no folder has a published post, like every listing in D4,
so it is linked from the archive and from posts, never from the site nav — the nav is
the same on every page, including the prerendered 404, and cannot know.

## Consequences

- ⛔ **Three new url namespaces that 404 when they stop meaning anything.** Search
  Console will report those 404s. They are expected, not errors — and reading them as
  errors is a mistake I can predict now.
- ⚠️ **Free text means synonyms.** `maths` and `mathematics` will both exist one day.
  The suggestions in the form make it less likely; nothing makes it impossible. I
  accept that rather than maintain a list.
- ⚠️ **A non-Latin slug is percent-encoded when the url is shown as text.**
  `/tags/数学` is `/tags/%E6%95%B0%E5%AD%A6` in a pasted link. Browsers show the
  readable form; a slug I transliterated would be wrong for every reader who reads
  Chinese.
- ⚠️ **More purges per publish.** A post with five tags, a category and two folders
  purges up to sixteen more urls when its taxonomy changes. Batched already
  (`PURGE_BATCH_SIZE`); worth watching against the free plan.
- **A tag page is found by links, never by the sitemap.** If I ever want tags
  indexed on purpose, that is a new decision, made with the thin-page cost in view.
- ⚠️ **Reading through a folder costs the origin a render every time** (amendment
  above). If folders ever become most of the traffic, that is the number to watch on
  the droplet MiO shares — not something to fix in advance.
- **Unused schema stays**: `series`, `series_translations`, `posts.series_id`,
  `series_ordinal`, `parent_post_id`. Documented here so nobody builds on them by
  mistake.
- ⭐ **Names are stored per locale** (`*_translations`, `en` today); slugs are not.
  Phase 6 can translate a tag's name without changing its url.

### Amendment, 2026-12-22 (#305): the indexes, and sorting by title

`/tags` and `/categories` list every one a reader can open, with its count. They follow
D4 and D7: a tag only drafts carry is absent, and an index with nothing in it is a 404, so
the archive links to each only while it exists. A publish purges them with the tag and
category pages.

`?sort=title` on a tag, a category or the archive is **never held at the edge**, for the
reason in D3's folder amendment: Cloudflare keys on the query string, so it would be a
second copy that nothing purges.

## Related

- #217 tags · #242 categories · #218 folders · #243 related posts, which the reverse
  `post_tags` index has been waiting for since `0000`
- #154 — why an old url 404s
- #133 — the chronological prev/next that D3 keeps
- `src/db/queries/posts.ts` — the feed's comment on why it ignores pinning, which is
  the same reason it will ignore folders
