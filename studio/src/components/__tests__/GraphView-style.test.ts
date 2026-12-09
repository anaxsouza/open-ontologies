// 2026-12-09: a tapped summary line (one line per pair of folded cards) must become fully visible.
// Cytoscape lets a later rule win, so the highlight rule has to come after the faint one.
import { describe, expect, it } from 'vitest';
import { STYLE } from '../GraphView';

describe('Graph view style', () => {
  it('shows a tapped summary line at full opacity', () => {
    const at = (sel: string) => STYLE.findIndex((r) => r.selector === sel);
    expect(at('edge.summary.hl')).toBeGreaterThan(at('edge.summary'));
    expect((STYLE[at('edge.summary.hl')].style as Record<string, unknown>).opacity).toBe(1);
  });
});
