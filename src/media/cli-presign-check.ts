/**
 * Proves R2 ENFORCES the signature, not just that we minted one. Issue #110.
 *
 *   docker exec blog-prod-web-1 node /app/presign-check.cjs
 *
 * ⛔ The unit tests assert what is IN the url. They cannot assert that R2 cares,
 * and the issue is explicit: a disallowed type or an oversized body must be
 * "rejected by R2, not merely by the client". That is a real request or it is
 * nothing.
 *
 * ⚠️ The expiry case does not wait five minutes. It signs with a timestamp an
 * hour in the past, so the url is already expired when it is sent — a real
 * denial, immediately. Waiting would make this a check nobody runs.
 */
import { MediaNotConfigured, mediaConfig } from './r2';
import { PRESIGN_TTL_SECONDS, presignUpload } from './upload';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100' +
    '05fe02fa0000000049454e44ae426082',
  'hex',
);

interface Case {
  what: string;
  expect: 'accepted' | 'refused';
  run: () => Promise<number>;
}

async function main(): Promise<number> {
  let config;
  try {
    config = mediaConfig();
  } catch (error) {
    if (error instanceof MediaNotConfigured) {
      console.error(`⛔ ${error.message}`);
      return 2;
    }
    throw error;
  }

  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);

  const put = async (signedAt: Date, body: Buffer, contentType: string, sentType?: string) => {
    const presigned = await presignUpload({
      config,
      contentType,
      contentLength: body.byteLength,
      now,
      signedAt,
    });
    const response = await fetch(presigned.url, {
      method: 'PUT',
      body: new Uint8Array(body),
      headers: { ...presigned.headers, 'content-type': sentType ?? contentType },
    });
    await response.arrayBuffer().catch(() => undefined);
    return response.status;
  };

  const cases: Case[] = [
    {
      // ⭐ The control. Without this, every refusal below could be R2 refusing
      // everything - which looks like perfect security and is a broken upload.
      what: 'a fresh, correctly signed PUT',
      expect: 'accepted',
      run: () => put(now, PNG, 'image/png'),
    },
    {
      what: `a url signed an hour ago (ttl ${PRESIGN_TTL_SECONDS}s)`,
      expect: 'refused',
      run: () => put(hourAgo, PNG, 'image/png'),
    },
    {
      // ⛔ The signature covers content-type. Sending a different one must fail
      // at R2, before any body is stored.
      what: 'a body sent with a content-type the signature did not cover',
      expect: 'refused',
      run: () => put(now, PNG, 'image/png', 'image/webp'),
    },
    {
      // ⛔ And content-length. A body longer than the signed size is the
      // 10 MB-through-a-384 MB-container case, refused at the edge.
      what: 'a body longer than the signed content-length',
      expect: 'refused',
      run: async () => {
        const presigned = await presignUpload({
          config,
          contentType: 'image/png',
          contentLength: PNG.byteLength,
          now,
        });
        const bigger = Buffer.concat([PNG, Buffer.alloc(1024)]);
        const response = await fetch(presigned.url, {
          method: 'PUT',
          body: new Uint8Array(bigger),
          headers: { 'content-type': 'image/png' },
        });
        await response.arrayBuffer().catch(() => undefined);
        return response.status;
      },
    },
  ];

  let pass = true;
  for (const item of cases) {
    let status: number;
    try {
      status = await item.run();
    } catch (error) {
      console.error(`⛔ ${item.what} → could not complete: ${String(error)}`);
      pass = false;
      continue;
    }
    const accepted = status >= 200 && status < 300;
    const correct = item.expect === 'accepted' ? accepted : !accepted;
    if (!correct) pass = false;
    console.log(`${correct ? '✅' : '⛔'} ${item.what} → ${status} (wanted ${item.expect})`);
  }

  console.log(
    pass
      ? '\n⭐ R2 enforces the signature: the right request works and each wrong one is refused.'
      : '\n⛔ The signature is not doing what it claims. Do not build uploads on this.',
  );
  return pass ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error('⛔ the presign check could not complete:', error);
    process.exit(3);
  },
);
