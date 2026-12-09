/**
 * What the Graph view looks like on screen, read from cytoscape's rendered values (Studio plan v3,
 * Step 1, 2026-12-09).
 *
 * Why this file exists: the step's pass criteria are about what the owner sees (text size, cards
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
