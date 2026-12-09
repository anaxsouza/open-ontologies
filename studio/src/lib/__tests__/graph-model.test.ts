import { describe, expect, it } from 'vitest';
import { parseRows } from '../sparql-rows';
import {
  buildSchema, expandInstGraph, explodeGroup, instElements, schemaElements, seedInstGraph, summaryLinks, type NodeInfo,
} from '../graph-model';
import { buildStates, KIND_COLOR } from '../research-view';

const EX = 'http://example.org/o#';
const iri = (l: string) => `<${EX}${l}>`;
// The engine's /api/query shape: results is an array of rows of N-Triples terms; an unbound
// OPTIONAL variable is absent from its row ('' below).
const rows = (vars: string[], data: string[][]) =>
  parseRows(JSON.stringify({
    variables: vars,
    results: data.map((r) => Object.fromEntries(vars.map((v, i) => [v, r[i]]).filter(([, x]) => x !== ''))),
  }));

const OWL = 'http://www.w3.org/2002/07/owl#';

function schema() {
  const classes = rows(['c', 'label'], [
    [iri('Asset'), '"Asset"@en'], [iri('Sensor'), '"Sensor"@en'], [iri('Sensor'), '"传感器"@zh'],
    [iri('TempSensor'), '"Temperature sensor"@en'], [iri('Site'), '"Site"@en'], [iri('Reading'), '"Reading"@en'],
    [`<${OWL}Thing>`, '"Thing"'],
  ]);
  // A reasoned store: rdfs:subClassOf is transitively closed.
  const sub = rows(['s', 'o'], [
    [iri('TempSensor'), iri('Sensor')], [iri('TempSensor'), iri('Asset')], [iri('Sensor'), iri('Asset')], [iri('Site'), iri('Asset')],
  ]);
  const props = rows(['p', 't', 'label', 'code'], [
    [iri('atSite'), `<${OWL}ObjectProperty>`, '"at site"@en', ''],
    [iri('ofSensor'), `<${OWL}ObjectProperty>`, '"of sensor"@en', '"SENSOR_ID"'],
    [iri('temperature'), `<${OWL}DatatypeProperty>`, '"temperature"@en', '"TEMP_C"'],
  ]);
  // ...and every superclass of each domain and range.
  const dr = rows(['p', 'k', 'c'], [
    [iri('atSite'), '"d"', iri('Sensor')], [iri('atSite'), '"d"', iri('Asset')], [iri('atSite'), '"r"', iri('Site')],
    [iri('ofSensor'), '"d"', iri('Reading')], [iri('ofSensor'), '"r"', iri('Sensor')], [iri('ofSensor'), '"r"', iri('Asset')],
    [iri('temperature'), '"d"', iri('Reading')],
  ]);
  return buildSchema(classes, sub, props, dr);
}

describe('buildSchema', () => {
  it('reduces a closed subclass relation to direct parents and finds roots', () => {
    const s = schema();
    expect(s.classes.get(EX + 'TempSensor')!.parents).toEqual([EX + 'Sensor']);
    expect(s.classes.get(EX + 'TempSensor')!.root).toBe(EX + 'Asset');
    expect(s.classes.has(OWL + 'Thing')).toBe(false);
  });

  it('keeps only the most specific domains and ranges', () => {
    const s = schema();
    expect(s.props.get(EX + 'atSite')!.domains).toEqual([EX + 'Sensor']);
    expect(s.props.get(EX + 'ofSensor')!.ranges).toEqual([EX + 'Sensor']);
  });

  it('reads labels with their language and field codes from skos:notation', () => {
    const s = schema();
    expect(s.langs).toEqual(['en', 'zh']);
    expect(s.props.get(EX + 'temperature')!.codes).toEqual(['TEMP_C']);
  });
});

