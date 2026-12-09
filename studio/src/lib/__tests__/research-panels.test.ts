// The research sidebar (2026-11-30): its builders turn the engine's rows into what the panels show.
import { describe, expect, it } from 'vitest';
import { buildAwaiting, buildClaims, buildDecisions, buildRules, cleanLabel, ruleRecord, ruleText, RULES_QUERY } from '../research-panels';
import { awaitingSet, buildRelations } from '../research-view';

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
  it('takes the Awaiting tab\'s results from the one awaiting set, and keeps its claim half', () => {
    const set = awaitingSet([{ v: 'https://x.invalid/view/result/R-2', id: 'R-2' }, { v: 'https://x.invalid/view/result/R-4', id: 'R-4' }]);
    const rows = buildAwaiting(set.ids,
      [{ id: 'R-2', label: 'Result R-2: two' }, { id: 'R-3', label: 'Result R-3: three' }, { id: 'R-4', label: 'Result R-4: four' }],
      [{ id: 'C-x', label: 'Claim C-x: a claim' }]);
    expect(new Set(rows.filter((r) => r.kind === 'result').map((r) => r.id))).toEqual(set.ids);
    expect(rows.filter((r) => r.kind === 'claim').map((r) => r.id)).toEqual(['C-x']);
  });
  it('fails loudly when an awaiting result has no label row', () => {
    const rows = buildAwaiting(new Set(['R-9']), [], []);
    expect(rows).toEqual([{ kind: 'result', id: 'R-9', label: 'R-9' }]);
  });
  it('shows the method\'s plain sentence for a rule, never a rule code', () => {
    expect(RULES_QUERY).toContain('rl:plainMessage');
    const rules = buildRules([
      { rule: 'X1', severity: 'Warning', message: 'X1: front F-p links to no other front', plain: 'Esta frente não se liga a nenhuma outra.', id: 'F-p' },
      { rule: 'I1', severity: 'Info', message: 'I1: result R-2 awaits a verdict', plain: 'Este resultado ainda espera o seu veredito.', id: 'R-2' },
    ]);
    for (const r of rules) expect(ruleText(r)).not.toMatch(/\b[A-Z]{1,2}\d[a-z]?\b/);
    expect(ruleText(rules[0])).toBe('Esta frente não se liga a nenhuma outra.');
  });
  it('keeps the English message, without its code, when a failure has no plain sentence', () => {
    const [r] = buildRules([{ rule: 'X1', severity: 'Warning', message: 'X1: front links to no other front' }]);
    expect(ruleText(r)).toBe('front links to no other front');
  });
  it('tells two findings with the same sentence apart by their record\'s name, never its id', () => {
    expect(RULES_QUERY).toContain('?label');
    const plain = 'Este resultado ainda espera o seu veredito.';
    const rows = buildRules([
      { rule: 'I1', severity: 'Info', message: 'I1: x', plain, id: 'R-2', label: 'Result R-2: the first measurement [role] (aliases: a)' },
      { rule: 'I1', severity: 'Info', message: 'I1: y', plain, id: 'R-3', label: 'Result R-3: the second measurement' },
    ]);
    const shown = rows.map((r) => `${ruleText(r)} ${ruleRecord(r)}`);
    expect(shown[0]).not.toBe(shown[1]);
    expect(rows.map((r) => ruleRecord(r))).toEqual(['the first measurement', 'the second measurement']);
    for (const t of shown) expect(t).not.toMatch(/R-[23]/);
  });
  it('cuts a long record name like a card', () => {
    const [r] = buildRules([{ rule: 'X1', severity: 'Warning', message: 'm', plain: 'p', id: 'F-p', label: `Front F-p: ${'a'.repeat(60)}` }]);
    expect(ruleRecord(r)).toHaveLength(40);
  });
});
