/**
 * What the Graph view looks like on screen, read from cytoscape's rendered values (2026-12-09).
 *
 * Why this file exists: the step's pass criteria are about what the user sees (text size, cards
 * cut by the canvas edge), and those depend on the zoom, the canvas size and the renderer; a number
 * computed from this code's own constants would only repeat its assumptions. So the readout asks
 * the renderer: `renderedStyle('font-size')` (the font after zoom) and `renderedBoundingBox()` (the
 * card's box in canvas pixels). A convenience shown under the legend's detail toggle; the
 * measurement of record is still a screenshot.
 * Decisions: the font reported is the smallest over visible cards (the hardest one to read);
 * a card counts as in view only when its whole box is inside the canvas. Generic: no research
 * knowledge here, so it can go upstream.
 */
import type { Core, NodeSingular } from 'cytoscape';

export interface ScreenStats { zoom: number; renderedFontPx: number; inView: number; total: number }

/**
 * When the readout is computed (2026-12-09). Walking every visible card on every pan and zoom event,
 * for any ontology and while the readout was hidden, cost a React render per viewport event. Now
 * nothing is computed while the readout is hidden, and while it is shown at most once per animation
 * frame however many events arrive. `raf` is injectable for tests.
 */
export function readoutScheduler(cy: Core, onStats: (s: ScreenStats) => void,
                                 raf: (cb: () => void) => number = (cb) => requestAnimationFrame(cb)) {
  let enabled = false, pending = false;
  const run = () => { pending = false; if (enabled) onStats(screenStats(cy)); };
  const request = () => {
    if (!enabled || pending) return;
    pending = true;
    raf(run);
  };
  return {
    request,
    setEnabled(on: boolean) { enabled = on; if (on) request(); },
  };
}

export function screenStats(cy: Core): ScreenStats {
  const w = cy.width(), h = cy.height();
  const nodes = cy.nodes().filter(':visible').toArray() as NodeSingular[];
  let font = Infinity, inView = 0;
  for (const n of nodes) {
    const px = parseFloat(String(n.renderedStyle('font-size')));
    if (Number.isFinite(px)) font = Math.min(font, px);
    const b = n.renderedBoundingBox({});
    if (b.x1 >= 0 && b.y1 >= 0 && b.x2 <= w && b.y2 <= h) inView += 1;
  }
  return { zoom: cy.zoom(), renderedFontPx: Number.isFinite(font) ? font : NaN, inView, total: nodes.length };
}