describe('schemaElements', () => {
  it('draws subclass edges parent to child and object properties domain to range', () => {
    const els = schemaElements(schema(), { lang: 'zh', expanded: new Set(), showFields: false, focus: null });
    const sub = els.find((e) => e.data.id === `sub|${EX}TempSensor|${EX}Sensor`)!;
    expect([sub.data.source, sub.data.target]).toEqual([EX + 'Sensor', EX + 'TempSensor']);
    const prop = els.find((e) => e.data.kind === 'prop' && e.data.uri === EX + 'ofSensor')!;
    expect([prop.data.source, prop.data.target]).toEqual([EX + 'Reading', EX + 'Sensor']);
    expect(els.find((e) => e.data.id === EX + 'Sensor')!.data.name).toBe('传感器');
  });

  it('lists data properties with their codes on an opened card', () => {
    const els = schemaElements(schema(), { lang: 'en', expanded: new Set([EX + 'Reading']), showFields: false, focus: null });
    expect(String(els.find((e) => e.data.id === EX + 'Reading')!.data.label)).toContain('temperature   TEMP_C');
  });

  it('focus keeps the class, its parents, children and linked classes', () => {
    const els = schemaElements(schema(), { lang: 'en', expanded: new Set(), showFields: false, focus: EX + 'Sensor' });
    const ids = els.filter((e) => e.group === 'nodes').map((e) => e.data.id).sort();
    expect(ids).toEqual([EX + 'TempSensor', EX + 'Reading', EX + 'Site', EX + 'Asset', EX + 'Sensor'].sort());
  });
});

describe('instance neighbourhood', () => {
  it('groups many neighbours of one predicate and type, and explodes the group on demand', () => {
    const s = schema();
    const sensor = EX + 'T1';
    const info = new Map<string, NodeInfo>([[sensor, { labels: [{ value: 'T1' }], types: [EX + 'TempSensor', EX + 'Sensor', EX + 'Asset'] }]]);
    const recs = Array.from({ length: 5 }, (_, i) => EX + `R${i}`);
    for (const r of recs) info.set(r, { labels: [], types: [EX + 'Reading'] });
    info.set(EX + 'L1', { labels: [{ value: 'L1' }], types: [EX + 'Site', EX + 'Asset'] });
    const nbrs = [
      ...recs.map((r) => ({ other: r, pred: EX + 'ofSensor', dir: 'in' as const })),
      { other: EX + 'L1', pred: EX + 'atSite', dir: 'out' as const },
      { other: EX + 'Sensor', pred: 'http://www.w3.org/2000/01/rdf-schema#seeAlso', dir: 'out' as const }, // a class: skipped
    ];
    const g = expandInstGraph(seedInstGraph(sensor, info.get(sensor), s), sensor, nbrs, info, s);
    expect(g.nodes.get(sensor)!.type).toBe(EX + 'TempSensor');
    expect(g.nodes.has(EX + 'L1')).toBe(true);
    expect(g.nodes.has(EX + 'Sensor')).toBe(false);
    expect([...g.groups.values()].map((x) => x.members.length)).toEqual([5]);
    const els = instElements(g, s, 'en');
    expect(els.some((e) => e.data.kind === 'group' && e.data.label === 'Reading ×5')).toBe(true);

    const g2 = explodeGroup(g, [...g.groups.keys()][0], info);
    expect(g2.groups.size).toBe(0);
    expect(recs.every((r) => g2.nodes.has(r))).toBe(true);
  });
});

