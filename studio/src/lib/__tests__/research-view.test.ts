import { describe, expect, it } from 'vitest'
import { awaitingSet, buildRelations, buildStates, cardText, initialCollapsed, KIND_COLOR, KIND_LABEL, KIND_RANK, kindOf, primaryParent, relationLabel } from '../research-view'
import { toGraphData } from '../graph3d-model'
import { buildSchema, schemaElements } from '../graph-model'
import { parseRows } from '../sparql-rows'

// Research graphs as research_graph.py writes them (local to the fork, 2026-11-29).
const V = 'https://research.invalid/p/example/view'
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
    }, { kind: 'live', file: 'example.ttl' })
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

describe('awaitingSet', () => {
  it('keeps both the views and the ids of the results that wait', () => {
    const a = awaitingSet([{ v: R1, id: 'R1' }, { v: R2, id: 'R2' }])
    expect([...a.views].sort()).toEqual([R1, R2])
    expect([...a.ids].sort()).toEqual(['R1', 'R2'])
  })
})

describe('buildStates', () => {
  const VD1 = `${V}/verdict/VD1`, VD2 = `${V}/verdict/VD2`, VD3 = `${V}/verdict/VD3`, C2 = `${V}/claim/C2`
  const R3 = `${V}/result/R3`
  const views = [V, E1, R1, R2, R3, VD1, VD2, VD3, C1, C2]
  const rows = [
    { v: VD1, word: `${RL}Acceptance` }, { v: R1, word: `${RL}Acceptance` },
    { v: VD2, word: `${RL}Rejection` },
    { v: C1, word: `${RL}Acceptance` },
  ]
  const st = buildStates(views, rows, new Set([R2]))

  it('reads accepted and rejected from the owner\'s word', () => {
    expect(st[VD1]).toBe('accepted')
    expect(st[R1]).toBe('accepted')
    expect(st[VD2]).toBe('rejected')
    expect(st[C1]).toBe('accepted')
  })

  it('marks awaiting exactly the views of the awaiting set', () => {
    expect(Object.keys(st).filter((v) => st[v] === 'awaiting')).toEqual([R2])
  })

  it('gives a verdict or claim without a word the quiet pending state, never the diamond', () => {
    expect(st[C2]).toBe('pendingWord')
    expect(st[VD3]).toBe('pendingWord')
  })

  it('gives no state to a result outside the set without a word', () => {
    expect(st[R3]).toBeUndefined()
  })

  it('gives no state to kinds that are not judged', () => {
    expect(st[E1]).toBeUndefined()
    expect(st[V]).toBeUndefined()
  })

  it('draws a record with both words as rejected', () => {
    expect(buildStates([R1], [{ v: R1, word: `${RL}Acceptance` }, { v: R1, word: `${RL}Rejection` }], new Set())[R1]).toBe('rejected')
  })
})


describe('cardText', () => {
  it('keeps only the name, without kind, id, role and aliases', () => {
    expect(cardText('▶ Front F-p: a name [role] (aliases: P)')).toBe('a name')
  })
  it('cuts a long name', () => {
    expect(cardText('▶ Front F-example: sample: does the widget keep its shape under load? [robustness] (aliases: X)'))
      .toBe('sample: does the widget keep its shape…')
  })
  it('keeps a short name whole', () => {
    expect(cardText('◇ Side S-example: does the remainder give a usable answer? (aliases: Y)', 60))
      .toBe('does the remainder give a usable answer?')
  })
  it('shows the id, visibly, when the record has no name', () => {
    expect(cardText('■ Result R-12')).toBe('R-12')
  })
  it('returns a label of another shape whole', () => {
    expect(cardText('Project example (hierarchy view)')).toBe('Project example (hierarchy view)')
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
    expect(String(nodes[0].data.label)).toBe('one front\n+3 folded · ◆ 1')
    expect(els.filter((e) => e.group === 'edges')).toHaveLength(0)
  })

  it('moves the louder hidden state onto the folded card', () => {
    expect(String(nodes[0].classes)).toContain('state-awaiting')
    expect(String(nodes[0].classes)).toContain('folded')
  })
})

describe('initialCollapsed', () => {
  it('folds every front and nothing else', () => {
    const F1 = `${V}/front/F-p`, F2 = `${V}/front/F-q`
    expect([...initialCollapsed([V, F1, F2, E1, R1, C1])].sort()).toEqual([F1, F2])
  })
})

describe('note graphs', () => {
  const N = (k: string, i: string) => `https://notes.invalid/view/${k}/${i}`
  it('gives every ranked kind a colour and a name', () => {
    for (const k of Object.keys(KIND_RANK)) {
      expect(KIND_COLOR[k], k).toBeDefined()
      expect(KIND_LABEL[k], k).toBeDefined()
    }
  })
  it('names every kind differently, since the legend groups by name', () => {
    expect(new Set(Object.values(KIND_LABEL)).size).toBe(Object.keys(KIND_LABEL).length)
  })
  it('hangs each note under its project or study', () => {
    expect(primaryParent(N('idea', 'i'), [N('study', 's')])).toBe(N('study', 's'))
    expect(primaryParent(N('front', 'f'), [N('project', 'p')])).toBe(N('project', 'p'))
    for (const k of ['synthesis', 'decision', 'lesson']) {
      expect(primaryParent(N(k, 'n'), [N('project', 'p')])).toBe(N('project', 'p'))
    }
  })
  it('first shows layers with projects and studies folded', () => {
    expect([...initialCollapsed([N('layer', 'l'), N('project', 'p'), N('study', 's'), N('idea', 'i')])])
      .toEqual([N('project', 'p'), N('study', 's')])
  })
})
