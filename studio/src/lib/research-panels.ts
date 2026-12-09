/**
 * What the sidebar shows when the loaded graph is a research project (2026-11-30).
 *
 * Why this file exists: the sidebar's tabs (Findings, Corpus, Compare, Validation, Chat) are the
 * upstream demonstration of a DCAT-US catalogue; they validate that demo's shapes whatever is
 * loaded, so on the owner's research project they showed nothing of his (owner: the sidebar looked useless,
 * nothing of his own was in it). He chose option (a): on a research graph the sidebar shows the research
 * instead. Everything here is read from triples research-methods' research_graph.py already
 * writes, so the sidebar adds no engine tool and invents nothing:
 * - Rules: each rl:RuleFailure (rule, severity, message, the record it is about) and the rules with
 *   nothing to check, which are never shown as passed. Since 2026-12-09 a row shows the method's
 *   own sentence for the owner (rl:plainMessage), with no rule code: codes and record ids are the
 *   method's bookkeeping and stay behind the detail toggle. A failure without that sentence shows
 *   its English message, visibly, rather than nothing.
 * - Awaiting: results no verdict judges yet (exploratory ones excluded: they never get a verdict,
 *   research-methods issue #4) and claims without the owner's acceptance. Since 2026-12-09 (Studio
 *   plan v3, Step 1) the result half is the one awaiting set (queries/awaiting.rq, read through
 *   research-view.ts awaitingSet), the same the canvas marks and the session opening counts; this
 *   file's own result query is gone so the two can never disagree. The claim half stays (owner's
 *   decision 3, option c).
 * - Claims: each claim's support with the label of each use, independent sources against results,
 *   what contradicts it and its rival.
 * - Decisions: the owner's words (opening, signature, acceptance, rejection), newest first, in the
 *   panel the demo called "Ledger".
 * Rejected: hiding the demo tabs only (the owner chose a), and a new engine tool (the data is in
 * the graph already). Queries read the SPARQL REST endpoint, which needs no MCP session.
 */
import { parseRows } from './sparql-rows';

const RL = 'https://research.invalid/ontology#';
const PREFIX = `PREFIX rl: <${RL}>\nPREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>\n`;

export const IS_RESEARCH_QUERY = `${PREFIX}ASK { ?v rdfs:seeAlso ?r . FILTER(CONTAINS(STR(?v), "/view/")) }`;

// ?label (fix round 1, 2026-12-09): with ids behind the detail toggle, findings of one rule read
// identically (the same plain sentence for every waiting result); the record's name tells them apart.
export const RULES_QUERY = `${PREFIX}SELECT ?rule ?severity ?message ?plain ?id ?label WHERE {
  ?f a rl:RuleFailure ; rl:rule ?rule ; rl:severity ?severity ; rl:message ?message .
  OPTIONAL { ?f rl:plainMessage ?plain }
  OPTIONAL { ?f rl:failureOn ?n . ?n rl:id ?id . OPTIONAL { ?n rdfs:label ?label } }
}`;

export const UNCHECKED_QUERY = `${PREFIX}SELECT ?rule WHERE { ?u a rl:RuleWithoutCases ; rl:rule ?rule }`;

/** Labels of results by id, for the Awaiting tab's result half (the set itself is awaiting.rq's). */
export const RESULT_LABELS_QUERY = `${PREFIX}SELECT ?id ?label WHERE { ?r a rl:Result ; rl:id ?id ; rdfs:label ?label }`;

/** The Awaiting tab's claim half: claims without the owner's acceptance (decision 3, option c). */
export const AWAITING_CLAIMS_QUERY = `${PREFIX}SELECT ?id ?label WHERE {
  ?c a rl:Claim ; rl:id ?id ; rdfs:label ?label .
  FILTER NOT EXISTS { ?c rl:acceptedBy ?w }
}`;

export const CLAIMS_QUERY = `${PREFIX}SELECT ?id ?label ?accepted ?n ?k ?use ?res ?against ?rival WHERE {
  ?c a rl:Claim ; rl:id ?id ; rdfs:label ?label .
  OPTIONAL { ?c rl:acceptedBy ?w . BIND(true AS ?accepted) }
  OPTIONAL { ?c rl:supportResultCount ?n ; rl:supportSourceCount ?k }
  OPTIONAL { VALUES ?use { rl:confirmatorySupport rl:reanalysisSupport rl:exploratorySupport }
             ?c ?use ?r . ?r rl:id ?res }
  OPTIONAL { ?c rl:contradictedBy ?x . ?x rl:id ?against }
  OPTIONAL { ?c rl:rival ?y . ?y rl:id ?rival }
}`;

export const DECISIONS_QUERY = `${PREFIX}SELECT ?id ?effect ?words ?on ?session WHERE {
  ?w a rl:AuthorWord ; rl:id ?id .
  VALUES ?effect { rl:Opening rl:Signature rl:Acceptance rl:Rejection }
  ?w a ?effect .
  OPTIONAL { ?w rl:words ?words } OPTIONAL { ?w rl:onDate ?on } OPTIONAL { ?w rl:session ?session }
}`;

