import { SITE } from '@/site';
import type { Metadata } from 'next';
import { DEFAULT_MEDIA_HOST } from '@/media/host';
import { THEME_STORAGE_KEY } from '../ThemeChoice';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: `Privacy — ${SITE.name}`,
  description: 'What this blog knows about a reader: nothing it keeps.',
};

/**
 * ⭐ #241. The privacy policy, and guard 3's other half.
 *
 * ⛔ EVERY SENTENCE HERE WAS MEASURED, on 2026-10-19, not reasoned:
 *
 *   - no cookie on any public page, read off the edge for /, a post, /search,
 *     /rss.xml and a 404
 *   - the edge-served html names exactly two hosts, blog.yoursite.example and img.yoursite.example,
 *     and Cloudflare injects nothing (no analytics beacon, no Rocket Loader)
 *   - the only browser storage is the theme choice — and Auto STORES `system`, it
 *     does not remove the key. I wrote "choosing Auto removes it" first; it was false
 *   - no access log: the web server in front has no `log`
 *     directive, and the live container had written 23 lines in its life and
 *     not one of them was a request
 *
 *   - #245: a published post with a link card and a YouTube video names only
 *     img.yoursite.example beyond self — guard 3's own scanner, tests/embed-render.test.ts —
 *     and the player is built only on a click (YouTubeFacade.tsx); the public CSP's
 *     frame-src allows that one host and nothing else
 *
 *   - #289, counting views: what is kept is exactly view_unique's columns; the address
 *     and user agent appear in no table after a view (tests/views.test.ts dumps every
 *     table); a day's salt is deleted 48 h after the day began, pinned at 47 h kept and
 *     48 h gone; raw rows pruned at 90 days; no cookie or storage is written by the
 *     beacon (tests/view-beacon.test.tsx)
 *
 * ⛔ guard 3 (src/guards/privacy.ts) reads the RENDERED pages and fails if a
 * reader's browser is sent anywhere this page does not name. When Phase 4 adds
 * the view counter, this page changes in the same PR or the guard says so.
 *
 * ⚠️ A .tsx, never a .md: `**\/*.md` is in paths-ignore, and a policy CI does not
 * run on is a blind spot. A test holds that.
 */
export default function PrivacyPage() {
  return (
    <main className="home prose">
      <h1>Privacy</h1>
      <p className="meta">Last changed 22 December 2026</p>

      <p>
        This is a personal blog. There are no accounts, no comments and no adverts, and
        nothing here follows you anywhere else. I count how often posts are read, in the
        way set out under <a href="#views">Counting views</a>, and how often they are liked,
        under <a href="#likes">Likes</a>, and I do not know who you are.
      </p>

      <h2>What your browser is asked to contact</h2>
      <ul>
        <li>
          <strong>{SITE.domain}</strong> — the pages, the stylesheet and the scripts
        </li>
        <li>
          <strong>{DEFAULT_MEDIA_HOST}</strong> — the images in posts. It is a storage bucket
          I own, not an image service
        </li>
      </ul>
      <p>
        Nothing else. No fonts, scripts or images are loaded from anyone else&apos;s server,
        and an automated check fails the build if that ever stops being true.
      </p>

      <h2>Links and videos in posts</h2>
      <p>
        A link shown as a card had its title, description and picture copied when I
        published the post. The picture is served from {DEFAULT_MEDIA_HOST} like any other,
        so reading the post sends nothing to the site it links to.
      </p>
      <p>
        A YouTube video is shown the same way: a picture and a link, and nothing is sent to
        YouTube while you read. <strong>If you press play</strong>, your browser loads the
        player from <strong>www.youtube-nocookie.com</strong>, which is YouTube&apos;s, and
        from then on YouTube receives what it would from any visit: your address, your
        browser, and which video you watched. Google&apos;s privacy policy covers that, not
        this one. With JavaScript off, the link opens the video on youtube.com instead.
      </p>

      <h2 id="views">Counting views</h2>
      <p>
        When a post has been on your screen for three seconds, your browser tells this site
        so, once. That message says which post, and which page sent you to it, if any.
      </p>
      <p>What is kept, for each post you read, once per day:</p>
      <ul>
        <li>the day and the post</li>
        <li>
          the <strong>name</strong> of the site that linked you here — never the address of
          the page, which can contain what you searched for
        </li>
        <li>your country, as Cloudflare&apos;s two-letter code</li>
        <li>whether it looked like a bot, so bots can be left out of the totals</li>
        <li>
          a scrambled value, so you are counted once a day however many times you reload.
          It is made from your network address and browser name with a random key for that
          day; your address itself is never written down. <strong>Each day&apos;s key is
          deleted two days after the day begins</strong>, and is gone from
          the <a href="#backups">backups</a> about two days later. After that the scrambled value
          cannot be traced back to anyone or matched with any other day&apos;s
        </li>
      </ul>
      <p>
        No cookie and nothing stored in your browser is involved, and with JavaScript off
        you are never counted at all. The individual records are deleted after 90 days and
        only the daily totals stay. The totals are for me: no view count is ever shown on
        this site.
      </p>

      <h2 id="likes">Likes</h2>
      <p>
        A post has a Like button. Pressing it tells this site which post, and that is all
        it sends. The number of likes is shown next to the button; it is the only count
        anyone else sees.
      </p>
      <p>What is kept, for each like:</p>
      <ul>
        <li>the post</li>
        <li>
          a scrambled value, so liking twice counts once. It is made the same way as for
          views — your network address and browser name, with a random key — except that
          the key lasts <strong>thirty days</strong> rather than one, so that a like stays a
          single like for longer. Your address itself is never written down.{' '}
          <strong>Each key is deleted when its thirty days are over</strong>, and is gone from
          the <a href="#backups">backups</a> about two days later; after that the
          scrambled values cannot be traced back to anyone, and you could like the post once
          more
        </li>
      </ul>
      <p>
        No cookie, and nothing is stored in your browser. Whether you have already liked a
        post is worked out by the server from the same scrambled value, for the rest of
        those thirty days. With JavaScript off there is no button.
      </p>

      <h2>Cookies and storage</h2>
      <p>
        No cookies. If you choose Auto, Light or Dark in the menu, that choice is saved in
        your browser&apos;s own storage under <code>{THEME_STORAGE_KEY}</code> so the next
        page remembers it. It never leaves your browser — the server cannot see it, and
        clearing this site&apos;s data in your browser deletes it.
      </p>

      <h2>Cloudflare</h2>
      <p>
        Both hosts sit behind Cloudflare, which delivers the pages and protects the server.
        Like any network in the path, Cloudflare sees your IP address and the address of the
        page you asked for. Its dashboard shows me traffic totals for the site as a whole,
        not a record of any one visitor. Its own
        terms are at <a href="https://www.cloudflare.com/privacypolicy/">cloudflare.com/privacypolicy</a>.
      </p>

      <h2>The server</h2>
      <p>
        The server behind Cloudflare keeps no access log. What you type into Search is sent
        as part of the page address, used to find matching posts, and not stored.
      </p>

      <h2 id="backups">Backups</h2>
      <p>
        The database is copied to private storage in two ways, so that I do not lose my posts.
        One copy follows every change as it happens, deletions included, and keeps about two
        days of history. The other is made once a day and kept for thirty days. The keys
        described above are taken out of the daily copy before it is stored, and so is any
        record of a view that would be more than 90 days old before the copy is deleted.
      </p>

      <h2>If this changes</h2>
      <p>
        If what is counted or kept ever changes, this page changes first — and it will stay
        without cookies and without keeping anything that identifies you.
      </p>
    </main>
  );
}
