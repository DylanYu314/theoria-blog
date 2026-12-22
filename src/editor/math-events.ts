/**
 * The bridge between a maths node view and the toolbar (#146).
 *
 * ⛔ Why an event rather than a callback into React state.
 *
 * `onClick` is an EXTENSION option, so it is set in extensions.ts - the module
 * the SERVER renderer imports too. A callback that closed over a component's
 * setState would put React in the shared schema module and make the two
 * consumers different, which is the one thing that file exists to prevent.
 *
 * A DOM event has no such reach: extensions.ts stays pure, and the toolbar
 * listens.
 *
 * ⚠️ Nothing here touches `document` at import time, so importing this on the
 * server is harmless. `dispatch` is only ever called from a node view, which
 * only exists in a browser.
 */

export const MATH_CLICK_EVENT = 'theoria:math-click';

export interface MathClickDetail {
  kind: 'inlineMath' | 'blockMath';
  latex: string;
  pos: number;
}

export function dispatchMathClick(detail: MathClickDetail): void {
  if (typeof document === 'undefined') return;
  document.dispatchEvent(new CustomEvent<MathClickDetail>(MATH_CLICK_EVENT, { detail }));
}
