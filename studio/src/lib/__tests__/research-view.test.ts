import { describe, expect, it } from 'vitest'
import { buildRelations, buildStates, cardText, kindOf, relationLabel } from '../research-view'
import { toGraphData } from '../graph3d-model'
import { buildSchema, schemaElements } from '../graph-model'
import { parseRows } from '../sparql-rows'

// Research graphs as research_graph.py writes them (local to the fork, 2026-11-29).
const V = 'https://research.invalid/p/thesis/view'
const RL = 'https://research.invalid/ontology#'
const E1 = `${V}/experiment/E1`, R1 = `${V}/result/R1`, R2 = `${V}/result/R2`, C1 = `${V}/claim/C1`

describe('kindOf', () => {
  it('reads the kind from a view IRI and knows the root', () => {
    expect(kindOf(R1)).toBe('result')
    expect(kindOf(V)).toBe('root')
    expect(kindOf(`${RL}Result`)).toBeUndefined()
  })
})

describe('buildRelations', () => {
  const rows = [
    { a: R1, p: `${RL}resultOf`, b: E1 }, { a: E1, p: `${RL}hasResult`, b: R1 },
    { a: C1, p: `${RL}supportedBy`, b: R1 }, { a: R1, p: `${RL}supports`, b: C1 },
    { a: C1, p: `${RL}supportedBy`, b: R2 }, { a: R2, p: `${RL}supports`, b: C1 },
  ]
  const parents: [string, string][] = [[R1, E1], [C1, R1]]

  it('keeps one relation per pair, the one reading child to parent', () => {
    const rels = buildRelations(rows, parents)
    expect(rels).toHaveLength(3)
    expect(rels.find((r) => r.from === R1 && r.to === E1)).toMatchObject({ label: 'result of', upward: true })
    expect(rels.find((r) => r.from === C1 && r.to === R1)).toMatchObject({ label: 'supported by', upward: true })
  })

  it('keeps a relation outside the hierarchy, by the first predicate', () => {
    const r = buildRelations(rows, parents).find((x) => [x.from, x.to].includes(R2))!
    expect(r).toMatchObject({ from: C1, to: R2, label: 'supported by', upward: false })
  })

  it('names a predicate in words', () => {
    expect(relationLabel(`${RL}inFront`)).toBe('in front')
  })
})

describe('3D view with relations', () => {
  it('puts the named relation in place of the unnamed hierarchy edge', () => {
    const { links } = toGraphData({
      classes: [{ iri: E1 }, { iri: R1 }],
      properties: [],
      edges: [{ source: R1, target: E1 }],
      relations: [{ from: R1, to: E1, label: 'result of', upward: true }],
    }, { kind: 'live', file: 'thesis.ttl' })
    expect(links).toEqual([{ source: R1, target: E1, warrant: 'asserted', label: 'result of' }])
  })
})

describe('Graph view with relations', () => {
  const rows = (vars: string[], data: string[][]) => parseRows(JSON.stringify({
    variables: vars,
    results: data.map((r) => Object.fromEntries(vars.map((v, i) => [v, r[i]]).filter(([, x]) => x !== ''))),
  }))
  const s = buildSchema(
    rows(['c', 'label'], [[`<${E1}>`, '"E1"'], [`<${R1}>`, '"R1"']]),
    rows(['s', 'o'], [[`<${R1}>`, `<${E1}>`]]),
    rows(['p', 't', 'label', 'code'], []),
    rows(['p', 'k', 'c'], []),
  )

  it('draws the relation, parent above, instead of the subclass edge', () => {
    const edges = schemaElements(s, {
      lang: 'en', expanded: new Set(), showFields: false, focus: null,
      relations: [{ from: R1, to: E1, label: 'result of', upward: true }],
    }).filter((e) => e.group === 'edges')
    expect(edges).toHaveLength(1)
    expect(edges[0].data).toMatchObject({ source: E1, target: R1, label: 'result of', kind: 'rel' })
    expect(edges[0].classes).toBe('rel up')
  })
})

