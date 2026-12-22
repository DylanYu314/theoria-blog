import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The favicon. A small thing, with one assertion that is not small.
 *
 * ⚠️ Issue #44 was not "the site has no icon" - it was that every page load put
 * a 404 in the browser console, and a console with a permanent error in it is a
 * console I stop reading. That is how a real error gets missed.
 */

const ICON = 'src/app/icon.svg';
const svg = existsSync(ICON) ? readFileSync(ICON, 'utf8') : '';

/**
 * ⛔ Comments stripped before any scan.
 *
 * The file explains in a comment that it "can answer prefers-color-scheme". So
 * the assertion below passed with the @media rule DELETED, because the sentence
 * describing the rule was still there. Found by removing the rule and watching
 * the test stay green - the third time this week a scan has matched its own
 * documentation rather than the thing documented.
 */
const code = svg.replace(/<!--[\s\S]*?-->/g, '');

describe('the site icon', () => {
  it('exists where Next looks for it', () => {
    // src/app/icon.svg is a convention: Next serves it and emits the <link>,
    // which is what stops the browser falling back to /favicon.ico.
    expect(existsSync(ICON)).toBe(true);
  });

  it('is an svg element, not something renamed', () => {
    expect(svg).toMatch(/<svg[\s>]/);
    expect(svg).toContain('</svg>');
  });

  /**
   * ⛔ THE ASSERTION THAT MATTERS. Guard 3 (Phase 3) asserts that every host a
   * reader's browser is asked to contact is self, img.yoursite.example or
   * youtube-nocookie.com - and the privacy policy says so in words.
   *
   * An icon is fetched on EVERY page, including the ones with no content. A
   * remote reference here would make the policy false everywhere at once, and
   * it is the last place anyone would look.
   */
  it('contacts nothing off-site', () => {
    // ⚠️ xmlns="http://www.w3.org/2000/svg" is a NAMESPACE IDENTIFIER, not a
    // URL - no browser ever fetches it. My first version of this failed on it,
    // which would have been a test failing for a reason unrelated to its name.
    const fetchable = code.replace(/xmlns(:\w+)?="[^"]*"/g, '');

    expect(fetchable).not.toMatch(/https?:\/\//);
    expect(fetchable).not.toMatch(/\burl\(/);
    expect(fetchable).not.toMatch(/<image\b/);
  });

  it('⛔ that check would notice a remote reference - the control', () => {
    // Otherwise stripping the namespace could have stripped everything, and the
    // assertion above would pass for any icon at all.
    const tampered = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.test/x.png"/></svg>'
      .replace(/xmlns(:\w+)?="[^"]*"/g, '');
    expect(tampered).toMatch(/https?:\/\//);
    expect(tampered).toMatch(/<image\b/);
  });

  it('carries no script', () => {
    // An SVG is a document, and <script> inside one executes.
    expect(code).not.toMatch(/<script\b/i);
    expect(code).not.toMatch(/\son[a-z]+=/i);
  });

  it('answers prefers-color-scheme, so it is visible on both themes', () => {
    // A dark mark on a dark browser chrome is an icon nobody can see.
    expect(code).toContain('@media (prefers-color-scheme: dark)');
  });

  it('⛔ the comment stripper actually strips - the control', () => {
    expect(code).not.toContain('can answer prefers-color-scheme');
    // And does not eat the markup, which would make every scan here vacuous.
    expect(code).toContain('<svg');
    expect(code).toContain('</svg>');
  });

  it('is small enough to be an icon', () => {
    // Not a correctness rule, a smell test: an icon that grew to kilobytes is
    // an illustration someone pasted in.
    expect(Buffer.byteLength(svg)).toBeLessThan(4096);
  });
});