// Local change, 2026-11-29: a research graph keeps only its view classes, as the 3D view does.
describe('buildSchema on a research graph', () => {
  const V = 'https://research.invalid/p/example/view';
  const classes = rows(['c', 'label'], [
    [`<${V}>`, '"Project example"'], [`<${V}/front/F1>`, '"F1"'], [`<${V}/claim/C1>`, '"C1"'],
    ['<https://research.invalid/ontology#Front>', '"Front"'],
  ]);
  const sub = rows(['s', 'o'], [[`<${V}/front/F1>`, `<${V}>`], [`<${V}/claim/C1>`, `<${V}/front/F1>`]]);
  const props = rows(['p', 't', 'label', 'code'], [
    ['<https://research.invalid/ontology#inFront>', `<${OWL}ObjectProperty>`, '"in front"', ''],
  ]);
  const dr = rows(['p', 'k', 'c'], [['<https://research.invalid/ontology#inFront>', '"r"', '<https://research.invalid/ontology#Front>']]);

  it('leaves the vocabulary out', () => {
    const s = buildSchema(classes, sub, props, dr);
    expect([...s.classes.keys()].sort()).toEqual([V, `${V}/claim/C1`, `${V}/front/F1`]);
    expect(s.classes.get(`${V}/claim/C1`)!.parents).toEqual([`${V}/front/F1`]);
  });

  it('colours and groups each record by its kind, as the 3D view does', () => {
    const s = buildSchema(classes, sub, props, dr);
    const nodes = schemaElements(s, { lang: 'en', expanded: new Set(), showFields: false, focus: null })
      .filter((e) => e.group === 'nodes');
    const front = nodes.find((e) => e.data.id === `${V}/front/F1`)!;
    expect(front.data.color).toBe(KIND_COLOR.front);
    expect(front.data.group).toBe('front');
  });
});

// Cross links (2026-11-30): research graphs stopped being trees; only one parent per record carries
// the laid-out tree, the rest are cross links, and folding follows the tree only.
import { isCrossLink, primaryParent } from '../research-view';

describe('research cross links', () => {
  const V = 'https://research.invalid/example/view';
  const q = `${V}/question/Q`, f1 = `${V}/front/F1`, f2 = `${V}/front/F2`;
  const e2 = `${V}/experiment/E2`, r1 = `${V}/result/R1`, c = `${V}/claim/C`, r2 = `${V}/result/R2`;
  const parents: Record<string, string[]> = { [f1]: [q], [f2]: [q], [e2]: [f2, r1], [r1]: [], [r2]: [e2], [c]: [r1, r2] };
  const of = (x: string) => parents[x] ?? [];

  it('picks the nearest layer above as the tree parent', () => {
    expect(primaryParent(e2, [f2, r1])).toBe(f2);
    expect(primaryParent(c, [r2, r1])).toBe(r1);
  });
  it('marks builds_on and a second supporting result as cross links, not tree edges', () => {
    expect(isCrossLink(e2, r1, of)).toBe(true);
    expect(isCrossLink(e2, f2, of)).toBe(false);
    expect(isCrossLink(c, r2, of)).toBe(true);
    expect(isCrossLink(c, r1, of)).toBe(false);
    expect(isCrossLink(c, q, of)).toBe(true);
  });
  it('leaves classes of other ontologies alone', () => {
    expect(primaryParent('http://x/A', ['http://x/B'])).toBeUndefined();
    expect(isCrossLink('http://x/A', 'http://x/B', () => [])).toBe(false);
  });
});

