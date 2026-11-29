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
