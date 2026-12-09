/**
 * What the Studio knows about a RESEARCH graph, shared by the 3D view and the Graph view.
 *
 * Local to the fork (2026-11-29). research_graph.py (the owner's research-methods) mirrors a
 * research project's records as view classes at `.../view/<kind>/<id>` under a root `.../view`,
 * each pointing at its record with rdfs:seeAlso, because the Studio's views draw classes. A graph
 * holding any such class is a research graph. Both views then draw only the view classes (the
 * rl:/PROV vocabulary is the key to the research, not the research: the owner asked for it out)
 * and colour them by kind, from one table here so the two views never disagree.
 *
 * Decisions: the kind is read from the IRI, so recognising a research graph costs no query.
 * Hues follow the research spine (question -> side -> front -> experiment -> result -> verdict,
 * claims on results); red is kept for a rule failure and for a rejection. Rejected: a palette per
 * view (the owner reads both side by side) and colouring by the free-text `status` literal.
 */

/** The record kind of a research view class, or undefined for any other class. */
export function kindOf(iri: string): string | undefined {
  const m = /\/view\/([a-z]+)\//.exec(iri);
  if (m) return m[1];
  return /\/view$/.test(iri) ? 'root' : undefined;
}

export const KIND_COLOR: Record<string, string> = {
  question: '#facc15',
  side: '#c4b5fd',
  front: '#38bdf8',
  experiment: '#34d399',
  result: '#fb923c',
  verdict: '#e879f9',
  claim: '#f8fafc',
  failure: '#ef4444',
  root: '#94a3b8',
};

export const KIND_LABEL: Record<string, string> = {
  question: 'research question', side: 'perimeter side', front: 'front', experiment: 'experiment',
  result: 'result', verdict: 'verdict', claim: 'claim', failure: 'rule failure', root: 'project',
};

/** Colour of a kind; a kind this table does not know yet is drawn grey rather than guessed. */
export function kindColor(kind: string): string {
  return KIND_COLOR[kind] ?? '#94a3b8';
}

export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind;
}

// ------------------------------------------------------------------ relations (step 2, 2026-11-29)

/**
 * The relations between the records a research graph shows, read through each view class's
 * rdfs:seeAlso. Both views used to draw only the mirrored hierarchy, unnamed; the owner asked for
 * the real relations. The records carry each relation both ways (resultOf / hasResult), so one is
 * kept per pair of records: the one that reads from child to parent when the pair is also a
 * hierarchy pair ("result of", "in front", "judges"), otherwise the first predicate by IRI, so the
 * choice is stable between reloads. Nodes stay as they were: records that orbit the spine (runs,
 * documents, the owner's words) are not drawn, which is the owner's decision to take.
 */
export const RELATIONS_QUERY = `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?a ?p ?b WHERE {
  ?a rdfs:seeAlso ?ra . ?b rdfs:seeAlso ?rb . ?ra ?p ?rb .
  FILTER(isIRI(?ra) && isIRI(?rb) && ?a != ?b && CONTAINS(STR(?a), "/view/") && CONTAINS(STR(?b), "/view/"))
}`;

export interface ResearchRelation {
  /** The view class the kept predicate reads from. */
  from: string;
  to: string;
  label: string;
  /** True when `to` is `from`'s parent in the hierarchy: drawn in the hierarchy's place. */
  upward: boolean;
}

/** `resultOf` -> `result of`. */
export function relationLabel(predicate: string): string {
  const local = predicate.slice(Math.max(predicate.lastIndexOf('#'), predicate.lastIndexOf('/')) + 1);
  return local.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
}

/**
 * One relation per pair of records. `rows` are plain values ({a, p, b}); `parents` are the
 * hierarchy pairs as [child, parent].
 */
const SUMMARY_PREDICATES = new Set(['https://research.invalid/ontology#linksFront']);

export function buildRelations(rows: Record<string, string>[], parents: [string, string][]): ResearchRelation[] {
  const isParent = new Set(parents.map(([c, p]) => `${c}\n${p}`));
  const best = new Map<string, { a: string; p: string; b: string; up: boolean }>();
  for (const r of rows) {
    if (!r.a || !r.p || !r.b || r.a === r.b) continue;
    // rl:linksFront (2026-11-30) is research-methods' summary of every cross-front relation, for its
    // rule X1; drawn, it repeats the citations as lines through the whole front layer.
    if (SUMMARY_PREDICATES.has(r.p)) continue;
    const key = r.a < r.b ? `${r.a}\n${r.b}` : `${r.b}\n${r.a}`;
    const up = isParent.has(`${r.a}\n${r.b}`);
    const cur = best.get(key);
    const better = !cur || (up && !cur.up) || (up === cur.up && r.p < cur.p);
    if (better) best.set(key, { a: r.a, p: r.p, b: r.b, up });
  }
  return [...best.values()]
    .map((x) => ({ from: x.a, to: x.b, label: relationLabel(x.p), upward: x.up }))
    .sort((x, y) => (x.from + x.to).localeCompare(y.from + y.to));
}

// --------------------------------------------------------------------- states (step 3, 2026-11-29)

/**
 * Where each judged record stands with the owner, so a glance shows where he has to act.
 *
 * Read from the graph, never from the free-text `status` literal: a verdict is accepted or rejected
 * by the owner's word that decided it (rl:Acceptance "aceito" / rl:Rejection "rejeito, porque");
 * a result takes its verdict's state and, with none, awaits him (the method's rule I1); a claim is
 * accepted by his acceptance and awaits him otherwise. Other kinds carry no state. A record with
 * both words is drawn rejected, the louder of the two. Only `awaiting` and `rejected` are marked:
 * accepted is the quiet default, so the marks point at what needs him.
 */
