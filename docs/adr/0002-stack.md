# 0002 — Stack: the pieces, and where I did not take the newest version

## Status

Accepted — 2026-09-14.

## Context

[0001](0001-architecture.md) fixes the shape: server-rendered pages reading a
database at request time, on a shared 1 vCPU / 1.9 GiB droplet, built by GitHub
Actions and pulled as an image. This ADR picks what goes inside that shape.

The budget is the binding constraint. MiO's containers use 314 MiB and the box
has 1.1 GiB available, so the blog's ceiling is 384 MiB. Anything that wants a
second long-running process has to justify itself against that number, and most
things cannot.

My plan says its version pins are "the shape, not gospel" and should
be confirmed against the registry on day one. I did that, and two of them moved
in ways that mattered.

## Decision

### Storage — SQLite, with Litestream replicating to Cloudflare R2

One file, effectively no resident memory, and no second container. Postgres
would mean another process on a box that does not have room for one. Drizzle
gives me typed queries and generated migrations; `better-sqlite3` is synchronous
and fast, which suits a single-process app.

Pragmas set once: `journal_mode=WAL` (Litestream requires it),
`busy_timeout=5000`, `synchronous=NORMAL`, `foreign_keys=ON`.

### Search — SQLite FTS5, two tokenizers, from the first search commit

A search container (Meilisearch, Typesense) costs 100–200 MiB and does not fit.
Pagefind indexes built HTML, which fights 0001 directly.

FTS5 is built in, and it has one trap I confirmed on day one rather than in
Phase 3. Against SQLite 3.53.4:

```
unicode61  "English"    -> 1 matched
unicode61  "中文测试"    -> 0        <- silent, no error
   control "zzz"        -> 0 correctly

trigram    "中文测"      -> 1 matched
   control "日本語版本"  -> 0 correctly
```

`unicode61` does not segment Chinese and says nothing about it. So two indexes
ship together, because retrofitting the second means a full reindex plus
learning I needed it from a reader.

⚠️ **Amended, issue #9.** My first probe of the two-character query 中文 returned
nothing and I nearly wrote down "trigram is broken". It is not: **FTS5's trigram
tokenizer cannot match any query shorter than three characters** — not by
`MATCH`, not by prefix, and not via `LIKE`, whose trigram optimisation needs
three literal characters too and silently falls back to a scan (measured: 8.13 ms
against 7.08 ms on a plain `TEXT` column, so the index bought nothing).

Most Chinese words are exactly two characters — 中文, 测试, 北京, 搜索 — so the
common case returned zero rows from *both* indexes, which is the precise failure
the second index existed to prevent.

**So `post_search_cjk` is a bigram index, not a trigram one.** The app writes
every adjacent pair inside each run of Han characters, space-separated, and
`unicode61` tokenises on those spaces; a query becomes a **phrase** of
consecutive bigrams, so FTS5's position lists do the substring matching.

```
这是一篇中文测试文章  ->  这是 是一 一篇 篇中 中文 文测 测试 试文 文章
query 中文测试       ->  "中文 文测 测试"      0.023 ms
```

⛔ A phrase, never an AND — a post holding all three bigrams out of order must not
match. That decoy is a fixture in `tests/search-tokenizers.test.ts`, and my first
attempt at it was decorative: it was excluded for lacking a bigram rather than
for the ordering, which I only discovered by replacing the phrase with an AND and
watching the test stay green.

The index is **the same size** as the trigram one it replaces (8,573,785 bytes
against 8,575,492 on a 2.4M-character corpus), so this costs nothing and does
strictly more. No `prefix=` clause: `prefix='1'` doubles the index to 17.2 MB to
speed up a single-character query that matches every document anyway.

⚠️ This had to land **before** Phase 1, not in Phase 3 where the search page
lives, because Phase 1's publish transaction starts writing search rows — after
that, changing the tokenizer means reindexing real content.

### Editor — Tiptap v3, storing structured JSON

I want a toolbar and markdown shortcuts, not a textarea. Tiptap stores a
ProseMirror document as JSON, which is what makes translation and
publish-time rendering tractable — I can walk a document tree, and I cannot
reliably walk a string of HTML.

