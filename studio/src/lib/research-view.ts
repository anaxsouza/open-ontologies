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
export function buildRelations(rows: Record<string, string>[], parents: [string, string][]): ResearchRelation[] {
  const isParent = new Set(parents.map(([c, p]) => `${c}\n${p}`));
  const best = new Map<string, { a: string; p: string; b: string; up: boolean }>();
  for (const r of rows) {
    if (!r.a || !r.p || !r.b || r.a === r.b) continue;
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
