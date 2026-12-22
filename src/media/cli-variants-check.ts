/**
 * Measures what processing the largest allowed image costs, INSIDE the
 * container. Issue #111.
 *
 *   docker exec blog-prod-web-1 node /app/variants-check.cjs
 *
 * ⛔ MEASURE THE CONTAINER, NOT THE LAPTOP. The issue says so and the reason is
 * the whole point: a measurement is only valid in the environment it was taken
 * in, and this one is about a 384 MB ceiling on a box MiO shares. My machine has
 * 16 cores and no cgroup limit; it can tell me nothing useful about either.
 *
 * ⚠️ It touches no network and no bucket. It generates an image, processes it,
 * and reports RSS — so it is safe to run whenever, and it does not depend on the
 * media credential being present.
 */
import sharp from 'sharp';
import { MAX_UPLOAD_BYTES } from './upload';
import { MAX_INPUT_PIXELS, VARIANT_WIDTHS, cleanOriginal, processImage, sharpSettings } from './variants';
import { containerMemory } from './container-memory';

const MB = 1024 * 1024;
const mb = (bytes: number) => (bytes / MB).toFixed(1);

/**
 * ⛔ The ceiling is READ FROM THE CGROUP, not typed here.
 *
 * A 384 in this file and a different number in docker-compose.prod.yml is
 * exactly the drift this project keeps finding — and the check would go on
 * reporting comfortable headroom against a limit that no longer exists.
 */

