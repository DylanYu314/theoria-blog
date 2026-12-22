import { SITE } from '@/site';
import { DEFAULT_MEDIA_HOST } from '@/media/host';

/**
 * ⭐ Guard 3's constants, in a module that imports nothing heavy so the unit
 * test and the CLI read the same values.
 */

/** The site's public host. Also "self". */
export const SITE_HOST = SITE.domain;

/**
 * ⛔ The hosts beyond self a reader's browser may be sent to, and the policy
 * must name each one it is ACTUALLY sent to. Part 3 of the plan names three;
 * youtube-nocookie arrives with link embeds (#245), and is not here until then —
 * an allowed host nothing uses is a door left open for no reason.
 */
export const ALLOWED_HOSTS: readonly string[] = [DEFAULT_MEDIA_HOST];

/** The policy's source. A .tsx, never a .md — see the test. */
export const POLICY_SOURCE = 'src/app/(public)/privacy/page.tsx';

/** The path it is served at, and the one every public page must link. */
export const POLICY_PATH = '/privacy';
