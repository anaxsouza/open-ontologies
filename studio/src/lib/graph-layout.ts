/**
 * Layout of the Graph view's schema mode, kept out of the component so it can run headless in tests.
 *
 * Moved out of GraphView.tsx on 2026-11-30, when research graphs gained cross links and the layout
 * learned to keep each record kind on its own layer (research-view.ts KIND_RANK): the owner's
 * screenshot of the interconnected research graph showed dagre, fed every edge, pulling claims mid-canvas.
 *
 * 2026-12-09: a band wider than the canvas used to run off its sides (a dozen
 * folded fronts in one row), and every kind kept its rank's height even when nothing of that kind
 * was visible, so the conclusions fell below the first screen. Now a band wraps into balanced lines
 * sized from the canvas (layerLines), bands with nothing visible take no space (bandOffsets), a card
 * attached to another (a claim under its folded front, graph-model.ts) is stacked beneath it, and
 * the first view follows explicit zoom rules (firstView). `layerLines`, `bandOffsets` and
 * `firstView` know nothing about research records; they are meant for an upstream PR.
 * Rejected: letting cytoscape's fit pick the zoom (it shrinks the text to unreadable on a wide
 * band) and a scrolling band (cards out of sight are cards the user does not see).
 */
import type { Collection, Core, NodeSingular } from 'cytoscape';
import type cytoscape from 'cytoscape';
import { KIND_RANK, kindOf } from './research-view';

export const DAGRE = { name: 'dagre', rankDir: 'TB', nodeSep: 36, rankSep: 90, edgeSep: 14, animate: false, fit: false };

/** The zoom below which card text is too small to read, and the one a wrapped band is sized for. */
export const READABLE_ZOOM = 0.75;
export const MIN_FIRST_ZOOM = 0.6;
/** Vertical gap between the lines of a band, and between bands. */
const BAND_GAP = 60;
/** Gap between a card and the card attached under it. */
const STACK_GAP = 10;

export interface Box { x1: number; y1: number; x2: number; y2: number }
export interface Size { w: number; h: number }
export interface Pos { x: number; y: number }

/**
 * Lay out each connected component with dagre, then shelf-pack the
 * components towards the viewport's aspect ratio. Plain dagre puts
 * unconnected classes side by side in one very wide row.
 * `canvasWidth` (2026-12-09) is the drawing area's width in pixels: research bands wrap to it at
 * `zoom` (the readable zoom for a first layout; the current zoom, if larger, when a panel toggles,
 * since a re-wrap sized for 0.75 overflowed a canvas viewed at a larger zoom in the measured app).
 */
export function packedDagre(cy: Core, aspect: number, canvasWidth: number, zoom = READABLE_ZOOM) {
  const gap = 48;
  // Cross links between research records (2026-11-30, research-view.ts KIND_RANK) neither join
  // components nor order the layers: only the tree is laid out, then each record snaps to its kind's
  // layer, so a claim fed by five fronts stays on the claim layer instead of floating mid-canvas.
  // An attached card (2026-12-09) has no tree edge; it joins the component of the card it hangs under.
  const attached = cy.nodes().filter((n: NodeSingular) => !!n.data('attachedTo'));
  const tree = cy.elements().not('.cross').not(attached);
  const comps = tree.components().map((c: Collection) => {
    c.layout(DAGRE as cytoscape.LayoutOptions).run();
    const withAttached = c.union(attached.filter((n: NodeSingular) => c.getElementById(n.data('attachedTo')).nonempty()));
    snapToKindLayers(withAttached, canvasWidth, zoom);
    return { c: withAttached, bb: withAttached.boundingBox({}) };
  });
  comps.sort((a, b) => b.bb.h - a.bb.h || b.bb.w - a.bb.w);
  const area = comps.reduce((sum, x) => sum + (x.bb.w + gap) * (x.bb.h + gap), 0);
  const rowW = Math.max(Math.sqrt(area * aspect), ...comps.map((x) => x.bb.w));
  let x = 0, y = 0, rowH = 0;
  for (const { c, bb } of comps) {
    if (x > 0 && x + bb.w > rowW) { x = 0; y += rowH + gap; rowH = 0; }
    const dx = x - bb.x1, dy = y - bb.y1;
    c.nodes().positions((n: NodeSingular) => ({ x: n.position('x') + dx, y: n.position('y') + dy }));
    x += bb.w + gap;
    rowH = Math.max(rowH, bb.h);
  }
}

/**
 * Split a row of cards into balanced lines no wider than `maxWidth`. The number of lines is the
 * fewest for which every line fits; the cards are then spread evenly, in order, line sizes differing
 * by at most one and the longer lines first: 11 cards that fit 10 to a line make 6 + 5, never
 * 10 + 1, and 13 cards in 4 lines make 4 + 3 + 3 + 3. Changed 2026-12-09: `ceil(n / lines)` per line
 * made 4 + 4 + 4 + 1, a lone card on the last line. `x` is each card's centre, with every line
 * centred on 0. A card wider than `maxWidth` gets a line of its own (it cannot be made to fit).
 */
