import { useCallback, useEffect, useState } from 'react';
import * as mcp from '../lib/mcp-client';
import { onGraphChanged } from '../lib/graph-refresh';
import {
  AWAITING_QUERY, buildAwaiting, buildClaims, buildDecisions, buildRules, cleanLabel, CLAIMS_QUERY,
  DECISIONS_QUERY, plainRows, RULES_QUERY, UNCHECKED_QUERY,
  type AwaitingRow, type ClaimRow, type DecisionRow, type RuleFailureRow,
} from '../lib/research-panels';

/**
 * The sidebar on a research graph (2026-11-30, owner's option a): rules, what awaits him, claims
 * with how their evidence is counted, and his decisions. Data and reasons: lib/research-panels.ts.
 * Reloads whenever the graph changes (the live research loop replaces the store), like the views.
 */
type Tab = 'rules' | 'awaiting' | 'claims';

const SEVERITY_COLOR: Record<string, string> = { Violation: '#ef4444', Warning: '#f59e0b', Info: '#94a3b8' };
const USE_COLOR: Record<string, string> = { confirmatory: '#34d399', reanalysis: '#facc15', exploratory: '#94a3b8' };

export function ResearchPanels() {
  const [tab, setTab] = useState<Tab>('rules');
  const [rules, setRules] = useState<RuleFailureRow[]>([]);
  const [unchecked, setUnchecked] = useState<string[]>([]);
  const [awaiting, setAwaiting] = useState<AwaitingRow[]>([]);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [decisions, setDecisions] = useState<DecisionRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, u, a, c, d] = await Promise.all(
        [RULES_QUERY, UNCHECKED_QUERY, AWAITING_QUERY, CLAIMS_QUERY, DECISIONS_QUERY].map((q) => mcp.sparqlQuery(q)),
      );
      setRules(buildRules(plainRows(r)));
      setUnchecked(plainRows(u).map((x) => x.rule).sort());
      setAwaiting(buildAwaiting(plainRows(a)));
      setClaims(buildClaims(plainRows(c)));
      setDecisions(buildDecisions(plainRows(d)));
      setError(null);
    } catch (e) {
      // Shown, never swallowed: an empty panel must mean "nothing there", not "could not ask".
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
    return onGraphChanged(() => { load(); });
  }, [load]);

  const count: Record<Tab, number> = { rules: rules.filter((r) => r.severity !== 'Info').length, awaiting: awaiting.length, claims: claims.length };
  const muted = { color: 'var(--text-secondary)' };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex border-b text-xs shrink-0" style={{ borderColor: 'var(--border)' }}>
        {(['rules', 'awaiting', 'claims'] as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className="flex-1 px-2 py-2 capitalize"
            style={{ background: tab === t ? 'var(--bg-panel)' : 'transparent', color: tab === t ? 'var(--accent)' : 'var(--text-secondary)' }}>
            {t} <span style={muted}>{count[t]}</span>
          </button>
        ))}
      </div>
      {error && <div className="text-xs p-2" style={{ color: 'var(--error)', background: 'var(--bg-panel)' }}>{error}</div>}

      <div className="flex-1 overflow-y-auto text-xs">
        {tab === 'rules' && (
          <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {rules.length === 0 && <li className="p-3" style={muted}>No rule failures in this graph.</li>}
            {rules.map((r, i) => (
              <li key={i} className="p-3" style={{ borderColor: 'var(--border)' }}>
                <div className="flex gap-2 items-baseline">
                  <span className="font-mono font-semibold" style={{ color: SEVERITY_COLOR[r.severity] ?? '#94a3b8' }}>{r.rule}</span>
                  <span className="font-mono break-all" style={{ color: 'var(--text-primary)' }}>{r.id ?? ''}</span>
                </div>
                <div className="mt-0.5" style={muted}>{r.message.replace(/^\w+: /, '')}</div>
              </li>
            ))}
            {unchecked.length > 0 && (
              <li className="p-3" style={muted}>Nothing to check in this graph (not passed): {unchecked.join(', ')}</li>
            )}
          </ul>
        )}

        {tab === 'awaiting' && (
          <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {awaiting.length === 0 && <li className="p-3" style={muted}>Nothing awaits your word.</li>}
            {awaiting.map((a) => (
              <li key={a.kind + a.id} className="p-3" style={{ borderColor: 'var(--border)' }}>
                <div className="font-mono" style={{ color: 'var(--text-primary)' }}>{a.id}</div>
                <div className="mt-0.5" style={muted}>
                  {a.kind === 'result' ? 'result awaiting your verdict' : 'claim awaiting your acceptance'} · {cleanLabel(a.label)}
                </div>
              </li>
            ))}
          </ul>
        )}

        {tab === 'claims' && (
          <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {claims.length === 0 && <li className="p-3" style={muted}>No claims in this graph.</li>}
            {claims.map((c) => (
              <li key={c.id} className="p-3 space-y-1" style={{ borderColor: 'var(--border)' }}>
                <div className="flex gap-2 items-baseline">
                  <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>{c.id}</span>
                  <span style={{ color: c.accepted ? '#34d399' : '#f59e0b' }}>{c.accepted ? 'accepted' : 'awaiting you'}</span>
                </div>
                <div style={muted}>{cleanLabel(c.label)}</div>
                {c.results !== undefined && (
                  <div style={muted}>
                    {c.results} result{c.results === 1 ? '' : 's'}, {c.sources} independent source{c.sources === 1 ? '' : 's'}
                  </div>
                )}
                {c.uses.map((u) => (
                  <div key={u.result + u.use} className="font-mono">
                    <span style={{ color: USE_COLOR[u.use] }}>{u.use}</span> <span style={{ color: 'var(--text-primary)' }}>{u.result}</span>
                  </div>
                ))}
                {c.contradictedBy.length > 0 && <div style={{ color: '#ef4444' }}>contradicted by {c.contradictedBy.join(', ')}</div>}
                {c.rivals.length > 0 && <div style={muted}>rival: {c.rivals.join(', ')}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="h-64 border-t overflow-y-auto text-xs shrink-0" style={{ borderColor: 'var(--border)' }}>
        <div className="px-3 pt-3 pb-1 font-semibold tracking-wide" style={muted}>DECISIONS {decisions.length}</div>
        {decisions.length === 0 && <div className="px-3" style={muted}>No words of yours in this graph.</div>}
        <ul>
          {decisions.map((d) => (
            <li key={d.id} className="px-3 py-1.5">
              <span className="font-mono" style={muted}>{d.on ?? 'undated'}</span>{' '}
              <span style={{ color: 'var(--accent)' }}>{d.effect}</span>{' '}
              <span style={{ color: 'var(--text-primary)' }}>“{d.words ?? ''}”</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
