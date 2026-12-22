<div align="center">

# Theoria

**A blog for one person, on your own server.**<br>
Write in the browser, press Publish, and it is live. Nothing is rebuilt.

[![ci](https://github.com/DylanYu314/theoria-blog/actions/workflows/ci.yml/badge.svg)](https://github.com/DylanYu314/theoria-blog/actions/workflows/ci.yml)
[![image](https://github.com/DylanYu314/theoria-blog/actions/workflows/image.yml/badge.svg)](https://github.com/DylanYu314/theoria-blog/actions/workflows/image.yml)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-1d4ed8)](LICENSE)
![Next.js 16](https://img.shields.io/badge/Next.js-16-1c1c1c?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-one_file-003b57?logo=sqlite)

[See it live](https://blog.dlany.uk) ·
[Quick start](#quick-start) ·
[Put it on a server](#put-it-on-a-server) ·
[How it works](#how-it-works) ·
[What was built, and when](HISTORY.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/post-dark.png">
  <img src="assets/readme/post-light.png" alt="A post, with maths, a note and code" width="820">
</picture>

</div>

## What you get

| | |
|---|---|
| ✍️ **Writing** | Tables, notes, maths, code, link cards, YouTube, and pictures you can resize. Drafts save themselves, posts can be scheduled or kept private, and an older version can be put back. Markdown in and out |
| 📖 **Reading** | Light and dark, a table of contents, folders, tags, an archive, RSS and Atom, and a card for each post when it is shared |
| 🔎 **Search** | Built in, and it works in English and Chinese |
| 🌏 **Two languages** | DeepL drafts the translation. Nobody sees it until you have read it |
| 🔒 **Private** | No cookies for readers and no third-party scripts. Views and likes are counted without knowing who anybody is |
| 🔑 **No password** | You sign in with a passkey, so there is nothing to steal or forget |
| 💾 **Backed up** | Every change is copied as you make it, and a whole copy is kept each day for 30 days |
| 🪶 **Small** | One container under 384 MB, and one database file |

<table>
<tr>
<td width="50%"><img src="assets/readme/editor.png" alt="The editor"></td>
<td width="50%"><img src="assets/readme/home.png" alt="The home page"></td>
</tr>
<tr>
<td align="center">The editor</td>
<td align="center">The home page</td>
</tr>
</table>

## Quick start

You need **Node 22** or newer and **npm 11**.

```bash
git clone https://github.com/DylanYu314/theoria-blog.git
cd theoria-blog
npm install -g npm@11.19.1      # only if `npm -v` says 10
npm ci
export DATABASE_URL="$PWD/data/blog.dev.db"
npm run db:migrate              # makes the database
npm run seed:dev                # if you want fifty made-up posts to look at
npm run dev
```

Open <http://localhost:3000/dev-sign-in> in Chrome or Firefox. It signs you in and takes you
to your posts. That page exists only in development.

> [!NOTE]
> When you publish here, the editor says that the cache was not purged. There is no cache on
> your computer, so that is expected: the post is live.

> [!WARNING]
> npm 10, which comes with Node 22, fails here with
> `Cannot read properties of null (reading 'edgesOut')`. That is what the npm line is for.

## How it works

```mermaid
flowchart LR
  you([You]) -->|write and publish| app
  reader([A reader]) --> cache[Cloudflare<br>optional] --> app[Theoria<br>one container]
  app <--> db[(SQLite<br>one file)]
  db -->|every change, and a daily copy| r2[(Cloudflare R2<br>optional)]
  you -->|pictures go straight there| r2
```

A post is a row in the database, and its page is made from that row. That is why publishing
takes a moment and never a build. The reasons behind each choice are written down:

| | |
|---|---|
| [The architecture](docs/adr/0001-architecture.md) | why posts live in a database, and why publishing never rebuilds |
| [The parts](docs/adr/0002-stack.md) | what it is made of, and where I did not take the newest version |
| [The colours](docs/adr/0003-generated-palette.md) | any colour you like, under a strict security policy |
| [Tags and folders](docs/adr/0004-taxonomy.md) | how posts are organised |
| [Translation](docs/adr/0005-translation.md) | a machine drafts, a person publishes |
| [Private posts](docs/adr/0006-private-posts.md) | what private means, and what it does not |

## Make it yours

The copy comes with placeholders: `Your Name`, `blog.yoursite.example`. Nothing in it belongs to
or can reach my site, so all of this is yours to fill in.

1. **`src/site.ts`** holds your name, the site's name, its address, and where its pictures
   are. Put your address in `deploy/docker-compose.prod.yml` too, and your pictures' address
   in `deploy/.env.prod.example`. A test tells you if they disagree.
2. **`src/app/(public)/privacy/page.tsx`** is my privacy policy, in my words. Read it, and
   make it true of your site.
3. The sentence under the title is `tagline` in `src/i18n/words.ts`, and the icon is
   `src/app/icon.svg`. Mine is a D.

⛔ Settle the address before you make a passkey. A passkey belongs to the exact address it
was made on, and changing it later locks you out.

## Put it on a server

<details>
<summary><b>The six steps</b></summary>

<br>

You need a server with Docker, and a domain that points to it. The image is built by GitHub,
so the server can be small.

**1. Build the image.** Push your copy to GitHub. `.github/workflows/image.yml` builds it,
checks it, and saves it as `ghcr.io/<you>/<your repo>:latest`. Put that name after `image:`
in `deploy/docker-compose.prod.yml`. If your repo is private, run `docker login ghcr.io` on
the server.

**2. Copy two files** to a folder on the server: `docker-compose.prod.yml`, and
`.env.prod.example` renamed to `.env.prod`. In `.env.prod`, only one value is needed to begin:

```bash
openssl rand -base64 32         # put this after BLOG_ENROLMENT_TOKEN=
```

**3. Put a web server in front.** The blog opens no port of its own. It waits on a Docker
network called `edge` for something that handles HTTPS. If you have nothing there yet, this
is enough. Save it as `Caddyfile`:

```caddy
notes.example.org {
	encode zstd gzip
	reverse_proxy blog-web:3000 {
		header_up -Cf-Connecting-Ip
		header_down -x-middleware-rewrite
	}
}
```

⚠️ `header_up -Cf-Connecting-Ip` is for a server **without** Cloudflare in front, where a
visitor could write that header and pretend to be somebody else. With Cloudflare, take the
line out, and let only [Cloudflare's addresses](https://www.cloudflare.com/ips/) reach ports 80
and 443. Otherwise a visitor who finds your server's address can go around it.

**4. Start both.**

```bash
docker network create edge
docker compose -f docker-compose.prod.yml up -d
docker run -d --name caddy --restart unless-stopped --network edge -p 80:80 -p 443:443 \
  -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" -v caddy-data:/data caddy:2
curl https://notes.example.org/api/health       # "status":"ok"
```

**5. Make your passkey.** Open `/admin/enrol` and paste the token from `.env.prod`. The page
works once: when a passkey exists it is gone, for you as well. Then print recovery codes and
keep them somewhere that is not your computer:

```bash
docker exec blog-prod-web-1 node /app/recovery-codes.cjs
```

Next time, sign in at `/admin/sign-in`. ⚠️ Signed out, every other admin page says 404. That
is on purpose, so a stranger cannot tell where the admin is.

**6. To update,** push, wait for the image, then:

```bash
docker compose -f docker-compose.prod.yml pull && docker compose -f docker-compose.prod.yml up -d
```

</details>

<details>
<summary><b>Pictures, backups, translation, and Cloudflare's cache</b></summary>

<br>

All of them are off until their lines in `.env.prod` are filled in. That file says what each
line is for.

- **Backups:** an R2 bucket and a token for it, in the `R2_` lines. A server that starts with
  no database fetches it from there by itself. To go back to an older daily copy:

  ```bash
  docker exec blog-prod-web-1 node /app/snapshot.cjs list
  docker exec blog-prod-web-1 node /app/snapshot.cjs get latest /data/restored.db
  ```

  then stop the container, move `blog.db`, `blog.db-wal`, `blog.db-shm` and
  `.blog.db-litestream` out of the way, rename `restored.db` to `blog.db`, and start it.
  ⛔ Try this once before you need it.
- **Pictures:** a second bucket with a public address, and a **second token**, in the
  `MEDIA_R2_` lines. The browser uploads straight to the bucket, so the bucket needs a CORS
  rule that allows `PUT` from your address with the header `content-type`.
- **Translation:** a DeepL key. The free one works.
- **Cloudflare's cache:** with your zone's id and a token that can only purge, a published
  post replaces the cached page at once.

</details>

## What it does not do

- One author. No accounts, comments, or newsletter.
- English and Chinese only. The words are in `src/i18n/words.ts`, but a third language is
  more work than a third list of words.
- **Pictures, thumbnails and backups need a [Cloudflare R2](https://developers.cloudflare.com/r2/)
  account.** The free amount is plenty. Without one, everything else works.
- No themes and no plugins. You change it by changing the code.

## How it was built

This is the public copy of a private repo. The work happened there, one issue and one pull
request at a time, and its history stays private because it describes a real server. So this
repo has few commits, and these are the real numbers:

| Commits | Pull requests merged | Lines of code | Lines of tests | From | To |
|:-:|:-:|:-:|:-:|:-:|:-:|
| **231** | **223** | **31756** | **29726** | 2026-09-14 | 2026-12-22 |

**[Everything that was built, and when →](HISTORY.md)**

A check that has never failed proves nothing, so I break mine on purpose to see them go red.
Six guards stand in front of every release. Each refuses:

| | |
|---|---|
| 1 | a site that needs a rebuild to publish |
| 2 | an admin page a stranger can open |
| 3 | a page that contacts anybody the privacy policy does not name |
| 4 | a container that could disturb its neighbours |
| 5 | the development sign-in, in a real build |
| 6 | a secret in what was built |

```bash
npm run lint && npm run typecheck && npm run test && npm run build
```

Comments mention numbers such as `#251`, and a neighbour called MiO. The numbers are issues in
the private repo. MiO is another project of mine on the same server, and it is why the blog is
so careful about memory and ports.

I write this for my own site. You are welcome to copy it and change it. I may not answer
requests.

## Licence

The code is [MIT](LICENSE). My posts and pictures are not in this repo, and they are
© Dylan Yu, all rights reserved.