export function layerLines(widths: number[], maxWidth: number, gap: number): { line: number; x: number }[] {
  const n = widths.length;
  if (n === 0) return [];
  const chunks = (lines: number) => {
    const out: number[][] = [];
    const base = Math.floor(n / lines), extra = n % lines;
    let i = 0;
    for (let k = 0; k < lines; k += 1) {
      const size = base + (k < extra ? 1 : 0);
      out.push(widths.slice(i, i + size));
      i += size;
    }
    return out;
  };
  const fits = (cs: number[][]) => cs.every((c) => c.length < 2 || c.reduce((s, w) => s + w, 0) + gap * (c.length - 1) <= maxWidth);
  let lines = 1;
  while (lines < n && !fits(chunks(lines))) lines += 1;
  const out: { line: number; x: number }[] = [];
  chunks(lines).forEach((chunk, line) => {
    const total = chunk.reduce((s, w) => s + w, 0) + gap * (chunk.length - 1);
    let left = -total / 2;
    for (const w of chunk) {
      out.push({ line, x: left + w / 2 });
      left += w + gap;
    }
  });
  return out;
}

/**
 * The top of each band, top to bottom. Only ranks that hold a visible card get a band, so an empty
 * kind takes no space; each line of a band takes `step` (or `pitch.get(rank)`, a band's own line
 * height plus gap), so a band wrapped into two lines pushes the next band down by one line.
 */
export function bandOffsets(ranksWithNodes: number[], lineCounts: Map<number, number>, step: number,
                            pitch?: Map<number, number>): Map<number, number> {
  const out = new Map<number, number>();
  let y = 0;
  for (const r of [...new Set(ranksWithNodes)].sort((a, b) => a - b)) {
    out.set(r, y);
    y += (lineCounts.get(r) ?? 1) * (pitch?.get(r) ?? step);
  }
  return out;
}

/**
 * The first view of a laid-out graph: fit everything when that is possible at a zoom of at least
 * `min` (0.6, about 10 px text at a 16 px card font), capped at `max`; otherwise stay at `min` and put
 * `keepBox` (what must be seen: the band holding the conclusions) fully in view at the bottom of the
 * canvas, centred across, letting what lies above it run off the top. Pan is cytoscape's: a model
 * point p renders at p * zoom + pan. Fitting at 0.75 or more is the first rule; between 0.6 and 0.75
 * the largest zoom that fits is the second; both fall out of taking the fit zoom whenever it is >= min.
 */
export function firstView(contentBox: Box, keepBox: Box, canvas: Size,
                          opts: { min?: number; max?: number; padding?: number; top?: number; bottom?: number } = {}): { zoom: number; pan: Pos } {
  // `top` and `bottom` (2026-12-09): canvas pixels covered by overlays (the toolbar above, the legend
  // below); the first measured screenshot showed the last line of conclusions under the legend.
  const min = opts.min ?? MIN_FIRST_ZOOM, max = opts.max ?? 1, pad = opts.padding ?? 24;
  const top = opts.top ?? 0, bottom = opts.bottom ?? 0;
  const availH = canvas.h - top - bottom;
  const w = Math.max(1, contentBox.x2 - contentBox.x1), h = Math.max(1, contentBox.y2 - contentBox.y1);
  const fit = Math.min((canvas.w - 2 * pad) / w, (availH - 2 * pad) / h);
  if (fit >= min) {
    const zoom = Math.min(fit, max);
    return { zoom, pan: { x: (canvas.w - zoom * (contentBox.x1 + contentBox.x2)) / 2, y: top + (availH - zoom * (contentBox.y1 + contentBox.y2)) / 2 } };
  }
  const zoom = min;
  return { zoom, pan: { x: (canvas.w - zoom * (keepBox.x1 + keepBox.x2)) / 2, y: canvas.h - bottom - pad - zoom * keepBox.y2 } };
}

/**
 * Put every research record of a component on its kind's band (2026-11-30), keeping dagre's
 * left-to-right order inside a band. Since 2026-12-09 a band wraps into balanced lines no wider
 * than the canvas at the readable zoom (`canvasWidth / READABLE_ZOOM`), bands are centred on one
 * axis, empty bands take no space, and a card with `attachedTo` is stacked under that card, the
 * pair taking one column of its line. Classes of any other ontology are left where dagre put them.
 */
