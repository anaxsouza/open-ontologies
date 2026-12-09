// The Graph view's band layout (2026-12-09): wrapped bands, empty bands
// collapsed, and the first view. Plain numbers, no research records.
import { describe, expect, it } from 'vitest';
import { bandOffsets, firstView, layerLines } from '../graph-layout';

const perLine = (xs: { line: number }[]) => {
  const n = new Map<number, number>();
  for (const x of xs) n.set(x.line, (n.get(x.line) ?? 0) + 1);
  return [...n.keys()].sort((a, b) => a - b).map((k) => n.get(k));
};

describe('layerLines', () => {
  it('wraps 25 cards into 5 lines of 5, keeping their order', () => {
    const out = layerLines(Array(25).fill(200), 1600, 36);
    expect(perLine(out)).toEqual([5, 5, 5, 5, 5]);
    const order = out.map((p, i) => ({ ...p, i })).sort((a, b) => a.line - b.line || a.x - b.x).map((p) => p.i);
    expect(order).toEqual([...Array(25).keys()]);
  });
  it('balances the lines instead of leaving one card alone', () => {
    expect(perLine(layerLines(Array(11).fill(240), 2947, 36))).toEqual([6, 5]);
    expect(perLine(layerLines(Array(11).fill(240), 1333, 36))).toEqual([4, 4, 3]);
  });
  it('keeps every line within the width', () => {
    const out = layerLines(Array(11).fill(240), 1333, 36);
    for (const p of out) expect(Math.abs(p.x) + 120).toBeLessThanOrEqual(1333 / 2);
  });
});

describe('bandOffsets', () => {
  it('puts a band directly below the last band with cards, skipping empty ranks', () => {
    const y = bandOffsets([0, 1, 2, 6], new Map(), 100);
    expect([y.get(0), y.get(1), y.get(2), y.get(6)]).toEqual([0, 100, 200, 300]);
  });
  it('pushes the next band down by one line for each extra line', () => {
    const y = bandOffsets([0, 1, 2], new Map([[1, 2]]), 100);
    expect(y.get(2)).toBe(300);
  });
});

describe('firstView', () => {
  const canvas = { w: 1000, h: 1000 };
  it('fits everything when that is possible at a readable zoom', () => {
    const content = { x1: 0, y1: 0, x2: 1000 / 0.8, y2: 600 };
    const v = firstView(content, content, canvas, { padding: 0 });
    expect(v.zoom).toBeCloseTo(0.8);
  });
  it('keeps 0.6 and the kept box fully in view, at the bottom, when even 0.6 is not enough', () => {
    const content = { x1: 0, y1: 0, x2: 1500, y2: 3000 };
    const keep = { x1: 0, y1: 2500, x2: 1500, y2: 3000 };
    const v = firstView(content, keep, canvas);
    expect(v.zoom).toBe(0.6);
    const top = keep.y1 * v.zoom + v.pan.y, bottom = keep.y2 * v.zoom + v.pan.y;
    const left = keep.x1 * v.zoom + v.pan.x, right = keep.x2 * v.zoom + v.pan.x;
    expect(top).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(canvas.h);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(canvas.w);
    expect(canvas.h - bottom).toBeLessThan(60);
  });
});

describe('firstView insets', () => {
  it('keeps content clear of overlays at the top and bottom of the canvas', () => {
    const content = { x1: 0, y1: 0, x2: 1000, y2: 3000 }, keep = { x1: 0, y1: 2500, x2: 1000, y2: 3000 };
    const v = firstView(content, keep, { w: 1000, h: 1000 }, { top: 40, bottom: 60 });
    expect(keep.y2 * v.zoom + v.pan.y).toBeLessThanOrEqual(1000 - 60);
    const fit = firstView({ x1: 0, y1: 0, x2: 500, y2: 500 }, keep, { w: 1000, h: 1000 }, { top: 40, bottom: 60, padding: 0 });
    expect(fit.pan.y).toBeGreaterThanOrEqual(40);
  });
});

// Since 2026-12-09: the panel-toggle re-wrap is for research graphs only; any other
// ontology keeps the positions its user dragged cards to.
import cytoscape from 'cytoscape';
import { rewrapOnResize, snapToKindLayers } from '../graph-layout';

describe('rewrapOnResize', () => {
  it('leaves a graph that is not a research graph exactly where it was', () => {
    const cy = cytoscape({ headless: true, styleEnabled: true, layout: { name: 'preset' }, elements: [
      { data: { id: 'http://example.org/o#A' }, position: { x: 10, y: 20 } },
      { data: { id: 'http://example.org/o#B' }, position: { x: 300, y: 40 } },
      { data: { id: 'e', source: 'http://example.org/o#A', target: 'http://example.org/o#B' } },
    ] });
    cy.viewport({ zoom: 1.3, pan: { x: 17, y: 9 } });
    expect(rewrapOnResize(cy, 800, 600)).toBe(false);
    expect(cy.nodes().map((n) => n.position())).toEqual([{ x: 10, y: 20 }, { x: 300, y: 40 }]);
    expect([cy.zoom(), cy.pan()]).toEqual([1.3, { x: 17, y: 9 }]);
  });
});

describe('canvas width', () => {
  it('fails loudly when a research band is laid out on a canvas with no width', () => {
    const cy = cytoscape({ headless: true, styleEnabled: true, elements: [{ data: { id: 'https://research.invalid/p/x/view/front/F-p' } }] });
    expect(() => snapToKindLayers(cy.elements(), 0)).toThrow(/width/);
  });
});

describe('layerLines spreads cards evenly', () => {
  const sizes = (xs: { line: number }[]) => {
    const n = new Map<number, number>();
    for (const x of xs) n.set(x.line, (n.get(x.line) ?? 0) + 1);
    return [...n.keys()].sort((a, b) => a - b).map((k) => n.get(k));
  };
  it('puts 13 cards in 4 lines as 4 + 3 + 3 + 3, not 4 + 4 + 4 + 1', () => {
    expect(sizes(layerLines(Array(13).fill(200), 1000, 36))).toEqual([4, 3, 3, 3]);
  });
  it('puts 13 cards in 5 lines as 3 + 3 + 3 + 2 + 2', () => {
    expect(sizes(layerLines(Array(13).fill(200), 800, 36))).toEqual([3, 3, 3, 2, 2]);
  });
});
