// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import type { Editor as ReactEditor } from '@tiptap/react';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { ImageDrop } from '../src/editor/image-drop';
import { IMAGE_UPLOAD_ERROR_EVENT } from '../src/editor/upload-image';
import type { ImageUploadErrorDetail } from '../src/editor/upload-image';
import { Toolbar } from '../src/editor/Toolbar';

/**
 * ⭐ Issue #180. A drop whose upload failed inserted nothing and said nothing —
 * the file simply did not appear.
 *
 * ⛔ THE WHOLE CHAIN, not the handler alone. The upload is three requests and
 * the message crosses a DOM event into React before I ever see it, and every
 * stage in between is somewhere it can be lost. Only `fetch` is stubbed here:
 * the real `uploadImage`, the real `UploadFailed`, the real drop handler, the
 * real toolbar.
 *
 * ⚠️ §2.4's acceptance test is inserting an image WITHOUT reading the
 * documentation. A silent failure is exactly the case where I would conclude
 * the feature does not work.
 */

/** ⚠️ The file's byte length is the stub's discriminator — one per outcome. */
const GOOD = 'ok';
const SIGN_REFUSES = 'x'.repeat(5);
const PROCESS_REFUSES = 'x'.repeat(3);

const SIGN_MESSAGE = 'that image is bigger than the 10 MB I accept';
const PROCESS_MESSAGE = 'that image is already smaller than the smallest size I make';

function file(bytes: string, name: string): File {
  return new File([bytes], name, { type: 'image/png' });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

/**
 * The three real steps of `uploadImage`, answered as R2 and the admin routes
 * would answer them. ⛔ Anything else throws rather than returning a default —
 * a stub that quietly answers an unexpected url is a stub that can make a
 * broken chain look whole.
 */
function stubFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);

    if (url === '/api/admin/media') {
      const { contentLength } = JSON.parse(String(init?.body)) as { contentLength: number };
      if (contentLength === SIGN_REFUSES.length) return json(400, { error: SIGN_MESSAGE });
      return json(200, {
        url: 'https://r2.example/put',
        headers: { 'content-type': 'image/png' },
        key: `media/${contentLength}`,
        publicUrl: `https://img.yoursite.example/media/${contentLength}.webp`,
      });
    }

    if (url === 'https://r2.example/put') return new Response(null, { status: 200 });

    if (url === '/api/admin/media/process') {
      const { key } = JSON.parse(String(init?.body)) as { key: string };
      if (key === `media/${PROCESS_REFUSES.length}`) return json(400, { error: PROCESS_MESSAGE });
      return json(200, { width: 1200, height: 800, blurhash: 'LKO2?U%2Tw=w]~RB' });
    }

    throw new Error(`the stub was asked for an url the upload should never request: ${url}`);
  });
}

function makeEditor(): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  return new Editor({
    element,
    extensions: [...editorExtensions, ImageDrop],
    content: '<p></p>',
    editorProps: { attributes: { ...EDITOR_ATTRIBUTES } },
  });
}

/** Drives the handler the extension actually registers, not a private function. */
function drop(editor: Editor, files: File[]): void {
  ImageDrop.options.onDrop?.(editor, files, 1);
}

function images(editor: Editor): string[] {
  const srcs: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'blogImage') srcs.push(node.attrs.src as string);
  });
  return srcs.sort();
}

let reported: string[] = [];
let listen: (event: Event) => void;

beforeEach(() => {
  reported = [];
  listen = (event: Event) => {
    reported.push((event as CustomEvent<ImageUploadErrorDetail>).detail.message);
  };
  document.addEventListener(IMAGE_UPLOAD_ERROR_EVENT, listen);
  vi.stubGlobal('fetch', stubFetch());
});

