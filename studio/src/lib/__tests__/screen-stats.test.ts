// screenStats (Studio plan v3, Step 1, 2026-12-09) reads the renderer's own values; a stub cy here.
import { describe, expect, it } from 'vitest';
import type { Core } from 'cytoscape';
import { screenStats } from '../screen-stats';

function stubCy(nodes: { box: { x1: number; y1: number; x2: number; y2: number }; font: string }[]): Core {
  const ns = nodes.map((n) => ({
    renderedBoundingBox: () => ({ ...n.box, w: n.box.x2 - n.box.x1, h: n.box.y2 - n.box.y1 }),
    renderedStyle: (p: string) => (p === 'font-size' ? n.font : undefined),
  }));
  return {
    zoom: () => 0.75,
    width: () => 1000,
    height: () => 800,
    nodes: () => ({ filter: () => ({ toArray: () => ns, length: ns.length }) }),
  } as unknown as Core;
}

describe('screenStats', () => {
  it('counts only cards fully inside the canvas and reports the smallest rendered font', () => {
    const s = screenStats(stubCy([
      { box: { x1: 10, y1: 10, x2: 200, y2: 80 }, font: '12px' },
      { box: { x1: 900, y1: 10, x2: 1100, y2: 80 }, font: '12px' },
      { box: { x1: 10, y1: 700, x2: 200, y2: 790 }, font: '9.5px' },
    ]));
    expect(s).toEqual({ zoom: 0.75, renderedFontPx: 9.5, inView: 2, total: 3 });
  });
});
