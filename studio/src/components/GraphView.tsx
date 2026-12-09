import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cytoscape, { type Core, type ElementDefinition, type NodeSingular, type StylesheetStyle } from 'cytoscape';
import dagre from 'cytoscape-dagre';
import * as mcp from '../lib/mcp-client';
import { AWAITING_QUERY, awaitingSet, buildRelations, buildStates, initialCollapsed, KIND_RANK, kindOf, RELATIONS_QUERY, STATE_COLOR, STATE_LABEL, STATES_QUERY, type ResearchRelation, type ResearchState } from '../lib/research-view';
import { readoutScheduler, screenStats, type ScreenStats } from '../lib/screen-stats';
import { onGraphChanged } from '../lib/graph-refresh';
import { parseRows } from '../lib/sparql-rows';
import {
  buildSchema, emptyInstGraph, expandInstGraph, explodeGroup, instElements, schemaElements,
  seedInstGraph, NEUTRAL, PALETTE, type InstGraph, type Neighbour, type NodeInfo, type Schema,
} from '../lib/graph-model';

cytoscape.use(dagre);

type Selected = { id: string; label: string; uri: string } | null;
interface GraphViewProps {
  onNodeSelect: (node: Selected) => void;
  /** The node selected elsewhere (tree, inspector); seeds the instance view. */
  selected?: Selected;
}

const P = `PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
`;
const Q = {
  classes: `${P}SELECT ?c ?label WHERE { ?c a owl:Class . FILTER(isIRI(?c)) OPTIONAL { ?c rdfs:label ?label } }`,
  sub: `${P}SELECT ?s ?o WHERE { ?s rdfs:subClassOf ?o . ?s a owl:Class . FILTER(isIRI(?s) && isIRI(?o) && ?s != ?o) }`,
  props: `${P}SELECT ?p ?t ?label ?code WHERE {
  VALUES ?t { owl:ObjectProperty owl:DatatypeProperty }
  ?p a ?t . FILTER(isIRI(?p))
  OPTIONAL { ?p rdfs:label ?label }
  OPTIONAL { ?p skos:notation ?code }
}`,
  domRange: `${P}SELECT ?p ?k ?c WHERE {
  { ?p rdfs:domain ?c . BIND("d" AS ?k) } UNION { ?p rdfs:range ?c . BIND("r" AS ?k) }
  UNION { ?p rdfs:domain ?u . ?u owl:unionOf ?l . ?l rdf:rest*/rdf:first ?c . BIND("d" AS ?k) }
  UNION { ?p rdfs:range ?u . ?u owl:unionOf ?l . ?l rdf:rest*/rdf:first ?c . BIND("r" AS ?k) }
  FILTER(isIRI(?c))
}`,
};
import { bandBox, DAGRE, firstView, packedDagre, rewrapOnResize } from '../lib/graph-layout';

