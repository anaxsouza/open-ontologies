/**
 * Layout of the Graph view's schema mode, kept out of the component so it can run headless in tests.
 *
 * Moved out of GraphView.tsx on 2026-11-30, when research graphs gained cross links and the layout
 * learned to keep each record kind on its own layer (research-view.ts KIND_RANK): the owner's
 * screenshot of the interconnected research graph showed dagre, fed every edge, pulling claims mid-canvas.
 */
import type { Collection, Core, NodeSingular } from 'cytoscape';
import type cytoscape from 'cytoscape';
import { KIND_RANK, kindOf } from './research-view';

export const DAGRE = { name: 'dagre', rankDir: 'TB', nodeSep: 36, rankSep: 90, edgeSep: 14, animate: false, fit: false };

/**
 * Lay out each connected component with dagre, then shelf-pack the
 * components towards the viewport's aspect ratio. Plain dagre puts
 * unconnected classes side by side in one very wide row.
 */
export function packedDagre(cy: Core, aspect: number) {
  const gap = 48;
  // Cross links between research records (2026-11-30, research-view.ts KIND_RANK) neither join
  // components nor order the layers: only the tree is laid out, then each record snaps to its kind's
  // layer, so a claim fed by five fronts stays on the claim layer instead of floating mid-canvas.
  const tree = cy.elements().not('.cross');
  const comps = tree.components().map((c: Collection) => {
    c.layout(DAGRE as cytoscape.LayoutOptions).run();
    snapToKindLayers(c);
    return { c, bb: c.boundingBox({}) };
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
 * Put every research record of a component on its kind's layer (2026-11-30), keeping dagre's
 * left-to-right order inside a layer and pushing apart cards that the snap made overlap. Classes of
 * any other ontology are left where dagre put them.
 */
export function snapToKindLayers(c: Collection) {
  const nodes = c.nodes().filter((n: NodeSingular) => KIND_RANK[kindOf(n.id()) ?? ''] !== undefined);
  if (nodes.empty()) return;
  const top = c.boundingBox({}).y1;
  const step = Math.max(...nodes.map((n: NodeSingular) => n.outerHeight())) + DAGRE.rankSep;
  const layers = new Map<number, NodeSingular[]>();
  nodes.forEach((n: NodeSingular) => {
    const r = KIND_RANK[kindOf(n.id())!];
    if (!layers.has(r)) layers.set(r, []);
    layers.get(r)!.push(n);
  });
  for (const [r, row] of layers) {
    row.sort((a, b) => a.position('x') - b.position('x'));
    let right = -Infinity;
    for (const n of row) {
      const half = n.outerWidth() / 2;
      const x = Math.max(n.position('x'), right + DAGRE.nodeSep + half);
      n.position({ x, y: top + (r + 1) * step });
      right = x + half;
    }
  }
}