export type ResearchState = 'accepted' | 'rejected' | 'awaiting';

export const STATES_QUERY = `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX rl: <https://research.invalid/ontology#>
SELECT ?v ?word WHERE {
  ?v rdfs:seeAlso ?r . FILTER(CONTAINS(STR(?v), "/view/"))
  { ?r rl:decidedBy ?w } UNION { ?r rl:acceptedBy ?w } UNION { ?r rl:judgedBy ?d . ?d rl:decidedBy ?w }
  ?w a ?word . FILTER(?word IN (rl:Acceptance, rl:Rejection))
}`;

const JUDGED = new Set(['result', 'verdict', 'claim']);

export const STATE_COLOR: Record<'awaiting' | 'rejected', string> = { awaiting: '#f59e0b', rejected: '#ef4444' };
export const STATE_LABEL: Record<'awaiting' | 'rejected', string> = {
  awaiting: 'awaiting your verdict', rejected: 'rejected',
};

/** State per view class, for the judged kinds among `views`. `rows` are plain values ({v, word}). */
export function buildStates(views: string[], rows: Record<string, string>[]): Record<string, ResearchState> {
  const words = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.v || !r.word) continue;
    if (!words.has(r.v)) words.set(r.v, new Set());
    words.get(r.v)!.add(r.word.slice(r.word.lastIndexOf('#') + 1));
  }
  const out: Record<string, ResearchState> = {};
  for (const v of views) {
    const k = kindOf(v);
    if (!k || !JUDGED.has(k)) continue;
    const w = words.get(v);
    out[v] = w?.has('Rejection') ? 'rejected' : w?.has('Acceptance') ? 'accepted' : 'awaiting';
  }
  return out;
}

// ------------------------------------------------------------------ card text (2026-11-30)

/**
 * A research record's card as two short lines: its id, then its name cut to fit. The view-class label
 * research_graph.py writes carries the kind mark and word, the id, the name, then the role in
 * brackets and old aliases ("▶ Front F-example: sample: does the widget keep its shape ... [robustness]
 * (aliases: X)"). On a card the kind is already the colour and the full label stays in the
 * inspector, so the card keeps what is read at a glance (synthesis 2026-11-30, small cards).
 * A label that does not follow that shape is returned whole rather than guessed at.
 */
export function cardText(label: string, max = 40): string {
  const m = /^\S+\s+\S+\s+([^\s:]+)(?::\s*(.*))?$/.exec(label.trim());
  if (!m) return label;
  const id = m[1];
  const rest = (m[2] ?? '').replace(/\s*\(aliases:[^)]*\)\s*$/, '').replace(/\s*\[[^\]]*\]\s*$/, '').trim();
  if (!rest) return id;
  return `${id}\n${rest.length > max ? `${rest.slice(0, max - 1).trimEnd()}…` : rest}`;
}

// ------------------------------------------------- layers and cross links (2026-11-30, interconnection)

/**
 * The layer of each record kind, top to bottom, and which of a record's parents carries the tree.
 *
 * Since 2026-11-30 a research graph is no longer a tree: research-methods' interconnection change
 * (owner: "precisamos de interconexão entre tudo") lets an experiment build on another front's
 * result, a claim rest on results of several fronts, contradict, answer the question and name a
 * rival. Laid out over every edge, dagre pulled records out of their layer and crossed the canvas
 * (owner, screenshot 2026-11-30: "tá meio bagunçada"). The gold standard (knowledge synthesis
 * 2026-11-30-gold-standard-research-structure-visualization: a 2D layered tree, depth = kind) gives
 * the fix: each kind keeps its own layer, ONE parent per record carries the tree that is laid out,
 * and every other link is a cross link, drawn quieter and ignored by the layout. Folding follows the
 * tree only, so folding one front never hides another front's experiment that builds on it.
 * Rule failures take the last layer, a row of findings under the work, so they never push the
 * experiments of a front apart. Rejected: edge bundling (hides which record a link leaves from) and one swimlane per front (a
 * claim fed by five fronts belongs to none).
 */
export const KIND_RANK: Record<string, number> = {
  root: -1, question: 0, side: 1, front: 2, experiment: 3, result: 4, verdict: 5, claim: 6, failure: 7,
};

/** The parent that carries `child` in the laid-out tree: the nearest layer above it, ties by IRI. */
export function primaryParent(child: string, parents: string[]): string | undefined {
  const rc = KIND_RANK[kindOf(child) ?? ''];
  if (rc === undefined) return undefined;
  let best: string | undefined;
  for (const p of [...parents].sort()) {
    const rp = KIND_RANK[kindOf(p) ?? ''];
    if (rp === undefined || rp >= rc) continue;
    if (best === undefined || rp > KIND_RANK[kindOf(best)!]) best = p;
  }
  return best;
}

/** True when the link between two research records is not the tree edge of either. */
export function isCrossLink(a: string, b: string, parentsOf: (x: string) => string[]): boolean {
  if (!kindOf(a) || !kindOf(b)) return false;
  return primaryParent(a, parentsOf(a)) !== b && primaryParent(b, parentsOf(b)) !== a;
}
