// screenStats (2026-12-09) reads the renderer's own values; a stub cy here.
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

// 2026-12-09: the readout is computed only while it is shown, at most once per animation frame.
import { readoutScheduler } from '../screen-stats';

describe('readoutScheduler', () => {
  const setup = () => {
    const frames: (() => void)[] = [];
    const seen: unknown[] = [];
    const cy = stubCy([{ box: { x1: 0, y1: 0, x2: 10, y2: 10 }, font: '12px' }]);
    const s = readoutScheduler(cy, (x) => seen.push(x), (cb) => { frames.push(cb); return frames.length; });
    return { frames, seen, s };
  };
  it('computes nothing while the readout is hidden', () => {
    const { frames, seen, s } = setup();
    s.request(); s.request();
    expect(frames).toHaveLength(0);
    expect(seen).toHaveLength(0);
  });
  it('computes once per frame however many viewport events arrive', () => {
    const { frames, seen, s } = setup();
    s.setEnabled(true);
    s.request(); s.request(); s.request();
    expect(frames).toHaveLength(1);
    frames.shift()!();
    expect(seen).toHaveLength(1);
    s.request();
    expect(frames).toHaveLength(1);
  });
  it('drops a pending frame once the readout is hidden again', () => {
    const { frames, seen, s } = setup();
    s.setEnabled(true);
    s.request();
    s.setEnabled(false);
    frames.forEach((f) => f());
    expect(seen).toHaveLength(0);
  });
});
