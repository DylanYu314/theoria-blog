import { checkPrivacy, contactsIn, cssUrls, linksToPrivacy, LISTING_KINDS, listingPagesIn } from './privacy';
import type { Scanned } from './privacy';
import { ALLOWED_HOSTS, POLICY_PATH, SITE_HOST } from './cli-privacy-config';

/**
 * ⭐ Guard 3, the container half (#241), against a running image:
 *
 *   BASE_URL=http://127.0.0.1:3000 npx tsx src/guards/cli-privacy.ts
 *
 * Scans what a reader is SERVED — the layout, Next's own script and preload
 * tags, the stylesheets and what they import — which no unit test renders. The
 * post-body half is tests/guard-privacy.test.ts, over renderPost's output.
 *
 * ⚠️ Every post in the sitemap is scanned, so the posts guard 1 published into
 * this container in the same run are covered, not only the empty pages.
 */

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');

async function get(path: string): Promise<{ status: number; body: string }> {
  const response = await fetch(`${BASE_URL}${path}`, { redirect: 'manual' });
  return { status: response.status, body: await response.text() };
}

function text(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ');
}

async function main() {
  console.log('guard 3 - privacy-policy');
  console.log(`  base url  ${BASE_URL}`);

  const sitemap = await get('/sitemap.xml');
  const posts = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => new URL(m[1]!).pathname)
    .filter((path) => /^(\/zh)?\/posts\//.test(path));

  // ⭐ #218. /archive by name: its url is fixed and it always answers 200.
  // ⭐ #275. And a missing post beside a missing url, in both languages: thrown while a page
  // renders, a 404 has an empty body, with no link to the policy for this to find.
  const pages = ['/', '/archive', '/search?q=a', POLICY_PATH, `/no-such-page-${Date.now().toString(36)}`, '/posts/no-such-post', '/zh/no-such-page', '/zh/posts/no-such-post', ...posts];
  const scanned: Scanned[] = [];
  const findings: string[] = [];
  const stylesheets = new Set<string>();

  const bodies: string[] = [];
  const scan = async (path: string) => {
    const { status, body } = await get(path);
    bodies.push(body);
    const contacts = contactsIn(body);
    scanned.push({ path, contacts });
    console.log(`    ${String(status).padEnd(4)} ${String(contacts.length).padStart(3)} contacts  ${path}`);

    // ⛔ A mechanism with no way in: the policy has to be reachable from every page.
    if (!linksToPrivacy(body)) findings.push(`${path} does not link to ${POLICY_PATH}`);

    for (const { url, via } of contacts) {
      const resolved = new URL(url, BASE_URL);
      if (via === 'link[rel=stylesheet]' && resolved.origin === BASE_URL) {
        stylesheets.add(resolved.pathname + resolved.search);
      }
    }
  };

  for (const path of pages) await scan(path);
  // ⭐ #218. Then one of each listing those pages link to — found, not listed.
  // ⚠️ Repeated: a post read through a folder is linked only FROM a folder page,
  // which is itself found on the first pass. Bounded, because each pass can only
  // add a kind not yet found.
  const listings: string[] = [];
  for (let pass = 0; pass < LISTING_KINDS.length; pass++) {
    const fresh = listingPagesIn(bodies).filter((path) => !listings.includes(path));
    if (fresh.length === 0) break;
    for (const path of fresh) await scan(path);
    listings.push(...fresh);
  }
  pages.push(...listings);

  // ⛔ #348. CI puts a Chinese post in the container and says so; finding none would mean
  // the link to it, or this search for it, is broken — and would otherwise read as clean.
  if (process.env.EXPECT_CHINESE === '1') {
    for (const kind of [/^\/zh$/, /^\/zh\/posts\//]) {
      if (!listings.some((path) => kind.test(path))) findings.push(`no Chinese page matching ${kind} was found, and one was expected`);
    }
  }

  // ⚠️ A stylesheet is a page too, as far as a browser is concerned: a font or a
  // background image in it is a request the html never mentions.
  for (const path of stylesheets) {
    const { status, body } = await get(path);
    const contacts = cssUrls(body).map((url) => ({ url, via: 'css url()' }));
    scanned.push({ path, contacts });
    console.log(`    ${String(status).padEnd(4)} ${String(contacts.length).padStart(3)} contacts  ${path}`);
    if (status !== 200) findings.push(`${path} is linked by a page and answers ${status}`);
  }

  const policy = await get(POLICY_PATH);
  if (policy.status !== 200) findings.push(`${POLICY_PATH} answers ${policy.status}`);

  const verdict = checkPrivacy({
    scanned,
    origin: BASE_URL,
    siteHost: SITE_HOST,
    allowed: ALLOWED_HOSTS,
    policy: text(policy.body),
    // ⛔ Every page loads at least one script and one stylesheet, so fewer than
    // two per page means the parser stopped seeing tags.
    minimumContacts: pages.length * 2,
  });
  findings.push(...verdict.findings);

  console.log('');
  console.log(`  pages ${pages.length} (${posts.length} posts; listings found: ${listings.length}) · stylesheets ${stylesheets.size}`);
  for (const [host, count] of verdict.hosts) console.log(`    ${String(count).padStart(4)}  ${host}`);
  console.log('');
  for (const finding of findings) console.log(`    FAIL  ${finding}`);

  if (findings.length > 0) {
    console.error('\nguard 3 FAILED');
    process.exit(1);
  }
  console.log('guard 3 passed: every host a reader is sent to is allowed, and the policy names it');
}

main().catch((error) => {
  console.error('guard 3 could not run:', error instanceof Error ? error.message : error);
  process.exit(1);
});
