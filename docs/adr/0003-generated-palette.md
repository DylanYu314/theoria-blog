# 0003 — Any colour, without giving up `style-src 'self'`

## Status

**Accepted and implemented — 2026-09-18.** Written because #149 could not start
without it, accepted as written the same day, and built the same day: #189 the
mechanism, #190 the controls.

⚠️ **AMENDED 2026-09-19 — see "Amendment: dark mode" at the end.** #215 asked for a
dark theme, and the decision below has no room for one: the class is a function of a
single value, so a colour I picked for a white page has nowhere to put what it should
become on a dark one. The amendment is the answer I gave — **derive it, by
lightening toward the background** — and it changes no schema and no stored data.

⚠️ Two things the implementation added that are NOT in the decision below, both
consequences of it rather than departures from it:

- **the font size is bounded**, 0.5rem to 4rem. `9999rem` is shape-valid and
  would push the page off the screen, which the old fixed list prevented by
  accident rather than on purpose.
- **the preview inlines the document's own rules** rather than linking
  `palette.css`. Nothing is recorded until a post is saved, so the colour I want
  to check is always the one the file does not have yet — and showing it as no
  colour at all, in the one screen whose job is showing me the published page, is
  the #141 bug again.

⚠️ Accepted means the *decision* is settled, not that it is implemented. The
Consequences are what I have agreed to live with — in particular that publishing
now changes a file readers cache, and that posts already published do not gain
the new freedom until they are next republished.

## Context

The editor offers six text colours, five highlights and four font sizes. I asked
for a colour wheel. The honest answer was that a colour wheel and the public CSP
are, as built, mutually exclusive — and I want to know whether that is a fact
about CSP or a fact about my implementation.

**How it works today.** §2.4 step 6 converts inline styles to classes at publish:

```
style="color: #b91c1c"   →   class="tc-red"
```

`src/render/inline-style.ts` looks each value up in a **fixed table** and, if it
is not there, **drops the declaration** — fail closed, and belt-and-braces
behind it `sanitize.ts` carries `style` in `FORBID_ATTR`, so a style attribute
cannot survive even if the converter misses one. An unknown colour costs a span
its colour, never the page its CSP.

That is why the palettes are finite. §2.7 fixes the public CSP at
`style-src 'self'` with no `'unsafe-inline'`, and the plan says that is "possible
only because of publish-time class conversion". A class can only exist for a
value known in advance, and the table is what "in advance" means.

**What is actually fixed, and what only looks fixed.** The CSP is fixed: it is
the reason the conversion exists, and I am not reopening it. ⛔ But the *table*
is not a requirement of the CSP. The CSP requires that every style arrives in a
stylesheet served from this origin. It says nothing about who wrote that
stylesheet, or when. A stylesheet generated at publish is as much `'self'` as one
I typed.

**The numbers that make this tractable**, measured 2026-09-18:

```
editor classes today                18   (fs-*, tc-*, hl-*, ta-*)
Shiki classes in the stylesheet      9
public/post.css                 10,895 bytes
one generated rule                  25 bytes   (.tc-a3b7c1{color:#a3b7c1})
```

⭐ 25 bytes. A thousand distinct colours across the entire blog's history is 25
KB. The thing I assumed was expensive is not.

## Decision

### 1. The class name is derived from the value, not looked up

```
#a3b7c1     →  tc-a3b7c1      (text colour)
#fef08a     →  hl-fef08a      (highlight)
1.25rem     →  fs-1-25rem     (font size)
```

Pure, total, and reversible. There is no registry to keep in step, because the
mapping is a function.

⚠️ `inlineStyleToClass` stops asking *"is this value in the table"* and starts
asking *"is this value the right SHAPE"* — `^#[0-9a-f]{6}$` for a colour, a
bounded `rem` value for a size. **It still fails closed.** A value of the wrong
shape is dropped exactly as it is today.

### 2. The generated rules live in a second stylesheet, served from this origin

`/palette.css?v=<hash of its own bytes>`, linked by the public layout alongside
`post.css`.

⛔ **Not appended to `post.css`.** That file is static and served
`immutable, max-age=31536000` with `?v=<GIT_SHA>` — a **build** version. Its
content changes only when the image is rebuilt, which is exactly what makes the
long cache safe. The moment publishing can change a file, versioning it by the
build is wrong: a new colour would change the bytes and not the URL, and readers
would hold the old stylesheet for a year with the new colour rendering as
nothing.

So the generated file is versioned by **a hash of its own content**. It changes
when, and only when, the palette changes.

⛔ **Not inlined in a `<style nonce>` either.** That works, and it is the
simplest thing that could — but it puts a nonce back into `style-src`, which is
the exception the whole class-conversion mechanism exists to avoid. The cost of
the file is one request, cached hard after the first.

### 3. The palette is regenerated at publish, from every published post

Publishing collects the distinct values in use and rewrites `palette.css`. One
file for the whole blog, not one per post: the values repeat across posts, and a
per-post stylesheet would be a request per page that the edge cannot share.

### 4. ⛔ Nothing is ever pruned from it

A value that no post uses any more **stays**. This is the non-obvious one, and it
is a correctness requirement rather than laziness:

