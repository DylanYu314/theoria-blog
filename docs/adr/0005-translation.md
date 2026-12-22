# 0005 — Translation: who it is for, what may be public, and what leaves the site

## Status

**Accepted — 2026-12-22.** The language and the translator are mine, answered that day.
The rest follows from the plan's §2.9 and from what the code already does. The rule about
what may be public is built (#344); the rest of Phase 6 (#350) is not.

## Context

I want my posts in Chinese as well as English. Three things make that more than a call to
a translation service:

- **A machine makes mistakes in my name.** Nothing it writes may be public before I have
  read it.
- **A post is not text.** It has links, code, maths and pictures, and a translator can
  lose any of them without an error.
- **My domain is filtered in mainland China**, so a Chinese version there does not reach
  the largest group of people who read Chinese.

The plan contradicts itself in one place. It says a reader may only see `source`,
`reviewed` and `human` rows, and also that a translation which has fallen behind is marked
`stale` and *stays up*. Both cannot be true of one column.

## Decision

### D1. Simplified Chinese, at `/zh`, for readers this domain can reach

Simplified because it is what I read, and a translation I cannot check is one I cannot
publish. The pages say `lang="zh-Hans"`. Reaching the mainland is **not** a goal of this
domain. If it becomes one, that is a different domain, and a new decision.

### D2. DeepL, behind an interface, with `none` as the default

| | DeepL API Free | Google Cloud Translation |
|---|---|---|
| free each month | 500,000 characters | 500,000 characters |
| needs a card | no | yes, a billing account |
| keeps my links and code in place | XML tags, with a mode that is strict about them | HTML |
| what it does with the text | promises not to keep it for the **paid** plan; I found no such promise for the free one | says it does not train on it |
| past the free amount | stops | charges |

Quality is close enough that I would not choose on it. DeepL wins on its tags, and on
**stopping** where Google would start charging. The price is the privacy row, and D3
answers it.

With no key, the translator is `none`: a fresh clone and the tests need no account.

### D3. ⛔ Only a published post is ever sent

It is already public, so there is nothing in it to keep private. A draft is never sent,
whatever the provider promises.

### D4. ⛔ Public means a human has read it

One function, `readable(locale)`, decides it for every public query: the post is published,
and its row in that language is `reviewed` or `human`. `source` counts only in English,
because it is the column's default: a translation saved by code that forgot to say
`machine` is then hidden, not published.

### D5. ⛔ "Fallen behind" is computed, never a status

Each translation records the source revision it was made from. How far behind it is comes
from comparing that with the newest one. The status keeps meaning one thing: whether a
human read it. `stale` stays in the column's list of values and nothing writes it.

### D6. English is always the source, and the slug never changes

`/zh/posts/<the same slug>`. A post with no reviewed translation is a 404 there, never the
English text at a Chinese address. Nothing redirects by browser language: the edge would
keep one reader's answer for everyone.

### D7. I ask for a translation; publishing never does

A button, and a job in the runner that already exists. Publishing never waits for DeepL or
fails because of it.

## Consequences

- ⚠️ **Every translation costs me a read.** That is the point, and it is also what will
  stop me. Twenty untranslated posts is a fine outcome; twenty unread ones online is not.
- **Fixing a typo in English leaves the Chinese up, one revision behind**, and the admin
  says so. Taking it down for a typo would be worse.
- **Mainland readers mostly cannot open it.** I accept that.
- **Another account and another key** to rotate, in `.env.prod`. Losing it stops new
  translations and nothing else.
- ⚠️ **500,000 characters is about sixty long posts a month**, counted again each time one
  is retranslated. The admin shows what is left.
- Changing provider later means one new file, and the translations already made stay.

## Related

- #350, the tracker. #343 to #349, the parts
- `src/db/queries/readable.ts` — D4
- [0001](0001-architecture.md) — why one path renders every language
- [0004](0004-taxonomy.md) — slugs, and why an address never changes