// Studio plan v3, Step 1 (2026-12-09): a folded front keeps its conclusions in view and says how
// many of its results wait for the owner; links between folded fronts become one line per pair.
// Invented records (the fork is public).
describe('folded fronts keep their conclusions', () => {
  const V = 'https://research.invalid/p/x/view'
  const FP = `${V}/front/F-p`, EP = `${V}/experiment/E-p`, RP = `${V}/result/R-p`, CX = `${V}/claim/C-x`
  const research = (vars: string[], data: string[][]) => parseRows(JSON.stringify({
    variables: vars,
    results: data.map((r) => Object.fromEntries(vars.map((v, i) => [v, r[i]]).filter(([, x]) => x !== ''))),
  }))
  const s = buildSchema(
    research(['c', 'label'], [[`<${FP}>`, '"▶ Front F-p: a front"'], [`<${EP}>`, '"● Experiment E-p: an experiment"'],
      [`<${RP}>`, '"■ Result R-p: a result"'], [`<${CX}>`, '"★ Claim C-x: a conclusion"']]),
    research(['s', 'o'], [[`<${EP}>`, `<${FP}>`], [`<${RP}>`, `<${EP}>`], [`<${CX}>`, `<${RP}>`]]),
    research(['p', 't', 'label', 'code'], []),
    research(['p', 'k', 'c'], []),
  )
  const opts = (collapsed: Set<string>) => ({
    lang: 'en', expanded: new Set<string>(), showFields: false, focus: null,
    states: { [RP]: 'awaiting' as const, [CX]: 'pendingWord' as const }, collapsed,
  })
  const node = (els: ReturnType<typeof schemaElements>, id: string) => els.find((e) => e.group === 'nodes' && e.data.id === id)

  it('keeps the claim visible under its folded front, with no edge of its own', () => {
    const els = schemaElements(s, opts(new Set([FP])))
    expect(els.filter((e) => e.group === 'nodes').map((e) => e.data.id).sort()).toEqual([CX, FP])
    expect(node(els, CX)!.data.attachedTo).toBe(FP)
    expect(els.filter((e) => e.group === 'edges')).toHaveLength(0)
  })

  it('unsets attachedTo when the front is open', () => {
    const els = schemaElements(s, opts(new Set()))
    expect(node(els, CX)!.data.attachedTo).toBeUndefined()
  })

  it('marks the folded front awaiting and writes the count of its hidden awaiting results', () => {
    const f = node(schemaElements(s, opts(new Set([FP]))), FP)!
    expect(String(f.classes)).toContain('state-awaiting')
    expect(String(f.data.label)).toMatch(/\b1\b/)
    expect(f.data.awaiting).toBe(1)
  })
})

describe('summaryLinks', () => {
  it('draws one line per pair of folded fronts, with the number of links it stands for', () => {
    const of: Record<string, string> = { a1: 'F-p', a2: 'F-p', a3: 'F-p', b1: 'F-q', b2: 'F-q' }
    const rel = (from: string, to: string) => ({ from, to, label: 'cites', upward: false })
    const links = summaryLinks([rel('a1', 'b1'), rel('b2', 'a2'), rel('a3', 'b1'), rel('a1', 'a2')], (v) => of[v] ?? v)
    expect(links).toEqual([{ from: 'F-p', to: 'F-q', count: 3 }])
  })
})

// Fix round 1 (2026-12-09): decision 3 (c) end to end, from the owner's words to the card's class.
describe('a verdict or claim without his word', () => {
  const V = 'https://research.invalid/p/x/view'
  const RQ = `${V}/result/R-q`, VD = `${V}/verdict/V-q`, CY = `${V}/claim/C-y`
  const research = (vars: string[], data: string[][]) => parseRows(JSON.stringify({
    variables: vars,
    results: data.map((r) => Object.fromEntries(vars.map((v, i) => [v, r[i]]).filter(([, x]) => x !== ''))),
  }))
  const s = buildSchema(
    research(['c', 'label'], [[`<${RQ}>`, '"■ Result R-q: a result"'], [`<${VD}>`, '"◆ Verdict V-q: a verdict"'], [`<${CY}>`, '"★ Claim C-y: a claim"']]),
    research(['s', 'o'], [[`<${VD}>`, `<${RQ}>`], [`<${CY}>`, `<${RQ}>`]]),
    research(['p', 't', 'label', 'code'], []),
    research(['p', 'k', 'c'], []),
  )
  const states = buildStates([RQ, VD, CY], [], new Set([RQ]))
  const els = schemaElements(s, { lang: 'en', expanded: new Set(), showFields: false, focus: null, states })
  const cls = (id: string) => String(els.find((e) => e.data.id === id)!.classes)

  it('gets the pendingWord state and class, never the awaiting diamond', () => {
    expect([states[VD], states[CY]]).toEqual(['pendingWord', 'pendingWord'])
    for (const id of [VD, CY]) {
      expect(cls(id)).toContain('state-pendingWord')
      expect(cls(id)).not.toContain('state-awaiting')
    }
    expect(cls(RQ)).toContain('state-awaiting')
    expect(cls(RQ)).not.toContain('state-pendingWord')
  })
})
