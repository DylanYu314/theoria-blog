# 0001 — Architecture: render from the database, never from a build

## Status

Accepted — 2026-09-14.

## Context

I am building a blog I will actually write in. That sentence is the whole
architecture, because it rules out the arrangement most Next.js blogs use.

The common pattern is markdown files in the repo, rendered to HTML at build
time. It is fast, free to host, and wrong for me: every post becomes a commit, a
push, a CI run and a deploy. I would be publishing by `git push`, and the two
minutes between "done writing" and "live" would be two minutes in which I might
not bother. I want to write in the browser, click Publish, and have it live.

There is a second constraint, and it is the one with teeth. The site runs on one
DigitalOcean droplet with 1 vCPU and 1.9 GiB of memory, already occupied by MiO,
a finished project I am not willing to break. A live reading on 2026-09-14: all
MiO containers together use 314 MiB, another 520 MiB is Linux plus the Docker
daemon, and 1.1 GiB is available. So whatever I build has to be small, and it
has to be a tenant rather than a takeover.

The Docker image is built by GitHub Actions, which has no database. That is
inconvenient and also useful: it means "the build cannot read posts" is not a
rule I have to remember, it is a fact about where the build runs.

## Decision

**Posts render from SQLite at request time. Publishing writes rows and purges
caches. Nothing rebuilds and nothing redeploys.**

Four parts:

**1. Next.js App Router, server-rendered.** The HTML a visitor receives contains
the post. This is mostly an SEO decision — a search engine that has to run
JavaScript to find my writing is a search engine that may not bother — and
partly a speed one.

**2. Render at publish, not at request.** `src/render/publish.ts` is a pure
function from the editor's JSON to `{ html, plain_text, toc_json, word_count }`.
Syntax highlighting, maths, sanitisation and table-of-contents extraction all
run **once**, when I click Publish, and the result is stored in
`post_translations.html`. Serving a post is then one indexed `SELECT` and a
`dangerouslySetInnerHTML`. On a single shared vCPU that is the difference
between a comfortable blog and a slow one.

**3. No route may read the database at build time.** Specifically: no
`generateStaticParams` over posts, no database read at module top level or in
any route Next will prerender, and never `output: 'export'`.

**4. One tenant among several.** The blog publishes no ports, joins the shared
`edge` network under the globally unique alias `blog-web`, sets its own memory
and log ceilings, and sets its own security headers. The only surface it shares
with MiO is a Caddy *reload*.

## Consequences

**What this costs me, stated plainly so I am not surprised later:**

- **Every page view does database work.** A static site does none. I am
  spending CPU on every request to buy instant publishing. The pre-rendered
  `html` column is what keeps that spend to a single indexed read, and it is the
  reason step 2 exists at all — without it this decision would be a bad trade.
- **I cannot deploy to a static host.** No Vercel static export, no GitHub
  Pages, no Netlify drop. I own a server now, and with it patching, uptime and
  the possibility of taking the site down myself. That is the actual price of
  this ADR.
- **If the database is gone, the site is gone.** A static site's content lives
  in git and is recoverable from any clone. Mine lives in one file on one
  droplet. This is why Litestream replication to R2 is not an optional extra but
  part of the architecture, and why I drill the restore rather than assume it.
- **The rule is one careless line from being broken**, and broken silently. Add
  `generateStaticParams` to the post route and everything still works locally,
  still builds, still deploys — and publishing quietly stops being instant. I
  would find out from a reader, or not at all.

**So the rule needs to be enforced by something that is not my memory.** Two
mechanisms, both cheap:

- `next build` runs in CI **with `DATABASE_URL` unset**. If any route reads the
  database at build time, that step fails. It is one step and it is the whole
  guarantee, which is why it lands with the first workflow (#5) rather than
  later.
- **Guard 1** runs against the actually-running image: record `/api/health`'s
  `commit` and `startedAt`, publish a post through the admin API, fetch it, then
  re-read health and assert both values are unchanged — proving nothing rebuilt
  and nothing restarted. Its control is that a draft created in the same run
  must 404; if both the published post and the draft return 200, the probe is
  matching a generic fallback and has measured nothing.

**What I get in exchange:**

- Publishing is a database transaction and a cache purge — a few milliseconds
  and one API call.
- Fixing a typo is editing a row, not a commit and a deploy.
- Scheduled publishing needs no infrastructure: a row with a future
  `published_at` becomes visible on its own.
- Drafts and preview links are free, because "published" is a column and not a
  file that exists or doesn't.

**Consequences for MiO, which is the other thing I refuse to break:** the blog
never compiles on the droplet, never publishes a port, and never requires a
change to MiO's repo. If a blog change would require touching MiO, it is the
wrong change. The failure I am guarding against is not a bad deploy of the blog
— it is a bad deploy of the blog taking MiO's memory and getting both
OOM-killed, which is why the memory ceiling and `NODE_OPTIONS` are in the
compose file from the first deploy rather than added after the first incident.

## Related

- My plan, Part 2.3 (how instant publishing works), Part 1 (the
  droplet), Part 3 (the guards).
- [0002 — Stack](0002-stack.md), which picks the pieces this shape needs.
- Issues #4 (`/api/health`, which guard 1 reads), #5 (the no-`DATABASE_URL`
  build step), #6 (compose and Caddy), #7 (Litestream).