HTML is cached at the edge for an hour. Remove `.tc-a3b7c1` at 10:00 because the
last post using it was edited, and every cached page still referencing it renders
that text unstyled until the HTML expires — with nothing to notice, because the
page is otherwise fine.

At 25 bytes a rule, the growth is not worth the risk. ⚠️ If it ever does become
worth it, pruning is safe only after a full edge purge, never before.

### 5. The eighteen named classes stay

`tc-red`, `fs-lg` and the rest keep their rules in `post.css`. **Rendered HTML is
stored at publish**, so every post already published references them, and they
would break the day the named table was deleted. The generated palette is
*additive*.

⚠️ New posts will use generated class names for the same colours a named class
already covers. Two spellings of red is untidy and harmless; making them agree
would mean re-rendering every published post, which is a bigger change than the
one being made here.

### 6. The editor gets a colour input; the swatches stay

`<input type="color">` for anything, and the existing swatches remain as quick
picks — they are the colours I actually reach for, and a wheel is a worse way to
pick red for the ninth time.

## Consequences

**The CSP does not change, and that is the whole point.** `style-src 'self'`
holds, with no nonce and no `'unsafe-inline'`. If this ADR is implemented and the
CSP has to be relaxed to make it work, the implementation is wrong and should be
abandoned rather than the CSP weakened.

**The public page gains one request.** `post.css` and `palette.css`, both
`immutable`, both edge-cached. On first paint that is one extra round trip; every
page after is two cache hits. ⚠️ I am accepting this knowingly, and it is the
price of not inlining.

**⛔ Publishing now changes a file that readers cache.** Today publishing changes
only database rows and purges the affected URLs. After this, publishing can
change `palette.css` — so its URL must change with its content, and the publish
purge must cover it. A palette that changes without its URL changing is a stale
stylesheet held for a year, and the symptom is *one colour stops working*, which
is exactly the kind of thing nobody reports.

**⛔ It does not reach posts already published.** Their HTML was rendered and
stored with the old class names. They keep working, because §5 keeps those rules
— but a post gets the new freedom only when it is next republished. This is the
third time this project has met that fact (`<mark>`, and `lang`/`colspan`/
`display`), and it is not a bug to be fixed; it is what rendering at publish
means.

**The size gate needs a new number.** `publish.ts` bounds a document at 2 MB,
20,000 nodes and depth 20 — verified, not remembered. None of those bounds *distinct values*, and a pathological
document could define a thousand colours in one post. A per-document cap on
distinct palette values belongs with the others.

**Fail-closed gets harder to verify, and matters more.** Today an unmapped value
is one that is not in a list of eighteen. After this it is one whose *shape* is
wrong, and the shape check is the only thing standing between the editor and a
style attribute surviving into the page. ⭐ The test that matters is not "an
allowed colour works" but **"an allowed colour SURVIVES to the served page"** —
`lang`, `colspan` and `display` were all on the sanitiser's allowlist and all
being stripped, two of them for weeks, and a listed-not-rendered test never
noticed.

