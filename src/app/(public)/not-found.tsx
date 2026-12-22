import { NotFoundContent } from './NotFoundContent';

/**
 * ⛔ #250. For `notFound()` inside a public page — `/posts/<missing>`, a draft's
 * slug. Those already sit inside the `(public)` layout, so the nav is drawn
 * there; drawing it here too put TWO navs on the page, measured in Chromium.
 */
export default function PublicNotFound() {
  return <NotFoundContent />;
}