describe('buildStates', () => {
  const VD1 = `${V}/verdict/VD1`, VD2 = `${V}/verdict/VD2`, C2 = `${V}/claim/C2`
  const views = [V, E1, R1, R2, VD1, VD2, C1, C2]
  const rows = [
    { v: VD1, word: `${RL}Acceptance` }, { v: R1, word: `${RL}Acceptance` },
    { v: VD2, word: `${RL}Rejection` },
    { v: C1, word: `${RL}Acceptance` },
  ]
  const st = buildStates(views, rows)

  it('reads accepted and rejected from the owner\'s word', () => {
    expect(st[VD1]).toBe('accepted')
    expect(st[R1]).toBe('accepted')
    expect(st[VD2]).toBe('rejected')
    expect(st[C1]).toBe('accepted')
  })

  it('marks a judged record with no word as awaiting (rule I1)', () => {
    expect(st[R2]).toBe('awaiting')
    expect(st[C2]).toBe('awaiting')
  })

  it('gives no state to kinds that are not judged', () => {
    expect(st[E1]).toBeUndefined()
    expect(st[V]).toBeUndefined()
  })

  it('draws a record with both words as rejected', () => {
    expect(buildStates([R1], [{ v: R1, word: `${RL}Acceptance` }, { v: R1, word: `${RL}Rejection` }])[R1]).toBe('rejected')
  })
})


describe('cardText', () => {
  it('keeps the id and a short name, without the role and aliases', () => {
    expect(cardText('▶ Front F-vision: vision: does attention on an object behave as in P1? [external-validity] (aliases: V)'))
      .toBe('F-vision\nvision: does attention on an object beh…')
  })
  it('keeps a short name whole', () => {
    expect(cardText('◇ Side S-abstention: does what remains give usable abstention? (aliases: L4)', 60))
      .toBe('S-abstention\ndoes what remains give usable abstention?')
  })
  it('shows only the id when there is no name', () => {
    expect(cardText('■ Result R-12')).toBe('R-12')
  })
  it('returns a label of another shape whole', () => {
    expect(cardText('Project thesis (hierarchy view)')).toBe('Project thesis (hierarchy view)')
  })
})

describe('Graph view folding', () => {
  const F1 = `${V}/front/F1`
  const rows = (vars: string[], data: string[][]) => parseRows(JSON.stringify({
    variables: vars,
    results: data.map((r) => Object.fromEntries(vars.map((v, i) => [v, r[i]]).filter(([, x]) => x !== ''))),
  }))
  const s = buildSchema(
    rows(['c', 'label'], [[`<${F1}>`, '"▶ Front F1: one front"'], [`<${E1}>`, '"● Experiment E1"'], [`<${R1}>`, '"■ Result R1"'], [`<${R2}>`, '"■ Result R2"']]),
    rows(['s', 'o'], [[`<${E1}>`, `<${F1}>`], [`<${R1}>`, `<${E1}>`], [`<${R2}>`, `<${E1}>`]]),
    rows(['p', 't', 'label', 'code'], []),
    rows(['p', 'k', 'c'], []),
  )
  const els = schemaElements(s, {
    lang: 'en', expanded: new Set(), showFields: false, focus: null,
    states: { [R1]: 'accepted', [R2]: 'awaiting' }, collapsed: new Set([F1]),
  })
  const nodes = els.filter((e) => e.group === 'nodes')

  it('hides what lies below a folded record and counts it on the card', () => {
    expect(nodes.map((n) => n.data.id)).toEqual([F1])
    expect(String(nodes[0].data.label)).toBe('F1\none front\n+3 folded')
    expect(els.filter((e) => e.group === 'edges')).toHaveLength(0)
  })

  it('moves the louder hidden state onto the folded card', () => {
    expect(String(nodes[0].classes)).toContain('state-awaiting')
    expect(String(nodes[0].classes)).toContain('folded')
  })
})
