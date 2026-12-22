// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ADMIN_CSS } from '../src/admin/css';

/**
 * ⭐ Issue #145. The recovery form existed, was mounted and worked. It was a
 * 0.9rem #666 inline link under the sign-in button, and I went looking for it
 * with the ten printed codes in my hand and did not find it.
 *
 * ⛔ That is the same class of defect as the one RecoveryForm.tsx was written to
 * fix — a mechanism with no usable way in — one step along. The moment it is
 * needed is the moment I am locked out, on a device that cannot sign in.
 *
 * ⚠️ These assert on COMPUTED STYLE, not on class names. "It has className
 * secondary" is a fact about my markup; whether the control looks like a
 * footnote is a fact about the page, and it is the one that was wrong.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

const { RecoveryForm } = await import('../src/components/RecoveryForm');
const { default: SignInPage } = await import('../src/app/(admin)/admin/sign-in/page');

function mount(markup: string): HTMLElement {
  document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
  document.body.innerHTML = `<div class="admin">${markup}</div>`;
  return document.body.firstElementChild as HTMLElement;
}

const recoveryButton = (root: HTMLElement) =>
  [...root.querySelectorAll('button')].find((b) => /recovery code/i.test(b.textContent ?? ''));

describe('the way in is findable before anything is clicked', () => {
  it('the sign-in page names a recovery code on first render', () => {
    const html = renderToStaticMarkup(<SignInPage />);
    expect(html.toLowerCase()).toContain('recovery code');
  });

  /**
   * ⚠️ Separately, and on the LEDE specifically.
   *
   * I deleted "or use a recovery code below" from the lede to watch the test
   * above fail, and it stayed green — it was matching the same words inside the
   * section further down. Right words, wrong occurrence. The sentence under the
   * title is the one line I am certain to read, so it gets its own assertion
   * instead of riding on someone else's.
   */
  it('and the lede itself points at the alternative', () => {
    const root = mount(renderToStaticMarkup(<SignInPage />));
    const lede = root.querySelector('p.lede');
    expect(lede, 'no lede on the sign-in page').not.toBeNull();
    expect(lede?.textContent?.toLowerCase()).toContain('recovery code');
  });

  it('and it offers it under a heading, not as a trailing sentence', () => {
    const root = mount(renderToStaticMarkup(<RecoveryForm />));
    const heading = root.querySelector('h2');
    expect(heading).not.toBeNull();
    expect(heading?.textContent).toMatch(/passkey/i);
  });

  /**
   * ⛔ THE ASSERTION THAT WOULD HAVE CAUGHT IT. The old affordance was
   * `className="linkish"`, which the admin stylesheet renders as no background,
   * no border and inherited colour — a sentence with an underline in it.
   *
   * A real button has a border. That is the difference, measured.
   */
  it('the control is a button, not an underlined word in a sentence', () => {
    const root = mount(renderToStaticMarkup(<RecoveryForm />));
    const button = recoveryButton(root);
    expect(button, 'no control offering a recovery code at all').toBeDefined();

    const style = getComputedStyle(button!);
    expect(style.borderTopStyle).toBe('solid');
    expect(style.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    // ⚠️ No text-decoration assertion here. jsdom does not expand the
    // `text-decoration` shorthand, so `textDecorationLine` reads 'none' for the
    // underlined `.linkish` button too — it could not fail either way. The
    // border and the ground are the two that actually discriminate, proven by
    // the control below.
  });

  /**
   * ⛔ The control for that control. `linkish` must still compute to the
   * footnote appearance — otherwise the test above passes because every button
   * in the admin looks the same, and it has measured nothing.
   */
  it('and a linkish button really does still look like a footnote', () => {
    const root = mount('<button type="button" class="linkish">Use a recovery code</button>');
    const style = getComputedStyle(root.querySelector('button')!);
    expect(style.borderTopStyle).not.toBe('solid');
    expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  });

  /**
   * ⚠️ It must not be smaller than the page's own text. The old one was .9rem
   * against a 15px body, which is part of how it disappeared.
   */
  it('and it is not set smaller than the page around it', () => {
    const root = mount(renderToStaticMarkup(<RecoveryForm />));
    const button = recoveryButton(root)!;
    expect(getComputedStyle(button).fontSize).toBe(getComputedStyle(root).fontSize);
  });
});

describe('what it says about a device with no passkey', () => {
  /**
   * ⭐ Both cases, because I did not know which one I was in — that is #150.
   * A synced passkey is already on the new device and needs no code at all;
   * a device-bound one needs the code. Naming only one is how I concluded the
   * QR dance was the only way.
   */
  it('names the synced case and the code case', () => {
    const text = mount(renderToStaticMarkup(<RecoveryForm />)).textContent ?? '';
    expect(text).toMatch(/synced/i);
    expect(text).toMatch(/recovery code/i);
  });

});