async function main(): Promise<number> {
  /**
   * ⛔ READ FIRST, before anything allocates.
   *
   * The first version took this AFTER building the test fixture, so it reported
   * 147.8 MB as "container before" when the container was idling at 63 MB — the
   * fixture's own 72 MB raw buffer was already in the number. Anyone reading the
   * output would compute the cost of processing as 30 MB when it is nearer 115.
   *
   * ⚠️ The verdict was never wrong: headroom is computed from the PEAK, which is
   * measured correctly either way. The label was wrong, which is its own kind of
   * wrong in a check whose only job is an honest number.
   */
  const idle = containerMemory();

  const settings = sharpSettings();
  console.log(`sharp concurrency : ${settings.concurrency}`);
  console.log(`sharp cache       : ${settings.cacheMemory} MB`);
  console.log(`cpus visible      : ${(await import('node:os')).cpus().length}`);

  if (settings.concurrency !== 1 || settings.cacheMemory !== 0) {
    console.error('\n⛔ the memory settings are not what §2.4 requires.');
    return 1;
  }

  /**
   * ⛔ THE WORST CASE IS THE MOST PIXELS, NOT THE BIGGEST FILE.
   *
   * My first version of this generated a 48 MB source — five times over the
   * upload cap, so a case that cannot happen. The real worst case is the
   * opposite: an image that slips UNDER the 10 MB cap and still decodes to
   * something enormous. Measured on 2026-09-18:
   *
   *   6000x4000  24 MP → jpeg 0.19 MB, raw decode ≈  92 MB
   *   8000x6000  48 MP → jpeg 0.36 MB, raw decode ≈ 183 MB
   *
   * So this measures at exactly MAX_INPUT_PIXELS, encoded small enough to have
   * been accepted by the presigned PUT — the largest thing that can actually
   * reach this code.
   */
  const side = Math.floor(Math.sqrt(MAX_INPUT_PIXELS));
  console.log(`\nbuilding a ${side}x${side} source (${(MAX_INPUT_PIXELS / 1e6).toFixed(1)} MP, the cap)…`);
  const raw = Buffer.alloc(side * side * 3);
  for (let i = 0; i < raw.length; i += 3) {
    // ⚠️ Photographic-ish, not flat colour: a solid rectangle decodes to almost
    // nothing and would report a comfortable number about a case that never
    // happens.
    const v = ((i / 3) % side) & 255;
    raw[i] = v;
    raw[i + 1] = 255 - v;
    raw[i + 2] = (v * 3) & 255;
  }
  const source = await sharp(raw, { raw: { width: side, height: side, channels: 3 } })
    .jpeg({ quality: 85 })
    // ⛔ #408. Lying down, as a phone writes it. Turning the whole picture filled the container.
    .withMetadata({ orientation: 6 })
    .toBuffer();

  console.log(
    `source            : ${mb(source.byteLength)} MB encoded, ${(MAX_INPUT_PIXELS / 1e6).toFixed(1)} MP`,
  );
  if (source.byteLength > MAX_UPLOAD_BYTES) {
    console.error(
      `\n⛔ the generated source is ${mb(source.byteLength)} MB, over the ${mb(MAX_UPLOAD_BYTES)} MB`,
    );
    console.error('   upload cap - so this is measuring a case that cannot reach the code.');
    return 1;
  }

  /**
   * ⛔ THE CGROUP, NOT THIS PROCESS. Issue #175.
   *
   * `docker exec` starts a SECOND node process in the container, so
   * `process.memoryUsage().rss` measures only this one — while the web server
   * sits beside it sharing the same limit. The first version of this check
   * reported 216 MB of headroom on the droplet when the truth was about 152 MB,
   * because it ignored the 63 MB the server was already using.
   *
   * `memory.current` counts every process in the container, which is what the
   * OOM killer counts.
   */
  const baseline = containerMemory();
  if (!baseline) {
    console.error('\n⛔ no cgroup memory accounting here, so there is no container to measure.');
    console.error('   This is the right answer on a laptop and the wrong place to run this.');
    console.error('   Run it inside the container: docker exec blog-prod-web-1 node /app/variants-check.cjs');
    return 2;
  }
  if (baseline.limit === null) {
    console.error('\n⛔ the cgroup reports no memory limit, so "headroom" would be meaningless.');
    return 2;
  }

  const ceilingMb = baseline.limit / MB;
  let peak = baseline.current;
  const sampler = setInterval(() => {
    const now = containerMemory();
    if (now && now.current > peak) peak = now.current;
  }, 20);

  const started = Date.now();
  const cleaned = await cleanOriginal(source);
  if (!cleaned) {
    console.error('\n⛔ the photo was not cleaned, so this measured less than an upload costs.');
    return 1;
  }
  const processed = await processImage(cleaned);
  const elapsed = Date.now() - started;
  clearInterval(sampler);

  const after = containerMemory();
  if (after && after.current > peak) peak = after.current;

  console.log(`\nvariants          : ${processed.variants.map((v) => v.width).join(', ')}`);
  console.log(`blurhash          : ${processed.blurhash}`);
  console.log(`took              : ${elapsed} ms`);
  console.log(`\nsource            : ${baseline.source}`);
  console.log(`container idle    : ${idle ? mb(idle.current) : '?'} MB   ⭐ before this check did anything`);
  console.log(`container + fixture: ${mb(baseline.current)} MB   ⚠️ the test image is ~72 MB of that`);
  console.log(`container peak    : ${mb(peak)} MB   ⭐ the WHOLE container, and what the OOM killer sees`);
  console.log(`container after   : ${mb(after?.current ?? peak)} MB`);
  console.log(`ceiling (cgroup)  : ${ceilingMb.toFixed(0)} MB`);
  console.log(`this process RSS  : ${mb(process.memoryUsage().rss)} MB   ⚠️ NOT the number that matters`);

  const headroom = ceilingMb - peak / MB;
  if (idle) {
    console.log(`cost of the work  : ${mb(peak - idle.current)} MB above idle`);
  }
  console.log(`headroom          : ${headroom.toFixed(1)} MB`);

  if (processed.variants.length !== VARIANT_WIDTHS.length) {
    console.error('\n⛔ not every variant was produced.');
    return 1;
  }
  if (peak / MB >= ceilingMb) {
    console.error('\n⛔ PEAK RSS IS AT OR OVER THE CEILING. The OOM killer takes this container,');
    console.error('   on the box MiO shares. Do not ship image processing like this.');
    return 1;
  }
  if (headroom < 64) {
    console.error(`\n⚠️ only ${headroom.toFixed(1)} MB of headroom. It fits, but not comfortably —`);
    console.error('   and the container also has to serve requests while this runs.');
    return 1;
  }

  console.log('\n⭐ processed the largest realistic image inside the ceiling, with headroom.');
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error('⛔ the variants check could not complete:', error);
    process.exit(3);
  },
);
