import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderPost } from '../src/render/publish';
import { CALLOUT_KINDS, DEFAULT_CALLOUT_KIND } from '../src/editor/callout';
import { ALLOWED_TAGS } from '../src/render/sanitize';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/** ⭐ Issue #122 — the callout's kinds, and the nesting the fixtures usually miss. */

const PUBLIC_CSS = POST_STYLESHEET_FILE;
const text = (t: string) => ({ type: 'text', text: t });
const para = (t: string) => ({ type: 'paragraph', content: [text(t)] });
const callout = (kind: string, content: unknown[] = [para('body')]) => ({
  type: 'doc',
  content: [{ type: 'callout', attrs: { kind }, content }],
});

describe('callout kinds', () => {
  it('⛔ every kind renders a class the stylesheet defines', async () => {
    /**
     * ⚠️ The failure this catches is invisible: `callout-whatever` with no rule
     * behind it renders as a plain block. The markup is right, the class is
     * there, and it looks like nothing happened.
     */
    const css = readFileSync(PUBLIC_CSS, 'utf8');
    for (const kind of CALLOUT_KINDS) {
      const rendered = await renderPost(callout(kind));
      expect(rendered.html, kind).toContain(`callout-${kind}`);
      expect(css, `no CSS rule for callout-${kind}`).toContain(`.callout-${kind}`);
    }
  });

  it('⛔ THE CONTROL — there are kinds to check', () => {
    expect(CALLOUT_KINDS.length).toBeGreaterThanOrEqual(3);
    expect(CALLOUT_KINDS).toContain(DEFAULT_CALLOUT_KIND);
  });

  it('⛔ an unknown kind is REJECTED, not rendered unstyled', async () => {
    // Rejection beats filtering: a callout-whatever would look like a plain
    // block and nothing would say why.
    await expect(renderPost(callout('whatever'))).rejects.toThrow();
  });
});

describe('nesting, which flat fixtures never reach', () => {
  it('⭐ a callout containing a list keeps the list', async () => {
    const rendered = await renderPost(
      callout('note', [
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [para('nested item')] }],
        },
      ]),
    );
    expect(rendered.html).toContain('<ul');
    expect(rendered.html).toContain('nested item');
  });

  it('⭐ a table cell containing a link keeps the link', async () => {
    const rendered = await renderPost({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [
                    {
                      type: 'paragraph',
                      content: [
                        {
                          type: 'text',
                          marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
                          text: 'celllink',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(rendered.html).toContain('celllink');
    expect(rendered.html).toContain('href="https://example.com"');
    expect(rendered.html).toContain('<td');
  });

  it('⭐ a callout inside a details keeps both', async () => {
    const rendered = await renderPost({
      type: 'doc',
      content: [
        {
          type: 'details',
          content: [
            { type: 'detailsSummary', content: [text('open me')] },
            {
              type: 'detailsContent',
              content: [
                { type: 'callout', attrs: { kind: 'danger' }, content: [para('deep inside')] },
              ],
            },
          ],
        },
      ],
    });
    expect(rendered.html).toContain('open me');
    expect(rendered.html).toContain('callout-danger');
    expect(rendered.html).toContain('deep inside');
  });
});

describe('the sanitiser allowlist', () => {
  it('⛔ carries every tag these nodes render', () => {
    // ⚠️ Every one of these was stripped WITH its contents before being listed.
    for (const tag of ['aside', 'details', 'summary', 'div', 'table', 'tr', 'th', 'td']) {
      expect(ALLOWED_TAGS, `${tag} is not allowed`).toContain(tag);
    }
  });

  it('⛔ and still refuses the dangerous ones — the control', () => {
    // Widening the list for #122 must not have widened it generally.
    for (const tag of ['script', 'iframe', 'object', 'embed', 'form', 'style']) {
      expect(ALLOWED_TAGS).not.toContain(tag);
    }
  });
});