afterEach(() => {
  document.removeEventListener(IMAGE_UPLOAD_ERROR_EVENT, listen);
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('a request that never completes (#194)', () => {
  /**
   * ⛔ A BLOCKED REQUEST THROWS, it does not come back with a status. A refused
   * CORS preflight, an unreachable origin and a dropped network all reject
   * `fetch` — so they skipped every status check and arrived as "something went
   * wrong", which is the one message with nothing in it.
   *
   * ⚠️ The fixture REJECTS. A 403 response and a rejection take different
   * branches, and only the first was ever exercised — which is exactly why the
   * real thing was not caught.
   */
  it('⛔ names the put step when the request is refused rather than answered', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/admin/media') {
          return json(200, {
            url: 'https://r2.example/put',
            headers: { 'content-type': 'image/png' },
            key: 'media/2',
            publicUrl: 'https://img.yoursite.example/media/2.webp',
          });
        }
        // ⚠️ What a browser does with a refused preflight: it throws.
        throw new TypeError('NetworkError when attempting to fetch resource.');
      }),
    );

    const editor = makeEditor();
    drop(editor, [file(GOOD, 'blocked.png')]);

    await vi.waitFor(() => expect(reported).toHaveLength(1));
    expect(reported[0]).toContain('blocked.png');
    expect(reported[0]).toContain('put step');
    expect(reported[0]).toContain('CORS');
    // ⛔ And NOT the message that has no information in it.
    expect(reported[0]).not.toContain('something went wrong');
  });

  /**
   * ⛔ #330. The page's OWN policy refusing the PUT rejects exactly like a refused
   * preflight — and for a month that was the real cause, while the message said CORS.
   * The browser announces this one with a `securitypolicyviolation` event, measured in
   * Chromium and Firefox arriving AFTER the rejection and before a zero-delay timeout;
   * the stub queues it the same way.
   */
  function blockedByPolicy(blockedURI: string) {
    return vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/admin/media') {
        return json(200, { url: 'https://acct.r2.cloudflarestorage.com/put', headers: { 'content-type': 'image/png' }, key: 'media/3', publicUrl: 'https://img.yoursite.example/media/3.webp' });
      }
      setTimeout(() => document.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), { blockedURI, violatedDirective: 'connect-src' })), 0);
      throw new TypeError('NetworkError when attempting to fetch resource.');
    });
  }

  it("⛔ says it was this page's Content-Security-Policy, not the bucket's CORS", async () => {
    vi.stubGlobal('fetch', blockedByPolicy('https://acct.r2.cloudflarestorage.com/put?X-Amz-Signature=x'));
    drop(makeEditor(), [file(GOOD, 'policed.png')]);
    await vi.waitFor(() => expect(reported).toHaveLength(1));
    expect(reported[0]).toContain('Content-Security-Policy blocked the request (connect-src)');
    expect(reported[0]).not.toContain('CORS');
  });

  it('the control: a violation for some OTHER url does not change the message', async () => {
    vi.stubGlobal('fetch', blockedByPolicy('https://elsewhere.example/thing'));
    drop(makeEditor(), [file(GOOD, 'unrelated.png')]);
    await vi.waitFor(() => expect(reported).toHaveLength(1));
    expect(reported[0]).toContain('CORS');
  });

  it('⛔ and names the sign step when it is the admin route that cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('NetworkError when attempting to fetch resource.');
      }),
    );

    const editor = makeEditor();
    drop(editor, [file(GOOD, 'offline.png')]);

    await vi.waitFor(() => expect(reported).toHaveLength(1));
    expect(reported[0]).toContain('sign step');
    // ⚠️ The CORS guess belongs to the PUT, which is the only cross-origin step.
    expect(reported[0]).not.toContain('CORS');
  });
});