**A generated file is a file that can drift from its generator.** The emoji
dataset (#148) has the same shape and the same answer: a test re-runs the
generator and asserts the artefact matches.

## Related

- #149 — the issue this unblocks
- [0001](0001-architecture.md) — rendering at publish, which is why "it does not
  reach posts already published" is a property rather than a defect
- My plan, §2.4 step 6 (the conversion), §2.7 (the CSP)
- `src/render/inline-style.ts`, `src/editor/styling.ts`, `src/render/stylesheet.ts`
- #141 — why `post.css` is versioned by the build, and why the generated file
  cannot be

---

# Amendment: dark mode — 2026-09-19

## Status

**Accepted 2026-09-19**, on my answer to #215: *"derive one, lighten toward the
background."* Not yet implemented.

## Context

`post.css` has had a dark block since before #215 — six declarations, keyed on
`prefers-color-scheme` — so a reader on a dark OS already gets a dark page. ⛔ **The
palette colours are not in it.** `.tc-blue` is `#1d4ed8` and `.tc-purple` is `#7e22ce`,
inks chosen for a white page; on `#17171a` they are close to unreadable.

⛔ And the generated ones are worse, structurally. §1 above makes the class a function
of the value: I pick `#a3b7c1`, publishing writes `.tc-a3b7c1 { color: #a3b7c1 }`.
**There is no second value and nowhere to put one** — the decision records one colour
because one colour is all I ever gave it.

⚠️ So this is a real gap in an accepted decision rather than a bug in its
implementation, which is why it is an amendment and not an issue.

## Decision

### A1. The dark value is DERIVED from the light one, not stored

⭐ **This follows from §1 and costs nothing.** If the class is already a pure function
of the hex, so is its dark variant — so the generator emits both from the same stored
value. **No schema change, no migration, no backfill.** Every value already recorded in
`palette_values` gains a dark variant the moment the generator changes, because nothing
new has to be known about it.

⚠️ I proposed a `dark` column and a backfill before working this through. It was
unnecessary, and a second stored copy of a derivable fact is the drift §Consequences
already warns about twice.

### A2. The dark value moves AWAY from the other side of its contrast pair, until it clears 4.5:1

The derivation preserves hue and saturation and moves lightness **away from whatever
the colour is read against** until the pair meets **4.5:1**, which is WCAG AA for body
text. Which way it moves follows from the pair, never from a flag:

| the colour is | it is read against | so it |
|---|---|---|
| text | the dark page background | **lightens** |
| a highlight | the page's light ink, which sits on top of it | **darkens** |

⛔ **A ratio, not a percentage.** "Lighten by 40%" is a magic number with no stopping
rule and no way to be wrong; a contrast target is measurable, has a natural stopping
point, and makes the test an assertion about legibility rather than about arithmetic.

⚠️ **It must be able to do nothing.** A colour that already clears its pair — light
blue text on the dark page — must come through unchanged. A derivation that always
moves is as wrong as one that never does, and only the second direction catches it.

⚠️ **Amended 2026-10-20 (#307).** This section used to say *"raise lightness until the
contrast clears"*, with *a pale yellow highlight* as its example of a colour left alone.
Both were right only for text. A highlight is a background, so raising its lightness
makes the light ink on it **less** readable and can never clear the pair — implementing
the old wording literally fails all four highlight tests in
`tests/palette-dark.test.ts`. The pale yellow was "already legible" only against the
background, which is the wrong pair. The code (`adjustForContrast` in
`src/render/contrast.ts`) had followed the principle rather than the sentence since it
was written; this makes the sentence match.

### A3. The eighteen named classes are derived by the SAME function, and checked in

`tc-red`, `tc-blue` and the rest keep their hand-written light values (§5), and their
dark values are produced by the function in A2 and committed to `post.css`.

⛔ **Not hand-picked.** Two derivations — one formula, one taste — is two rules where
either can be deleted with nothing going red. A test re-runs the function and asserts
the committed values still match, which is exactly what #148's emoji dataset does and
what §Consequences already names: *a generated file is a file that can drift from its
generator.*

### A4. The default follows the OS; the override is client-side and accepts a flash

Dark-mode rules apply under **both** `@media (prefers-color-scheme: dark)` and
`[data-theme="dark"]`, so the OS decides by default and an explicit choice wins.

⛔ **The choice is NOT a cookie**, and that is the interesting constraint. A theme
cookie would let the server render the right theme on first paint with no flash — and
it varies the response, which breaks `s-maxage=3600` at the edge: Cloudflare would
serve one reader's theme to another. ⚠️ That is the same shape as the nonce problem in
#225, where a per-response value cannot survive a shared cache, and it is worth naming
as a pattern rather than meeting twice.

So: `localStorage`, applied after hydration. **The cost is a brief flash of the OS
theme for the minority who override it**, and that is accepted rather than paid for
with the edge cache.

⚠️ **And explicitly not an inline pre-paint script.** One would work today, because
#225 ships `script-src 'self' 'unsafe-inline'` for Next's own RSC payload. Depending on
that would make this decision quietly blocked the day script-src tightens, which is
#225's stated direction.

### A5. The admin preview shows both themes

⛔ `src/admin/css.ts` contains no `prefers-color-scheme` at all, so "View as published"
can only ever show the light half. **That is #141 again** — the one screen whose job is
showing me the published page showing me something else — and it is part of this
amendment rather than a follow-up, because a theme I cannot preview is a theme I will
get wrong.

## Consequences

**`palette.css` roughly doubles.** One rule was 25 bytes; a light rule plus a dark one
is about 50. A thousand colours across the blog's whole history is 50 KB. ⚠️ The
measurement in the original decision said the thing I assumed was expensive is not;
doubling it does not change that.

**⛔ Its URL changes the moment the generator changes, and that is already safe.** §2
versions `palette.css` by a hash of its own bytes, precisely so that publishing can
change it. This amendment is the first thing to actually exercise that property.

**⛔ `post.css` is versioned by the build**, so the named classes' dark values ship
with the image — which is correct, and is why A3 commits them rather than generating
them at publish. Mixing the two would put build-versioned content in a
content-versioned file.

**Nothing is pruned, still.** §4 holds unchanged: a dark rule for a colour no post uses
any more stays, for the same edge-caching reason.

**⚠️ The contrast target is a judgement, and it is 4.5:1 for everything.** A large
heading would pass AA at 3:1, so some colours will be lightened more than a heading
strictly needs. Accepted: one rule, tested, beats two that depend on where the text
ended up.

**⭐ The test that matters is contrast, not presence.** "The dark block defines
`.tc-blue`" is the `lang`/`colspan`/`display` mistake in a new hat — all three were on
the allowlist and all three were being stripped. The assertion has to be that every
colour a post can contain is legible against the theme's background, computed, in both
themes, **with a generated `.tc-<hex>` rule in the fixture** and not only the eighteen
named ones.

## Related

- #215 — the issue this unblocks
- #225 — the CSP, and why a per-response value cannot survive the edge cache
- #141 — why the preview must show both themes
- #148 — the generator-drift test this reuses
- `public/post.css` (the existing six-declaration dark block), `src/admin/css.ts` (which
  has none)