export interface RuleFailureRow { rule: string; severity: string; message: string; plain?: string; id?: string; label?: string }
export interface AwaitingRow { kind: 'result' | 'claim'; id: string; label: string }
export interface ClaimUse { result: string; use: 'confirmatory' | 'reanalysis' | 'exploratory' }
export interface ClaimRow {
  id: string; label: string; accepted: boolean; results?: number; sources?: number;
  uses: ClaimUse[]; contradictedBy: string[]; rivals: string[];
}
export interface DecisionRow { id: string; effect: string; words?: string; on?: string; session?: string }

type Plain = Record<string, string>;
export function plainRows(raw: string): Plain[] {
  return parseRows(raw).map((r) => Object.fromEntries(Object.entries(r).map(([k, t]) => [k, t.value])));
}

const local = (iri: string) => iri.slice(iri.lastIndexOf('#') + 1);

/** Violations first, then warnings, then information; within a severity by rule and record. */
export function buildRules(rows: Plain[]): RuleFailureRow[] {
  const order: Record<string, number> = { Violation: 0, Warning: 1, Info: 2 };
  const seen = new Set<string>();
  const out: RuleFailureRow[] = [];
  for (const r of rows) {
    const key = `${r.rule}|${r.id}|${r.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ rule: r.rule, severity: r.severity, message: r.message, plain: r.plain, id: r.id, label: r.label });
  }
  return out.sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3)
    || a.rule.localeCompare(b.rule) || (a.id ?? '').localeCompare(b.id ?? ''));
}

/** What a Rules row says: the method's plain sentence, else the English message without its code. */
export function ruleText(r: RuleFailureRow): string {
  return r.plain ?? r.message.replace(/^\w+: /, '');
}

/**
 * The name of the record a finding is about, without kind, id, role or aliases, cut to `max` like a
 * card (research-view.ts cardText). Empty when the finding names no record or the record has no
 * label: the row then shows only the sentence, and its id stays behind the detail toggle.
 */
export function ruleRecord(r: RuleFailureRow, max = 40): string {
  if (!r.label) return '';
  const name = cleanLabel(r.label).replace(/\s*\[[^\]]*\]\s*$/, '').trim();
  return name.length > max ? `${name.slice(0, max - 1).trimEnd()}…` : name;
}

/**
 * The Awaiting tab's rows: results from `resultIds` (awaitingSet().ids), named from `labelRows`
 * ({id, label}); claims from AWAITING_CLAIMS_QUERY's rows. A waiting result with no label is still
 * listed, under its id, rather than dropped.
 */
export function buildAwaiting(resultIds: Set<string>, labelRows: Plain[], claimRows: Plain[]): AwaitingRow[] {
  const labels = new Map(labelRows.map((r) => [r.id, r.label]));
  const results = [...resultIds].map((id) => ({ kind: 'result' as const, id, label: labels.get(id) ?? id }));
  const claims = claimRows.map((r) => ({ kind: 'claim' as const, id: r.id, label: r.label }));
  return [...results, ...claims].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}

/** One row per claim, its uses grouped; the query returns one row per combination. */
export function buildClaims(rows: Plain[]): ClaimRow[] {
  const by = new Map<string, ClaimRow>();
  for (const r of rows) {
    let c = by.get(r.id);
    if (!c) {
      c = { id: r.id, label: r.label, accepted: false, uses: [], contradictedBy: [], rivals: [] };
      by.set(r.id, c);
    }
    if (r.accepted) c.accepted = true;
    if (r.n) c.results = Number(r.n);
    if (r.k) c.sources = Number(r.k);
    if (r.use && r.res) {
      const use = local(r.use).replace('Support', '') as ClaimUse['use'];
      if (!c.uses.some((u) => u.result === r.res && u.use === use)) c.uses.push({ result: r.res, use });
    }
    if (r.against && !c.contradictedBy.includes(r.against)) c.contradictedBy.push(r.against);
    if (r.rival && !c.rivals.includes(r.rival)) c.rivals.push(r.rival);
  }
  for (const c of by.values()) c.uses.sort((a, b) => a.use.localeCompare(b.use) || a.result.localeCompare(b.result));
  return [...by.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Newest first; a word without a date sorts last rather than being given one. */
export function buildDecisions(rows: Plain[]): DecisionRow[] {
  return rows
    .map((r) => ({ id: r.id, effect: local(r.effect).toLowerCase(), words: r.words, on: r.on, session: r.session }))
    .sort((a, b) => (b.on ?? '').localeCompare(a.on ?? '') || a.id.localeCompare(b.id));
}

/** research_graph.py labels a record "Kind ID: text (aliases: ...)"; the panels show the text. */
export function cleanLabel(label: string): string {
  return label.replace(/^[A-Z][a-z]+ \S+: /, '').replace(/\s*\(aliases: [^)]*\)$/, '');
}