describe('a dropped image that fails (#180)', () => {
  /**
   * ⛔ THE CONTROL, and it is the one that matters. A handler that announced an
   * error on every drop would look like careful error handling and be a broken
   * editor — and "no error was reported" is an EMPTY-result assertion, so it is
   * paired with the image actually arriving. Both halves, one test.
   */
  it('⛔ a drop that SUCCEEDS inserts the image and says nothing', async () => {
    const editor = makeEditor();
    drop(editor, [file(GOOD, 'good.png')]);

    await vi.waitFor(() => expect(images(editor)).toHaveLength(1));
    expect(images(editor)[0]).toBe(`https://img.yoursite.example/media/${GOOD.length}.webp`);
    expect(reported).toEqual([]);
  });

  it('names the file and the step when the signing step refuses it', async () => {
    const editor = makeEditor();
    drop(editor, [file(SIGN_REFUSES, 'huge.png')]);

    await vi.waitFor(() => expect(reported).toHaveLength(1));
    expect(reported[0]).toContain('huge.png');
    expect(reported[0]).toContain(SIGN_MESSAGE);
    expect(reported[0]).toContain('sign step');
    expect(images(editor)).toEqual([]);
  });

  /**
   * ⭐ A different step, because it sends me somewhere different: by the process
   * step the original is ALREADY in the bucket, and the message must not read
   * like the upload never happened.
   */
  it('and names the process step when the variants could not be made', async () => {
    const editor = makeEditor();
    drop(editor, [file(PROCESS_REFUSES, 'tiny.png')]);

    await vi.waitFor(() => expect(reported).toHaveLength(1));
    expect(reported[0]).toContain('tiny.png');
    expect(reported[0]).toContain(PROCESS_MESSAGE);
    expect(reported[0]).toContain('process step');
    expect(reported[0]).not.toContain('sign step');
  });

  /**
   * ⛔ The second bug that was hiding inside the first: the catch used to
   * `break`, so a failure in the middle of a batch silently abandoned
   * everything after it.
   */
  it('⛔ three files where the MIDDLE one fails: the other two still arrive', async () => {
    const editor = makeEditor();
    drop(editor, [file(GOOD, 'first.png'), file(SIGN_REFUSES, 'bad.png'), file(PROCESS_REFUSES, 'third.png')]);

    await vi.waitFor(() => expect(reported).toHaveLength(2));
    // ⚠️ first.png uploads; third.png fails at the LAST step, so it is proof the
    // loop reached it — a `break` would have left it unattempted and silent.
    expect(images(editor)).toEqual([`https://img.yoursite.example/media/${GOOD.length}.webp`]);
    expect(reported[0]).toContain('bad.png');
    expect(reported[1]).toContain('third.png');
  });

  /**
   * ⛔ The property the swallow was supposed to protect, and nothing asserted
   * it.
   *
   * ⚠️ Measured while writing this, and the reason in the old comment was wrong:
   * with the catch rethrowing, the editor kept taking input anyway. Throwing
   * costs an unhandled promise rejection, not a wedged editor. The assertion
   * stays because it is the property I care about — I just no longer believe the
   * story about why it might break.
   */
  it('and the editor still takes input afterwards', async () => {
    const editor = makeEditor();
    drop(editor, [file(SIGN_REFUSES, 'huge.png')]);
    await vi.waitFor(() => expect(reported).toHaveLength(1));

    editor.commands.insertContent('still typing');
    expect(editor.getText()).toContain('still typing');
  });

  /**
   * ⭐ AND IT REACHES THE SCREEN. Everything above asserts an event nobody can
   * see. The toolbar is the only place the message is rendered, so this mounts
   * the real one — effects and all, which `renderToStaticMarkup` cannot do —
   * and reads the text out of the DOM.
   */
  it('⭐ and the message appears in the toolbar, where I would actually read it', async () => {
    const editor = makeEditor();
    const host = document.createElement('div');
    document.body.appendChild(host);

    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let root: Root | undefined;
    await act(async () => {
      root = createRoot(host);
      root.render(<Toolbar editor={editor as unknown as ReactEditor} />);
    });

    // ⛔ The control: nothing is shown before anything has failed.
    expect(host.textContent).not.toContain(SIGN_MESSAGE);

    await act(async () => {
      drop(editor, [file(SIGN_REFUSES, 'huge.png')]);
      await vi.waitFor(() => expect(reported).toHaveLength(1));
    });

    expect(host.textContent).toContain('huge.png');
    expect(host.textContent).toContain(SIGN_MESSAGE);

    await act(async () => root?.unmount());
  });
});
