// The research sidebar (2026-11-30): its builders turn the engine's rows into what the panels show.
import { describe, expect, it } from 'vitest';
import { buildClaims, buildDecisions, buildRules, cleanLabel } from '../research-panels';
import { buildRelations } from '../research-view';

const RL = 'https://research.invalid/ontology#';

describe('research panels', () => {
  it('orders failures by severity and drops duplicates', () => {
    const rows = [
      { rule: 'I1', severity: 'Info', message: 'I1: x', id: 'R' },
      { rule: 'X3', severity: 'Violation', message: 'X3: y', id: 'C' },
      { rule: 'X3', severity: 'Violation', message: 'X3: y', id: 'C' },
      { rule: 'X1', severity: 'Warning', message: 'X1: z', id: 'F' },
    ];
    expect(buildRules(rows).map((r) => r.rule)).toEqual(['X3', 'X1', 'I1']);
  });
  it('groups a claim\'s uses and counts', () => {
    const rows = [
      { id: 'C', label: 'Claim C: t', accepted: 'true', n: '2', k: '1', use: `${RL}confirmatorySupport`, res: 'R1' },
      { id: 'C', label: 'Claim C: t', accepted: 'true', n: '2', k: '1', use: `${RL}reanalysisSupport`, res: 'R2', against: 'R3' },
    ];
    const [c] = buildClaims(rows as Record<string, string>[]);
    expect(c.uses).toEqual([{ result: 'R1', use: 'confirmatory' }, { result: 'R2', use: 'reanalysis' }]);
    expect([c.results, c.sources, c.accepted, c.contradictedBy]).toEqual([2, 1, true, ['R3']]);
  });
  it('lists decisions newest first and never dates an undated word', () => {
    const d = buildDecisions([
      { id: 'W1', effect: `${RL}Acceptance`, on: '2026-11-25' },
      { id: 'W2', effect: `${RL}Opening` },
      { id: 'W3', effect: `${RL}Signature`, on: '2026-11-28' },
    ]);
    expect(d.map((x) => [x.id, x.effect, x.on])).toEqual([['W3', 'signature', '2026-11-28'], ['W1', 'acceptance', '2026-11-25'], ['W2', 'opening', undefined]]);
  });
  it('shows a label without its kind, id and aliases', () => {
    expect(cleanLabel('Claim C-x: the text (aliases: P4-a)')).toBe('the text');
  });
  it('does not draw the linksFront summary relation', () => {
    const rels = buildRelations([{ a: 'A', p: `${RL}linksFront`, b: 'B' }, { a: 'A', p: `${RL}cites`, b: 'B' }], []);
    expect(rels.map((r) => r.label)).toEqual(['cites']);
  });
});
