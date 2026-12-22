import { KEPT_TAG } from './tagged';

/**
 * ⭐ #346, §2.9, ADR-0005 D2. Something that translates pieces of tagged text (tagged.ts).
 *
 * `translatorFrom()` picks one by env. ⭐ No key means null, "no translator": a fresh
 * clone and the tests need no account, and the admin says so where the button would be.
 */
export interface Translator {
  name: string;
  /**
   * One reply per piece, in the same order. ⛔ Throws TranslatorRefused, never returns fewer.
   *
   * Each piece is translated knowing nothing of the others, so `context` says what the
   * whole is about: "bank" in a post about rivers. It is not translated and costs nothing.
   */
  translate(pieces: string[], context: string): Promise<string[]>;
  usage(): Promise<Usage>;
}

export interface Usage {
  used: number;
  limit: number;
}

/** Why there is no translation, as a sentence I can act on. ⛔ Never contains the key. */
export class TranslatorRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TranslatorRefused';
  }
}

/** ADR-0005 D1: the pages are /zh and simplified. What DeepL calls it is DeepL's. */
export const TARGET_LOCALE = 'zh';
const DEEPL_TARGET = 'ZH-HANS';

/** ⚠️ DeepL refuses a request over 128 KiB. Under it with room for the rest of the body. */
export const MAX_REQUEST_BYTES = 100 * 1024;
/** Not a limit in its docs any more; it was 50 for years, and smaller requests fail smaller. */
export const MAX_PIECES = 50;
export const TIMEOUT_MS = 60_000;

type Env = Record<string, string | undefined>;

export function translatorFrom(env: Env = process.env, timeoutMs = TIMEOUT_MS): Translator | null {
  const key = env.DEEPL_API_KEY?.trim();
  return key ? deepl(key, env.DEEPL_API_URL?.trim() || urlFor(key), timeoutMs) : null;
}

/** A free key ends in `:fx` and only works on the free host. */
export function urlFor(key: string): string {
  return key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
}

/** Splits by count and by BYTES: a Chinese or emoji character is several. */
export function batches(pieces: string[]): string[][] {
  const out: string[][] = [];
  let size = 0;
  for (const piece of pieces) {
    // As it will travel: JSON escaping makes a quote or a newline two bytes.
    const bytes = Buffer.byteLength(JSON.stringify(piece)) + 1;
    if (bytes > MAX_REQUEST_BYTES) throw new TranslatorRefused('one paragraph is too long for DeepL — split it in two');
    const last = out.at(-1);
    if (!last || last.length === MAX_PIECES || size + bytes > MAX_REQUEST_BYTES) {
      out.push([piece]);
      size = bytes;
    } else {
      last.push(piece);
      size += bytes;
    }
  }
  return out;
}

function reasonFor(status: number, said: string): string {
  const detail = said ? ` (it said: ${said})` : '';
  if (status === 403) return `DeepL refused the key — check DEEPL_API_KEY in .env.prod${detail}`;
  if (status === 456) return `DeepL's free characters for this month are used up${detail}`;
  if (status === 429 || status === 529) return `DeepL is busy — try again in a minute${detail}`;
  if (status >= 500) return `DeepL had a problem of its own, ${status} — try again later${detail}`;
  return `DeepL refused the request with ${status}${detail}`;
}

function deepl(key: string, base: string, timeoutMs: number): Translator {
  async function call(path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${base.replace(/\/+$/, '')}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: `DeepL-Auth-Key ${key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        // ⛔ An API does not redirect. Whatever does is not DeepL, and gets no second request.
        redirect: 'error',
      });
      // Inside the try: a connection can drop half way through the answer too.
      text = await response.text();
    } catch (error) {
      // ⛔ A rejection, not a status. `fetch failed` alone says nothing; the cause does.
      if (error instanceof Error && error.name === 'TimeoutError') throw new TranslatorRefused(`DeepL did not answer in ${timeoutMs / 1000} seconds — try again`);
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : error instanceof Error ? error.message : String(error);
      throw new TranslatorRefused(`could not reach DeepL: ${cause}`);
    }
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON: a proxy's error page, or nothing. The status below still says something.
    }
    if (!response.ok) {
      const said = (json as { message?: unknown } | null)?.message;
      throw new TranslatorRefused(reasonFor(response.status, typeof said === 'string' ? said.slice(0, 200) : ''));
    }
    return json;
  }

  return {
    name: 'DeepL',
    async translate(pieces, context) {
      const replies: string[] = [];
      for (const batch of batches(pieces)) {
        const answer = (await call('/v2/translate', {
          text: batch,
          context: context.slice(0, 2000),
          source_lang: 'EN',
          target_lang: DEEPL_TARGET,
          tag_handling: 'xml',
          // ⚠️ Said out loud: which version an account gets by default depends on when it
          // first used tags, and only v2 is strict about them.
          tag_handling_version: 'v2',
          ignore_tags: [KEPT_TAG],
        })) as { translations?: { text?: unknown }[] } | null;
        const texts = answer?.translations?.map((t) => t.text) ?? [];
        if (texts.length !== batch.length || !texts.every((t): t is string => typeof t === 'string')) {
          throw new TranslatorRefused(`DeepL answered with ${texts.length} pieces for ${batch.length}`);
        }
        replies.push(...texts);
      }
      return replies;
    },
    async usage() {
      const answer = (await call('/v2/usage')) as { character_count?: unknown; character_limit?: unknown } | null;
      if (typeof answer?.character_count !== 'number' || typeof answer.character_limit !== 'number') {
        throw new TranslatorRefused('DeepL did not say how much is used');
      }
      return { used: answer.character_count, limit: answer.character_limit };
    },
  };
}