All 16 extensions I need exist at 3.31.3 and every one is **MIT**, including
`drag-handle-react`, `table-of-contents` and `file-handler`, which were paid Pro
extensions before v3. I checked the licence field on each rather than trusting
the announcement.

### Auth — passkey only, one user, enforced in the schema

`@simplewebauthn` with `rpID = 'blog.yoursite.example'` — deliberately not the apex,
which would make the credential valid on MiO's subdomain too. No password
exists, so there is nothing to phish, guess, reuse or leak. "Only one user ever"
is a `CHECK (id = 1)` constraint first and application logic second.

### Runtime — `node:22-bookworm-slim`, both build and runtime stages

Not a coincidence and not only about Alpine: **`better-sqlite3@13` declares
`engines: node >=22`**, so the dependency sets the floor.

Both native modules ship prebuilt binaries for this base, but getting them used
is not automatic. Installing locally took 4 seconds with no compiler, and
`better-sqlite3` and `sharp` then did real work:

```
sqlite version   : 3.53.4
journal_mode=WAL : wal
roundtrip (42)   : 42
sharp webp bytes : 84 (valid WEBP header)
```

⚠️ That reading did not transfer to the container, and I only found out by
building one. **`better-sqlite3` ships a `binding.gyp`, and npm's default
behaviour for a package with a `binding.gyp` and no `install` script is to run
`node-gyp rebuild`** — so it tries to compile from source despite shipping
`prebuilds/linux-x64.node`, and fails in a slim image with no Python or
toolchain. Locally it never happened because npm 11 gates install scripts behind
an approval prompt, so my "no compiler ran" measurement was a side effect of the
npm version rather than a property of the package.

The fix is `npm ci --ignore-scripts` in the Dockerfile: `node-gyp-build` selects
the prebuilt binary at require time, so no build step is needed at all, and the
container then matches local behaviour rather than diverging from it.

Alpine forces a source build of both, roughly doubling image build time for no
benefit.

### Three places I did not take the newest version

**TypeScript 5.9.3, not 7.0.2.** TypeScript 7 is the rewritten native compiler
and is genuinely the latest release. It is also outside the peer range that
`typescript-eslint@8.70.0` declares — `>=4.8.4 <6.1.0`. `npm run lint` is in my
pre-commit gate, so this is a hard block rather than caution. Revisit when the
range widens.

**Vitest 4.1.11, not 5.0.0.** 5.0.0 is 11 days old; my entire testing story
rides on this and I would rather not spend Phase 1 debugging a new major's
breaking changes. Knowingly temporary — a Renovate bump in a few months.

**ESLint 9.39.5, not 10.10.0.** The whole 9.x line is marked end-of-support by
its own maintainers, so this is a pin I am knowingly unhappy with. ESLint 10 is
nonetheless unusable: it removed `context.getFilename()`, and
`eslint-plugin-react` — which `eslint-config-next` bundles — still calls it. That
plugin's newest published release, 7.37.5, peers at `^9.7` maximum, so there is
no compatible version to upgrade or override to. `eslint-config-next@16.3.5`
peering `>=9.0.0` is optimistic about its own dependency.

That pin turned out to require fixing something underneath it, covered below.

### npm >= 11 is a requirement of this repo

`npm install` failed with `Cannot read properties of null (reading 'edgesOut')`,
an error that names nothing. My first guess — a bad version pin — was wrong. The
npm debug log put the crash in arborist's `#loadPeerSet` on `node_modules/vitest`,
and from there:

| | vitest 4.0.0 | vitest 4.1.10 | vitest 4.1.11 | vitest 5.0.0 |
|---|---|---|---|---|
| npm 10.9.8 (ships with Node 22.23.1) | ok | crash | crash | ok |
| npm 11.19.1 | — | — | **ok** | — |
| npm 12.0.2 | — | — | ok | — |

