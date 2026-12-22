# Theoria

A blog for one person, on your own server. You write in the browser, press **Publish**, and
the post is live a moment later: nothing is rebuilt and nothing is redeployed.

I built it for [blog.dlany.uk](https://blog.dlany.uk), which runs exactly this code.

![A post](assets/readme/post.png)

**Writing.** A rich editor with tables, callouts, maths, code, link cards, YouTube videos and
images you can resize and align. Drafts save themselves. Posts can be scheduled, every
published version is kept, and Markdown goes in and out.

**Reading.** Light and dark, a table of contents, an archive, folders, tags, categories, and
search that works for English and Chinese. RSS, Atom, a sitemap, and a card for each post
when somebody shares it.

**Two languages.** The site is in English and Chinese. DeepL can draft the translation of a
post, and nobody sees it until you have read it.

**Private by design.** No cookies for readers, no third-party scripts, no fonts from
somewhere else. Views and likes are counted without knowing who anybody is. You sign in with
a passkey, so there is no password to steal.

**Small.** One container under 384 MB, one SQLite file. Changes are copied to storage as you
make them, and a whole copy is kept every day.

## What it does not do

- One author. No accounts, comments, or newsletter.
- English and Chinese only. The words are in `src/i18n/words.ts`, but a third language is
  more work than a third list of words.
- **Pictures, thumbnails and backups need a [Cloudflare R2](https://developers.cloudflare.com/r2/)
  account.** The free amount is plenty. Without one, everything else works.
- No themes and no plugins. You change it by changing the code.

## Try it on your computer

You need Node 22 or newer and **npm 11**. ⚠️ Node 22 comes with npm 10, which fails here with
`Cannot read properties of null (reading 'edgesOut')`.

```bash
npm install -g npm@11.19.1      # only if `npm -v` says 10
npm ci
export DATABASE_URL="$PWD/data/blog.dev.db"
npm run db:migrate              # makes the database
npm run seed:dev                # if you want fifty made-up posts to look at
npm run dev
```

Open <http://localhost:3000/dev-sign-in> in Chrome or Firefox. It signs you in and takes you
to your posts. That page exists only in development.

⚠️ When you publish here, the editor says that the cache was not purged. There is no cache on
your computer, so that is expected: the post is live.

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

## Pictures, backups, translation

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

## Working on it

```bash
npm run lint && npm run typecheck && npm run test && npm run build
```

Why it is made this way: [the architecture](docs/adr/0001-architecture.md),
[the parts](docs/adr/0002-stack.md), [the colours](docs/adr/0003-generated-palette.md),
[tags and folders](docs/adr/0004-taxonomy.md), [translation](docs/adr/0005-translation.md).

Comments mention numbers such as `#251`, and a neighbour called MiO. The numbers are issues
in the private repo this is copied from. MiO is another project of mine on the same server,
and it is why the blog is so careful about memory and ports.

I write this for my own site. You are welcome to copy it and change it. I may not answer
requests.

## Licence

The code is MIT: see [LICENSE](LICENSE). My posts and pictures are not in this repo, and they
are © Dylan Yu, all rights reserved.