const iri = (u: string) => `<${u.replace(/[<>"{}|^`\\\s]/g, '')}>`;
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif';
/**
 * A mark drawn just below a card, centred: the state decorator (see the node.state-* rules). A
 * diamond for the records the user must act on; a ring (2026-12-09, a user decision) for a verdict or
 * claim without the user's word, quieter so it is not read as part of the awaiting count.
 */
function decorator(color: string, filled: boolean, shape: 'diamond' | 'ring' = 'diamond'): StylesheetStyle['style'] {
  const mark = shape === 'ring'
    ? `<circle cx="7" cy="7" r="5" fill="none" stroke="${color}" stroke-width="1.5"/>`
    : `<path d="M7 1 L13 7 L7 13 L1 7 Z" fill="${filled ? color : '#1e1e2e'}" stroke="${color}" stroke-width="2"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14">${mark}</svg>`;
  return {
    'background-image': `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    'background-width': '14px', 'background-height': '14px',
    'background-position-x': '50%', 'background-position-y': '100%', 'background-offset-y': 15,
    'background-clip': 'none', 'background-image-containment': 'over', 'bounds-expansion': 16,
  } as StylesheetStyle['style'];
}

export const STYLE: StylesheetStyle[] = [
  { selector: 'node', style: {
    label: 'data(label)', 'font-family': FONT, 'font-size': 12, color: '#cdd6f4',
    'text-wrap': 'wrap', 'text-max-width': '220px', 'text-valign': 'center', 'text-halign': 'center',
    shape: 'round-rectangle', width: 'label', height: 'label', padding: '10px',
    'background-color': '#24273a', 'border-width': 2, 'border-color': 'data(color)',
  } },
  // text-justify is supported by cytoscape 3.33 but missing from @types/cytoscape.
  { selector: 'node.card.open', style: { 'text-justify': 'left', 'font-size': 11, 'line-height': 1.35 } as StylesheetStyle['style'] },
  // Research cards (2026-12-09): 16 px on closed and opened cards alike, so
  // at the first view's readable zoom (0.75) the text renders at 12 px. Before, cards drew at 12 px
  // and an opened card dropped to 11 px, a few px smaller still once the view fitted a wide band.
  { selector: 'node.card.research', style: { 'font-size': 16, 'text-max-width': '240px' } },
  // text-overflow-wrap is supported by cytoscape 3.33 but missing from @types/cytoscape; it lets
  // identifier-like labels with no spaces (long local names) wrap instead of making very wide nodes.
  { selector: 'node.inst', style: { 'font-size': 14, 'text-max-width': '260px', 'text-overflow-wrap': 'anywhere', 'background-color': '#1e1e2e', padding: '7px' } as StylesheetStyle['style'] },
  { selector: 'node.group', style: { 'font-size': 14 } },
  { selector: 'edge.link', style: { 'font-size': 12 } },
  { selector: 'node.inst.root', style: { 'border-width': 4, 'font-weight': 'bold', 'background-color': '#313244' } },
  { selector: 'node.group', style: { 'border-style': 'dashed', 'background-color': '#181825' } },
  // Research records that need the owner (2026-11-29, research-view.ts). Before
  // node:selected, so a selected record still shows as selected.
  // Since 2026-11-30 the mark is a small diamond under the card, after GSN's "undeveloped" decorator
  // (a claim still without evidence), instead of a recoloured dashed border: the border keeps the
  // record's kind, and a small, sparse mark is what stays readable (synthesis
  // knowledge/syntheses/2026/2026-11-30-gold-standard-research-structure-visualization.md).
  // Hollow amber: awaits the owner's verdict. Filled red: he rejected it.
  { selector: 'node.state-awaiting', style: decorator(STATE_COLOR.awaiting, false) },
  { selector: 'node.state-rejected', style: decorator(STATE_COLOR.rejected, true) },
  { selector: 'node.state-pendingWord', style: decorator(STATE_COLOR.pendingWord, false, 'ring') },
  // A research record whose descendants are folded away (2026-11-30).
  { selector: 'node.folded', style: { 'border-style': 'double', 'border-width': 4 } },
  { selector: 'node:selected', style: { 'border-color': '#ffffff', 'border-width': 4 } },
  { selector: 'edge', style: {
    width: 1.4, 'curve-style': 'bezier', 'line-color': '#7f849c', 'target-arrow-color': '#7f849c',
    'target-arrow-shape': 'triangle', 'arrow-scale': 0.9, 'font-family': FONT, 'font-size': 10, color: '#bac2de',
    'text-background-color': '#1e1e2e', 'text-background-opacity': 0.9, 'text-background-padding': '2px',
  } },
  { selector: 'edge.sub', style: {
    'line-color': '#585b70', 'source-arrow-color': '#585b70', 'source-arrow-shape': 'triangle', 'source-arrow-fill': 'hollow',
    'target-arrow-shape': 'none', 'arrow-scale': 1.3, width: 1.2,
  } },
  { selector: 'edge.prop, edge.link', style: { label: 'data(label)' } },
  { selector: 'edge.prop', style: { 'line-color': '#a6e3a1', 'target-arrow-color': '#a6e3a1', color: '#a6e3a1' } },
  { selector: 'edge.prop, edge.link', style: { 'text-rotation': 'autorotate' } },
  // Named research relations (2026-11-29, research-view.ts). An upward one points at the parent,
  // which sits above, so its arrowhead is on the source end.
  // Since 2026-12-09 a tree edge's name shows only while one of its cards is selected: on
  // the first screen the names ("in front", "result of") repeated what the bands already say.
  { selector: 'edge.rel', style: { label: '', 'text-rotation': 'autorotate', 'line-color': '#94a3b8', 'target-arrow-color': '#94a3b8', color: '#bac2de' } },
  { selector: 'edge.rel.hl', style: { label: 'data(label)' } },
  { selector: 'edge.rel.up', style: { 'target-arrow-shape': 'none', 'source-arrow-shape': 'triangle', 'source-arrow-color': '#94a3b8' } },
  // Cross links (2026-11-30): dashed and quiet, names hidden until one of their records is picked.
  { selector: 'edge.cross', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4], width: 1, opacity: 0.5, label: '', 'line-color': '#89b4fa', 'source-arrow-color': '#89b4fa', 'target-arrow-color': '#89b4fa' } as StylesheetStyle['style'] },
  { selector: 'edge.cross.same', style: { 'curve-style': 'unbundled-bezier', 'control-point-distances': [-70], 'control-point-weights': [0.5] } as StylesheetStyle['style'] },
  { selector: 'edge.cross.hl', style: { opacity: 1, width: 1.6, label: 'data(label)' } },
  // One line per pair of folded fronts (2026-12-09, graph-model.ts summaryLinks); its count on tap.
  { selector: 'edge.summary', style: { 'target-arrow-shape': 'none', 'source-arrow-shape': 'none', 'line-style': 'solid', opacity: 0.35 } as StylesheetStyle['style'] },
  // After edge.summary, since the later rule wins: a tapped summary line shows fully, with its count.
  { selector: 'edge.summary.hl', style: { opacity: 1 } },
  { selector: 'edge:loop', style: { 'loop-direction': '90deg', 'loop-sweep': '-60deg', 'control-point-step-size': 56, 'text-rotation': 'none' } },
  { selector: '.faded', style: { opacity: 0.18 } },
];

function chip(active: boolean): React.CSSProperties {
  return {
    background: active ? '#89b4fa' : '#1e1e2e', color: active ? '#1e1e2e' : '#a6adc8',
    border: '1px solid #45475a', borderRadius: 4, padding: '2px 8px', fontSize: 11, fontWeight: active ? 600 : 400, cursor: 'pointer',
  };
}

export function GraphView({ onNodeSelect, selected }: GraphViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [schema, setSchema] = useState<Schema | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'schema' | 'instances'>('schema');
  const [relations, setRelations] = useState<ResearchRelation[]>([]);
  const [states, setStates] = useState<Record<string, ResearchState>>({});
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [lang, setLang] = useState('en');
  const [showFields, setShowFields] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [focusOn, setFocusOn] = useState(false);
  const [inst, setInst] = useState<InstGraph>(emptyInstGraph());
  const infoRef = useRef<Map<string, NodeInfo>>(new Map());
  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<{ uri: string; label: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState(false);
  const [stats, setStats] = useState<ScreenStats | null>(null);
  const readoutRef = useRef<ReturnType<typeof readoutScheduler> | null>(null);
  const detailRef = useRef(detail);
  useEffect(() => { detailRef.current = detail; readoutRef.current?.setEnabled(detail); }, [detail]);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  // The first fold happens once per mounting of the view (2026-12-09); a reload after the
  // user unfolded something must not fold it again behind their back.
  const firstFold = useRef(true);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [c, s, p, d] = await Promise.all([Q.classes, Q.sub, Q.props, Q.domRange].map((q) => mcp.sparqlQuery(q)));
      const sc = buildSchema(parseRows(c), parseRows(s), parseRows(p), parseRows(d));
      // A research graph also reads the named relations between its records (2026-11-29).
      if ([...sc.classes.keys()].some((u) => kindOf(u) !== undefined)) {
        const plain = (raw: string) => parseRows(raw)
          .map((r) => Object.fromEntries(Object.entries(r).map(([k, t]) => [k, t.value])));
        // The awaiting set (2026-12-09): the one definition, queries/awaiting.rq.
        const [relRows, stateRows, awaitingRows] = await Promise.all(
          [RELATIONS_QUERY, STATES_QUERY, AWAITING_QUERY].map((q) => mcp.sparqlQuery(q).then(plain)));
        const parents = [...sc.classes.values()].flatMap((ci) => ci.parents.map((p) => [ci.uri, p] as [string, string]));
        setRelations(buildRelations(relRows, parents));
        setStates(buildStates([...sc.classes.keys()], stateRows, awaitingSet(awaitingRows).views));
        // Folded in the same render batch as the schema, so the first drawn elements are folded and
        // the first view is computed on them, not on the whole tree.
        if (firstFold.current) {
          firstFold.current = false;
          setCollapsed(initialCollapsed(sc.classes.keys()));
        }
      } else {
        setRelations([]);
        setStates({});
      }
      setSchema(sc);
      setLang((cur) => (sc.langs.includes(cur) || sc.langs.length === 0 ? cur : sc.langs.includes('en') ? 'en' : sc.langs[0]));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Re-read the schema after a chat or inspector edit, like the 2D tree (#421).
  useEffect(() => onGraphChanged(load), [load]);

  /** Labels and asserted or inferred types for a batch of IRIs. */
  const fetchInfo = useCallback(async (uris: string[]) => {
    const want = uris.filter((u) => !infoRef.current.has(u));
    for (let i = 0; i < want.length; i += 150) {
      const vals = want.slice(i, i + 150).map(iri).join(' ');
      const [lt, tt] = await Promise.all([
        mcp.sparqlQuery(`${P}SELECT ?n ?label WHERE { VALUES ?n { ${vals} } ?n rdfs:label ?label }`),
        mcp.sparqlQuery(`${P}SELECT ?n ?t WHERE { VALUES ?n { ${vals} } ?n a ?t . FILTER(isIRI(?t)) }`),
      ]);
      for (const u of want.slice(i, i + 150)) infoRef.current.set(u, { labels: [], types: [] });
      for (const r of parseRows(lt)) {
        const x = infoRef.current.get(r.n?.value);
        if (x && r.label && !x.labels.some((l) => l.value === r.label.value && l.lang === r.label.lang)) x.labels.push({ value: r.label.value, lang: r.label.lang });
      }
      for (const r of parseRows(tt)) {
        const x = infoRef.current.get(r.n?.value);
        if (x && r.t && !x.types.includes(r.t.value)) x.types.push(r.t.value);
      }
    }
  }, []);

  const expand = useCallback(async (anchor: string, base?: InstGraph) => {
    if (!schema) return;
    setBusy(true);
    try {
      const [o, i] = await Promise.all([
        mcp.sparqlQuery(`${P}SELECT ?p ?o WHERE { ${iri(anchor)} ?p ?o . FILTER(isIRI(?o) && ?p != rdf:type) } LIMIT 500`),
        mcp.sparqlQuery(`${P}SELECT ?s ?p WHERE { ?s ?p ${iri(anchor)} . FILTER(isIRI(?s) && ?p != rdf:type) } LIMIT 500`),
      ]);
      const nbrs: Neighbour[] = [
        ...parseRows(o).map((r) => ({ other: r.o?.value, pred: r.p?.value, dir: 'out' as const })),
        ...parseRows(i).map((r) => ({ other: r.s?.value, pred: r.p?.value, dir: 'in' as const })),
      ].filter((n) => n.other && n.pred);
      await fetchInfo(nbrs.map((n) => n.other));
      setInst((prev) => expandInstGraph(base ?? prev, anchor, nbrs, infoRef.current, schema));
    } finally {
      setBusy(false);
    }
  }, [schema, fetchInfo]);

  const startAt = useCallback(async (uri: string) => {
    if (!schema) return;
    await fetchInfo([uri]);
    const seed = seedInstGraph(uri, infoRef.current.get(uri), schema);
    setInst(seed);
    setHits([]);
    await expand(uri, seed);
  }, [schema, fetchInfo, expand]);

  // An individual selected in the tree seeds the instance view, once.
  useEffect(() => {
    if (mode !== 'instances' || !schema || inst.root || !selected) return;
    if (schema.classes.has(selected.uri) || schema.props.has(selected.uri)) return;
    startAt(selected.uri);
  }, [mode, schema, selected, inst.root, startAt]);

  useEffect(() => {
    const term = search.trim();
    if (mode !== 'instances' || term.length < 2) { setHits([]); return; }
    const t = setTimeout(async () => {
      const text = await mcp.sparqlQuery(`${P}SELECT DISTINCT ?n ?label WHERE {
  ?n a ?t . ?t a owl:Class . OPTIONAL { ?n rdfs:label ?label }
  FILTER(isIRI(?n) && (CONTAINS(LCASE(STR(?n)), LCASE("${esc(term)}")) || CONTAINS(LCASE(STR(?label)), LCASE("${esc(term)}"))))
} LIMIT 40`);
      const seen = new Map<string, string>();
      for (const r of parseRows(text)) {
        const u = r.n?.value;
        if (!u || schema?.classes.has(u) || schema?.props.has(u)) continue;
        const cur = seen.get(u);
        if (!cur || r.label?.lang === lang) seen.set(u, r.label?.value ?? cur ?? u);
      }
      setHits([...seen].slice(0, 15).map(([uri, label]) => ({ uri, label })));
    }, 250);
    return () => clearTimeout(t);
  }, [search, mode, schema, lang]);

  const elements = useMemo(() => {
    if (!schema) return [];
    return mode === 'schema'
      ? schemaElements(schema, { lang, expanded, showFields, focus: focusOn ? focus : null, relations, states, collapsed })
      : instElements(inst, schema, lang);
  }, [schema, mode, lang, expanded, showFields, focus, focusOn, inst, relations, states, collapsed]);

  // Keep latest handlers reachable from cytoscape listeners bound once.
  const handlers = useRef({ onNodeSelect, expand, setExpanded, setFocus, setInst, setCollapsed });
  handlers.current = { onNodeSelect, expand, setExpanded, setFocus, setInst, setCollapsed };

  useEffect(() => {
    if (!box.current) return;
    const cy = cytoscape({ container: box.current, style: STYLE, minZoom: 0.08, maxZoom: 3, wheelSensitivity: 0.25 });
    cyRef.current = cy;
    const highlight = (id: string | null) => {
      cy.elements().removeClass('faded hl');
      if (!id) return;
      const n = cy.getElementById(id);
      if (n.nonempty()) {
        cy.elements().difference(n.closedNeighborhood()).addClass('faded');
        n.connectedEdges().addClass('hl');
      }
    };
    cy.on('tap', 'node', (e) => {
      const d = e.target.data();
      highlight(d.id);
      if (d.kind === 'class') handlers.current.setFocus(d.id);
      if (d.uri) handlers.current.onNodeSelect({ id: d.uri, label: d.name, uri: d.uri });
    });
    cy.on('tap', (e) => { if (e.target === cy) highlight(null); });
    cy.on('dbltap', 'node', (e) => {
      const d = e.target.data();
      // A research record has no fields to open; its double-click folds or unfolds what lies below
      // it (2026-11-30). Any other class keeps the double-click that opens its fields.
      const toggle = (prev: Set<string>) => {
        const next = new Set(prev);
        if (next.has(d.id)) next.delete(d.id); else next.add(d.id);
        return next;
      };
      if (d.kind === 'class' && kindOf(d.id)) { handlers.current.setCollapsed(toggle); return; }
      if (d.kind === 'class') handlers.current.setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(d.id)) next.delete(d.id); else next.add(d.id);
        return next;
      });
      if (d.kind === 'inst') handlers.current.expand(d.id);
      if (d.kind === 'group') handlers.current.setInst((prev) => explodeGroup(prev, d.id, infoRef.current));
    });
    (window as unknown as { __oo_cy?: Core }).__oo_cy = cy;
    // The readout (2026-12-09) follows the renderer on every pan, zoom and resize, but is computed
    // only while it is shown and at most once per frame (screen-stats.ts readoutScheduler).
    const readout = readoutScheduler(cy, setStats);
    readoutRef.current = readout;
    readout.setEnabled(detailRef.current);
    cy.on('viewport resize', readout.request);
    (window as unknown as { __oo_stats?: () => ScreenStats }).__oo_stats = () => screenStats(cy);
    return () => { readout.setEnabled(false); cy.destroy(); cyRef.current = null; readoutRef.current = null; };
  }, []);

  const lastMode = useRef(mode);
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const fresh = lastMode.current !== mode;
    lastMode.current = mode;
    const before = new Set(cy.nodes().map((n: NodeSingular) => n.id()));
    cy.batch(() => {
      cy.elements().remove();
      cy.add(elements as ElementDefinition[]);
    });
    const grew = fresh || cy.nodes().toArray().some((n) => !before.has(n.id()));
    const research = mode === 'schema' && cy.nodes().toArray().some((n) => kindOf(n.id()) !== undefined);
    if (mode === 'schema') {
      const c = cy.container();
      // No fallback width (2026-12-09, design rule: fail loudly): a research band laid out on a
      // canvas with no width throws, and the message is shown over the canvas.
      try {
        packedDagre(cy, c && c.clientHeight > 0 ? c.clientWidth / c.clientHeight : 16 / 9, c?.clientWidth ?? 0);
        setLayoutError(null);
      } catch (e) {
        setLayoutError(e instanceof Error ? e.message : String(e));
        return;
      }
    } else if (inst.root) {
      // Left to right along the links: what points at the root (records,
      // results) sits on its left, what the root points at on its right.
      cy.layout({ ...DAGRE, rankDir: 'LR', nodeSep: 8, rankSep: 110, edgeSep: 6 } as cytoscape.LayoutOptions).run();
    }
    if (grew && research) {
      // The first view of a research graph (2026-12-09; graph-layout.ts firstView): readable
      // zoom when everything fits, else the fronts band and its conclusions kept in view.
      const bb = cy.elements().boundingBox({});
      const keep = bandBox(cy, KIND_RANK.front) ?? bb;
      // Insets: the toolbar row above and the legend (with its readout) below lie over the canvas.
      const v = firstView(bb, keep, { w: cy.width(), h: cy.height() }, { top: 36, bottom: 56, padding: 12 });
      cy.viewport({ zoom: v.zoom, pan: v.pan });
    } else if (grew) cy.fit(undefined, 52);
    readoutRef.current?.request();
  }, [elements, mode, inst.root]);

  // A side panel opening or closing changes the canvas without a window resize, which is the only
  // resize cytoscape listens to (2026-12-09). Every graph gets cy.resize(); only a research
  // graph is re-wrapped (graph-layout.ts rewrapOnResize). Until 2026-12-09 this effect re-laid out
  // any schema graph, so another ontology lost the positions its user dragged cards to.
  // A planned fold store owns the pan: until it keeps the viewport, the re-wrap here keeps the zoom and
  // corrects the pan (see rewrapOnResize), which can discard a pan the user chose.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let last = el.clientWidth;
    const ro = new ResizeObserver(() => {
      const cy = cyRef.current;
      // A zero width is a hidden canvas (another mode is showing); the observer fires again when it shows.
      if (!cy || el.clientWidth === 0) return;
      cy.resize();
      if (el.clientWidth === last) return;
      last = el.clientWidth;
      if (lastMode.current !== 'schema') return;
      try {
        if (rewrapOnResize(cy, el.clientWidth, el.clientHeight)) readoutRef.current?.request();
        setLayoutError(null);
      } catch (e) {
        setLayoutError(e instanceof Error ? e.message : String(e));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const counts = useMemo(() => {
    const n = elements.filter((e) => e.group === 'nodes').length;
    const l = elements.filter((e) => e.group === 'edges' && e.data.kind !== 'sub').length;
    return mode === 'schema' ? `${n} classes · ${l} links` : `${n} nodes · ${l} links`;
  }, [elements, mode]);

  const legend = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of elements) {
      const color = String(e.data.color ?? NEUTRAL), group = String(e.data.group ?? '');
      if (e.group === 'nodes' && group && color !== NEUTRAL && !seen.has(group)) seen.set(group, color);
    }
    // Past the palette size colours repeat, and a legend would mislead;
    // instance cards name their type on the second line anyway.
    if (seen.size > PALETTE.length) return [];
    const kinds = [...seen].map(([label, color]) => ({ label, color })).sort((a, b) => a.label.localeCompare(b.label, lang));
    // The marks for research records that need the owner, with how many carry each (2026-11-29).
    // Counted over the whole graph, folded or not (2026-12-09): the awaiting number is the
    // one the research method's own waiting list gives, not the number of cards that carry a diamond.
    const marks = (['awaiting', 'pendingWord', 'rejected'] as const).flatMap((st) => {
      const n = mode === 'schema' ? Object.values(states).filter((x) => x === st).length : 0;
      return n > 0 ? [{ label: `${STATE_LABEL[st]} (${n})`, color: STATE_COLOR[st] }] : [];
    });
    return [...kinds, ...marks];
  }, [elements, lang, states, mode]);

  return (
    <div className="absolute inset-0" style={{ background: '#1e1e2e' }}>
      {/* Explicit size: cytoscape resets the container's position, so inset alone collapses it. */}
      <div ref={box} style={{ width: '100%', height: '100%' }} data-testid="graph-canvas" />

      <div className="absolute top-2 left-2 right-2 flex flex-wrap items-center gap-2" style={{ pointerEvents: 'none' }}>
        <div className="flex gap-1" style={{ pointerEvents: 'auto' }}>
          <button style={chip(mode === 'schema')} onClick={() => setMode('schema')}>Schema</button>
          <button style={chip(mode === 'instances')} onClick={() => setMode('instances')}>Instances</button>
        </div>
        {schema && schema.langs.length > 1 && (
          <div className="flex gap-1" style={{ pointerEvents: 'auto' }}>
            {schema.langs.map((l) => <button key={l} style={chip(lang === l)} onClick={() => setLang(l)}>{l}</button>)}
          </div>
        )}
        {mode === 'schema' && (
          <div className="flex gap-1" style={{ pointerEvents: 'auto' }}>
            <button style={chip(showFields)} onClick={() => setShowFields((v) => !v)} title="Show data properties and their codes (skos:notation) on every class; double-click one class to open just that card">Fields</button>
            <button style={chip(focusOn)} onClick={() => setFocusOn((v) => !v)} title="Show only the selected class and the classes linked to it">Focus</button>
          </div>
        )}
        {mode === 'instances' && (
          <div className="relative" style={{ pointerEvents: 'auto' }}>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find an individual..."
                   className="text-xs px-2 py-1 rounded outline-none w-56"
                   style={{ background: '#1e1e2e', color: '#cdd6f4', border: '1px solid #45475a' }} />
            {hits.length > 0 && (
              <div className="absolute mt-1 w-80 rounded shadow-lg z-10 max-h-72 overflow-auto"
                   style={{ background: '#181825', border: '1px solid #45475a' }}>
                {hits.map((h) => (
                  <div key={h.uri} onClick={() => { setSearch(''); startAt(h.uri); }}
                       className="px-2 py-1 text-xs cursor-pointer hover:bg-[#313244]" style={{ color: '#cdd6f4' }}>
                    {h.label}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="flex gap-1" style={{ pointerEvents: 'auto' }}>
          <button style={chip(false)} onClick={() => cyRef.current?.fit(undefined, 52)}>Fit</button>
          {mode === 'schema' && schema && [...schema.classes.keys()].some((u) => kindOf(u) === 'front') && (
            <>
              <button style={chip(false)} title="Fold every front: overview first, double-click a record to open it"
                      onClick={() => setCollapsed(new Set([...schema.classes.keys()].filter((u) => kindOf(u) === 'front')))}>Fold fronts</button>
              <button style={chip(false)} onClick={() => setCollapsed(new Set())}>Unfold all</button>
            </>
          )}
          <button style={chip(false)} onClick={() => { infoRef.current.clear(); setInst(emptyInstGraph()); load(); }}>Reload</button>
        </div>
        <span className="ml-auto text-xs" style={{ color: '#7f849c' }}>{busy ? 'Loading…' : counts}</span>
      </div>

      {legend.length > 0 && (
        <div className="absolute bottom-2 left-2 flex flex-wrap gap-x-3 gap-y-1 px-2 py-1 rounded text-xs"
             style={{ background: 'rgba(24,24,37,0.85)', border: '1px solid #313244', color: '#a6adc8', maxWidth: '70%' }}>
          {legend.map((l) => (
            <span key={l.label} className="flex items-center gap-1">
              <span style={{ width: 9, height: 9, borderRadius: 2, border: `2px solid ${l.color}`, display: 'inline-block' }} />{l.label}
            </span>
          ))}
          <button onClick={() => setDetail((v) => !v)} style={{ color: detail ? '#89b4fa' : '#7f849c' }}
                  title="Show how the view renders: zoom, rendered text size, cards fully in view">detail</button>
          {detail && stats && (
            <span className="w-full font-mono" data-testid="screen-stats">
              zoom {stats.zoom.toFixed(2)} · rendered font {Number.isFinite(stats.renderedFontPx) ? stats.renderedFontPx.toFixed(1) : '?'} px
              {stats.renderedFontPx < 12 ? ' (below 12 px)' : ''} · cards fully in view {stats.inView} / {stats.total}
            </span>
          )}
        </div>
      )}

      {layoutError && (
        <div className="absolute inset-x-0 top-12 flex justify-center text-sm" style={{ color: '#f38ba8', pointerEvents: 'none' }}>
          Layout failed: {layoutError}
        </div>
      )}
      {(error || (schema && elements.length === 0)) && (
        <div className="absolute inset-0 flex items-center justify-center text-sm" style={{ color: '#7f849c', pointerEvents: 'none' }}>
          {error ? `Query failed: ${error}`
            : mode === 'schema' ? 'No classes in the store.'
            : 'Find an individual above, or select one in the 2D tree, to see its neighbourhood.'}
        </div>
      )}
    </div>
  );
}