The bug is in npm, not in vitest, so npm is what I fixed. Local npm is 11.19.1,
and the Dockerfile (#5) pins npm explicitly rather than inheriting whatever the
base image ships.

## Consequences

**The npm floor cannot be enforced by the repo, and I tried.** I wanted
`engine-strict=true` plus `engines.npm` to turn that cryptic crash into "your
npm is too old" for whoever hits it next, including me on a new machine. I
tested it: **npm crashes while building the dependency tree, before it ever
reads `engines`.** Byte-identical output with and without. A `preinstall` script
is no better, since it also runs after tree resolution.

So there is no mechanism, only this ADR and the README. That is a worse outcome
than I wanted and I am recording it as such, because the failure mode is a
future clone dying on an error that points at nothing. If npm ever moves the
engine check earlier, this becomes enforceable and should be enforced.

**The lint toolchain, not the compiler, is what pins two of my versions.** I am
on TypeScript 5 because `typescript-eslint` peers `<6.1.0`, and on an
end-of-support ESLint 9 because `eslint-plugin-react` has no ESLint 10 release.
Both times the newest thing was unusable for the same reason: the lint ecosystem
lags the tools it lints.

That is a real cost and it will recur. Every few months I will find that
"latest" is blocked by a plugin, and the tempting fix will be to drop the lint
step and take the new version. The right move is to wait, because the lint step
is the thing catching my mistakes, and an unlinted new compiler is a worse trade
than a linted old one.

The ESLint pin is the uncomfortable half: it is *deprecated*, so it stops
receiving fixes while I wait on a third party. I am accepting that rather than
running an ESLint that crashes on load, and it should be revisited the moment
`eslint-plugin-react` ships ESLint 10 support — which is exactly the kind of
thing Renovate would tell me and I would otherwise not notice for months.

**SQLite is a decision that is expensive to reverse.** The plan's estimate that
"SQLite to Postgres is a config change" is optimistic: FTS5 has no Postgres
equivalent, so search is a full rewrite, realistically about two days. I am not
planning that migration; I am recording that it is not free, so that if I ever
outgrow SQLite I budget it honestly rather than discovering it mid-move.

**One vCPU means CPU-heavy work must stay off the request path**, and two things
here are exactly that: `sharp` (image variants) and `satori` (OG images). Both
run at publish or in a job, never while someone is waiting for a page. If either
ever creeps onto a request path, the symptom will be a slow site under a crawler
rather than an error, which is hard to attribute.

**Litestream 0.5.x is not the Litestream most guides describe.** The config key
is `replica:` (singular), not the `replicas:` list from 0.3.x, and a 0.3.x-shaped
config does not error - it just does not replicate what you think. The command
set gained `register`/`start`/`status`; `replicate -exec` survives, and I
verified it couples lifetimes as the plan assumes: killing the server exits the
container rather than leaving litestream replicating a dead process.

**Litestream is disaster recovery, not backup.** It replicates deletes
faithfully — if I delete a post it is gone upstream within seconds. The actual
backup is a daily `VACUUM INTO` snapshot to a second prefix with 30-day
retention, and it is only real once the restore is drilled. A drill needs a
control too: the restored database's newest `posts.created_at` must be recent,
or the drill can restore a six-month-old snapshot, pass every assertion, and
prove nothing.

**Tiptap being MIT in v3 is load-bearing for the public release.** If those
extensions had stayed Pro, `Theoria-public` would ship something a stranger
cannot run without a licence, which would defeat the point of publishing it.

**One extensions file is imported by both the editor and the server renderer.**
If they ever diverge, the site renders HTML I never saw in the editor, silently.
A test asserts both consumers see the same node and mark names.

## Related

- [0001 — Architecture](0001-architecture.md).
- My plan, Part 2.2 (schema), 2.4 (editor), 2.5 (search), 2.6 (auth),
  Part 4 (container and CI).
- My notes on what cost time — the probe-versus-instrument lessons behind the
  measurements quoted here.
- Issues #3 (schema and both tokenizers), #5 (Dockerfile, npm pin), #9 (the
  two-character Chinese query gap this ADR's search decision does not yet
  close).
