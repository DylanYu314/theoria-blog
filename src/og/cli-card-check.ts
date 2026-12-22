/**
 * Measures what drawing a social card costs, INSIDE the container. Issue #118.
 *
 *   docker exec blog-prod-web-1 node /app/card-check.mjs
 *
 * ⛔ The same reasoning as variants-check (#111): a measurement is only valid where it
 * was taken, and this one is about a 384 MB ceiling on the box MiO shares. Satori,
 * two fonts and sharp all run in that ceiling at publish time.
 *
 * ⭐ It also proves the card can be DRAWN there at all: the fonts are files the image
 * has to carry (Dockerfile), and a card that cannot find them fails only in the
 * container, at publish, as a note nobody reads.
 *
 * ⚠️ No network, no bucket: it draws, checks the PNG, and reports memory.
 *
 * ⚠️ An ES module (.mjs), unlike the other checks. Next traces satori's ESM entry only,
 * because that is what the server imports; a CommonJS bundle asked for
 * `satori/dist/index.cjs`, which is not in the image, and failed there (measured). Same
 * entry as the server, so this draws with exactly the code a publish does.
 */
import sharp from 'sharp';
import { containerMemory } from '@/media/container-memory';
import { CARD_HEIGHT, CARD_WIDTH, renderCard, sharpSettings, uncoveredCharacters } from './card';

const MB = 1024 * 1024;
const mb = (bytes: number) => (bytes / MB).toFixed(1);

/**
 * ⭐ The worst case is the LONGEST title in the most glyph-heavy script: three lines of
 * hanzi at the smallest title size, so satori shapes the most outlines.
 */
const WORST_TITLE = '数学笔记：从零开始学习线性代数、矩阵分解与特征值，以及为什么这些概念在机器学习和图形学中无处不在的长篇解释与例子';

async function main(): Promise<number> {
  // ⛔ READ FIRST, before anything allocates — variants-check's lesson.
  const idle = containerMemory();

  const settings = sharpSettings();
  console.log(`sharp concurrency : ${settings.concurrency}`);
  console.log(`sharp cache       : ${settings.cacheMemory} MB`);
  if (settings.concurrency !== 1 || settings.cacheMemory !== 0) {
    console.error('\n⛔ the memory settings are not what §2.4 requires.');
    return 1;
  }

  const missing = uncoveredCharacters(WORST_TITLE);
  if (missing.length > 0) {
    console.error(`\n⛔ the fixture title has characters the card fonts lack: ${missing.join(' ')}`);
    return 1;
  }

  const baseline = containerMemory();
  if (!baseline || baseline.limit === null) {
    console.error('\n⛔ no cgroup memory limit here, so there is no container to measure.');
    console.error('   Run it inside the container: docker exec blog-prod-web-1 node /app/card-check.mjs');
    return 2;
  }

  let peak = baseline.current;
  const sampler = setInterval(() => {
    const now = containerMemory();
    if (now && now.current > peak) peak = now.current;
  }, 10);

  const started = Date.now();
  const png = await renderCard({ title: WORST_TITLE, publishedAt: Math.floor(Date.now() / 1000) });
  const elapsed = Date.now() - started;
  clearInterval(sampler);
  const after = containerMemory();
  if (after && after.current > peak) peak = after.current;

  /**
   * ⛔ "It returned a buffer" is not the check. A PNG of the right size with no ink
   * where the title goes is a card of blanks — exactly what a missing font produces.
   */
  const meta = await sharp(png).metadata();
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  let inkRows = 0;
  for (let y = 140; y < 500; y++) {
    for (let x = 60; x < info.width - 40; x++) {
      if (data[y * info.width + x]! < 110) {
        inkRows++;
        break;
      }
    }
  }

  const ceilingMb = baseline.limit / MB;
  console.log(`\ncard              : ${meta.format} ${meta.width}x${meta.height}, ${(png.byteLength / 1024).toFixed(0)} KB`);
  console.log(`title ink rows    : ${inkRows}`);
  console.log(`took              : ${elapsed} ms`);
  console.log(`\ncontainer idle    : ${idle ? mb(idle.current) : '?'} MB   ⭐ before this check did anything`);
  console.log(`container peak    : ${mb(peak)} MB   ⭐ the WHOLE container, and what the OOM killer sees`);
  console.log(`ceiling (cgroup)  : ${ceilingMb.toFixed(0)} MB`);
  if (idle) console.log(`cost of the card  : ${mb(peak - idle.current)} MB above idle`);
  console.log(`headroom          : ${(ceilingMb - peak / MB).toFixed(1)} MB`);

  if (meta.format !== 'png' || meta.width !== CARD_WIDTH || meta.height !== CARD_HEIGHT) {
    console.error('\n⛔ the card is not a 1200x630 png.');
    return 1;
  }
  if (inkRows < 40) {
    console.error('\n⛔ the title area is nearly empty — the glyphs did not draw.');
    return 1;
  }
  if (peak / MB >= ceilingMb) {
    console.error('\n⛔ PEAK IS AT OR OVER THE CEILING.');
    return 1;
  }
  console.log('\ncard check passed');
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error('card check could not run:', error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