export function snapToKindLayers(c: Collection, canvasWidth: number, zoom = READABLE_ZOOM) {
  const nodes = c.nodes().filter((n: NodeSingular) => KIND_RANK[kindOf(n.id()) ?? ''] !== undefined);
  if (nodes.empty()) return;
  // No fallback width (2026-12-09): bands wrapped to a guessed width would be cut or lone-carded.
  if (!(canvasWidth > 0)) throw new Error(`cannot wrap research bands: the canvas has no width (${canvasWidth})`);
  const top = c.boundingBox({}).y1;
  const ids = new Set(nodes.map((n: NodeSingular) => n.id()));
  const under = new Map<string, NodeSingular[]>();
  const bands = new Map<number, NodeSingular[]>();
  nodes.forEach((n: NodeSingular) => {
    const host = n.data('attachedTo') as string | undefined;
    if (host && ids.has(host)) {
      if (!under.has(host)) under.set(host, []);
      under.get(host)!.push(n);
      return;
    }
    const r = KIND_RANK[kindOf(n.id())!];
    if (!bands.has(r)) bands.set(r, []);
    bands.get(r)!.push(n);
  });
  for (const list of under.values()) list.sort((a, b) => a.id().localeCompare(b.id()));
  const colW = (n: NodeSingular) => Math.max(n.outerWidth(), ...(under.get(n.id()) ?? []).map((a) => a.outerWidth()));
  const colH = (n: NodeSingular) => n.outerHeight() + (under.get(n.id()) ?? []).reduce((s, a) => s + STACK_GAP + a.outerHeight(), 0);
  const maxWidth = canvasWidth / Math.max(zoom, READABLE_ZOOM);
  const placed = new Map<number, { row: NodeSingular[]; lines: { line: number; x: number }[] }>();
  const lineCounts = new Map<number, number>(), pitch = new Map<number, number>();
  for (const [r, row] of bands) {
    row.sort((a, b) => a.position('x') - b.position('x'));
    const lines = layerLines(row.map(colW), maxWidth, DAGRE.nodeSep);
    placed.set(r, { row, lines });
    lineCounts.set(r, Math.max(...lines.map((l) => l.line)) + 1);
    pitch.set(r, Math.max(...row.map(colH)) + BAND_GAP);
  }
  const ys = bandOffsets([...bands.keys()], lineCounts, 0, pitch);
  for (const [r, { row, lines }] of placed) {
    const p = pitch.get(r)!;
    row.forEach((n, i) => {
      const lineTop = top + ys.get(r)! + lines[i].line * p;
      const x = lines[i].x;
      n.position({ x, y: lineTop + n.outerHeight() / 2 });
      let y = lineTop + n.outerHeight() + STACK_GAP;
      for (const a of under.get(n.id()) ?? []) {
        a.position({ x, y: y + a.outerHeight() / 2 });
        y += a.outerHeight() + STACK_GAP;
      }
    });
  }
}

/** The box of the band holding `rank`'s cards and what is attached under them (for firstView). */
export function bandBox(cy: Core, rank: number): Box | undefined {
  const band = cy.nodes().filter((n: NodeSingular) => !n.data('attachedTo') && KIND_RANK[kindOf(n.id()) ?? ''] === rank);
  if (band.empty()) return undefined;
  const ids = new Set(band.map((n: NodeSingular) => n.id()));
  const all = band.union(cy.nodes().filter((n: NodeSingular) => ids.has(n.data('attachedTo'))));
  const bb = all.boundingBox({});
  return { x1: bb.x1, y1: bb.y1, x2: bb.x2, y2: bb.y2 };
}

/**
 * Re-wrap a research graph's bands after the canvas changed width (a side panel toggled), and say
 * whether it did. Since 2026-12-09: limited to research graphs; any other graph is left
 * exactly as it is, positions, zoom and pan, so cards its user dragged stay put.
 * On a research graph the zoom is kept and the pan corrected twice: the bands are centred on the
 * new width (panels open on the right, so an unchanged pan left the right half cut), and when
 * re-wrapping pushes the fronts band and its conclusions under the legend (`legendInset` px at the
 * bottom) the view moves up just enough to bring them back. A planned fold store owns the pan; this
 * correction is to be rebuilt on it.
 */
export function rewrapOnResize(cy: Core, width: number, height: number, legendInset = 68): boolean {
  if (!cy.nodes().toArray().some((n) => kindOf(n.id()) !== undefined)) return false;
  const zoom = cy.zoom(), pan = { ...cy.pan() };
  packedDagre(cy, height > 0 ? width / height : 16 / 9, width, zoom);
  const bb = cy.elements().boundingBox({});
  pan.x = cy.width() / 2 - zoom * (bb.x1 + bb.x2) / 2;
  const keep = bandBox(cy, KIND_RANK.front);
  const floor = cy.height() - legendInset;
  if (keep && keep.y2 * zoom + pan.y > floor) pan.y -= keep.y2 * zoom + pan.y - floor;
  cy.viewport({ zoom, pan });
  return true;
}
