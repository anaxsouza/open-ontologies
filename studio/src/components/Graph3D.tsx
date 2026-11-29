import { useEffect, useMemo, useRef, useState } from 'react';
import ForceGraph3D from 'react-force-graph-3d';
import * as THREE from 'three';
import type { GraphView, Warrant } from '../lib/demo-source';
import { kindColor, kindLabel, KIND_COLOR, STATE_COLOR, STATE_LABEL } from '../lib/research-view';
import { emptyGraphText, legendParts, type GraphOrigin } from '../lib/graph-legend';
import {
  componentCentres, short, toGraphData, warrantCounts,
  type GLink, type GNode, type NodeRole, type SimNode,
} from '../lib/graph3d-model';

/**
 * 3D view of the knowledge graph: classes as nodes, subclass edges as links,
 * coloured by what is known about each edge.
 *
 * The colours are the point, not decoration. Grey is what a person asserted.
 * Green is what the engine derived AND the Lean checker accepted. Red is a
 * derivation the checker refused: `oo-cert` exited 1 and named the rule. So
 * red here is a checkable fact rather than a heuristic warning or a confidence
 * score, which is why it is allowed to be this loud.
 *
 * The graph also carries the verification layer itself as nodes, because a
 * reader should be able to see who judged what. Those links are drawn only
 * where they are true of the run on screen: the certificate goes to Lean and
 * to Isabelle, which read the same bytes, while the first-order family reads a
 * different artefact entirely and never sees this graph.
 *
 * Both the warrants and the verification layer belong to the replay
 * demonstration. In live mode every node is a class, whatever it is called,
 * and the legend drops its proof-carrying parts unless an edge carries a
 * warrant (graph3d-model.ts and graph-legend.ts, #424).
 *
 * This used to issue its own SPARQL straight at the engine, which made it
 * unusable in the replay build. It takes `graph` as a prop instead, behind the
 * same DemoSource interface the replay build satisfies from committed
 * artifacts.
 */

const NODE_COLOR = '#7dd3fc';
/** The verification layer, drawn hotter than the ontology it judges. */
const TOOL_COLOR = '#f0abfc';
/** The kernel that decides. Brighter and larger than anything it judges. */
const LEAN_COLOR = '#34d399';

/** Colour and size by what a node is (graph3d-model.ts), never by its name (#424). */
const ROLE_COLOR: Record<NodeRole, string> = { kernel: LEAN_COLOR, tool: TOOL_COLOR, class: NODE_COLOR };
const ROLE_VAL: Record<NodeRole, number> = { kernel: 22, tool: 9, class: 2.2 };

/** The library's default: a node's sphere radius is cbrt(val) * NODE_REL_SIZE. */
const NODE_REL_SIZE = 4;

/**
 * The value a node is sized by. A research record grows with the links that touch it (step 4,
 * 2026-11-29), so the records the research hangs on stand out; the sphere's radius goes with the
 * cube root of this value, so a hub reads as larger without swamping its neighbours.
 */
function valOf(g: GNode): number {
  return g.degree !== undefined ? 2 + 2 * g.degree : ROLE_VAL[g.role];
}

/**
 * The research structure, whose records keep their name in view (step 4): the question, its sides
 * and the fronts. The rest keeps its name on hover, as before: at 59 records, naming every one
 * buries the picture. The name shown is the record's id (F-vision), the full label stays on hover.
 */
const NAMED_KINDS = new Set(['question', 'side', 'front']);

function shortName(g: GNode): string {
  const m = /^\S+\s+\S+\s+([^:\s]+)/.exec(g.name);
  return m ? m[1] : g.name;
}

const textMaterials = new Map<string, THREE.SpriteMaterial>();
function textSprite(text: string, color: string): THREE.Sprite {
  const key = `${color}\n${text}`;
  let m = textMaterials.get(key);
  const font = 28;
  const c = document.createElement('canvas');
  const ctx0 = c.getContext('2d');
  if (!ctx0) throw new Error('Graph3D: no 2D canvas context for a label');
  ctx0.font = `600 ${font}px ui-monospace, monospace`;
  const w = Math.ceil(ctx0.measureText(text).width) + 16;
  if (!m) {
    c.width = w;
    c.height = font + 12;
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.font = `600 ${font}px ui-monospace, monospace`;
    ctx.fillStyle = 'rgba(2,6,23,.75)';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 8, c.height / 2);
    m = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
    textMaterials.set(key, m);
  }
  const sprite = new THREE.Sprite(m);
  const h = 4.2;
  sprite.scale.set((h * w) / (font + 12), h, 1);
  return sprite;
}

/** What is drawn beside a node's sphere: its state ring and, for the structure, its name. */
function extras(g: GNode): THREE.Object3D | undefined {
  const r = Math.cbrt(valOf(g)) * NODE_REL_SIZE;
  const group = new THREE.Group();
  if (g.state === 'awaiting' || g.state === 'rejected') group.add(ringSprite(STATE_COLOR[g.state], r));
  if (g.kind && NAMED_KINDS.has(g.kind)) {
    const t = textSprite(shortName(g), kindColor(g.kind));
    t.position.set(0, r + 4, 0);
    group.add(t);
  }
  return group.children.length ? group : undefined;
}

/**
 * A ring around a research record that needs the owner (step 3, 2026-11-29): amber while it
 * awaits his verdict, red once rejected; accepted records carry none. A sprite, so it faces the
 * camera from every angle; one material per colour, shared by every ring of that colour.
 */
const ringMaterials = new Map<string, THREE.SpriteMaterial>();
function ringSprite(color: string, radius: number): THREE.Sprite {
  let m = ringMaterials.get(color);
  if (!m) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Graph3D: no 2D canvas context for the state ring');
    ctx.strokeStyle = color;
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(64, 64, 52, 0, Math.PI * 2);
    ctx.stroke();
    m = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
    ringMaterials.set(color, m);
  }
  const sprite = new THREE.Sprite(m);
  const d = radius * 2 * 1.9;
  sprite.scale.set(d, d, 1);
  return sprite;
}

const LINK_COLOR: Record<Warrant, string> = {
  asserted: '#475569',
  certified: '#34d399',
  rejected: '#fb3b53',
};
/** A named research relation: a little brighter than an unnamed hierarchy edge. */
const RELATION_COLOR = '#64748b';
const LINK_WIDTH: Record<Warrant, number> = { asserted: 0.5, certified: 0.9, rejected: 2.4 };

export function Graph3D({ graph, origin, onNodeSelect }: {
  graph: GraphView;
  /**
   * Where `graph` came from, so the legend names that file rather than the
   * replay demo's. Required, so neither build can fall back to the other's
   * text by omission.
   */
  origin: GraphOrigin;
  onNodeSelect: (n: { id: string; label: string; uri: string } | null) => void;
}) {
  // Live redraws (step 5, 2026-11-29): when the graph is reloaded, every node that was already on
  // screen starts where it last settled, so a change moves only what changed instead of throwing
  // the whole layout again. Memoised on the graph, so an unrelated re-render does not rebuild it.
  const placed = useRef(new Map<string, { x: number; y: number; z: number }>());
  const data = useMemo(() => {
    const d = toGraphData(graph, origin);
    for (const n of d.nodes as SimNode[]) {
      const p = placed.current.get(n.id);
      if (p && n.fx === undefined) Object.assign(n, p);
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, origin.kind]);
  const fgRef = useRef<{
    d3Force: (
      name: string,
      force?: (alpha: number) => void,
    ) => { distance?: (d: (l: GLink) => number) => void; strength?: (v: number) => void } | undefined;
    zoomToFit: (ms: number, px: number) => void;
  } | null>(null);
  const framed = useRef(false);

  useEffect(() => {
    const fg = fgRef.current;
    if (!fg || data.nodes.length === 0) return;
    // Frame the camera on the first layout only; a live reload keeps the owner's view (step 5).
    if (placed.current.size === 0) framed.current = false;
    fg.d3Force('link')?.distance?.(() => 30);
    fg.d3Force('charge')?.strength?.(-120);

    // Each piece of the ontology is pulled towards its own centre.
    //
    // Without this the simulation has nothing to hold the pieces apart: a
    // disconnected node feels only repulsion, so the small ones drift until
    // they meet the pinned pipeline and sit on top of it. One force, one term
    // per node, and the pinned nodes are skipped because d3 ignores velocity
    // on a node that has fx/fy/fz anyway.
    const centres = componentCentres(
      data.nodes.reduce((m, n) => Math.max(m, (n.comp ?? -1) + 1), 0),
    );
    fg.d3Force('cluster', (alpha: number) => {
      for (const n of data.nodes as SimNode[]) {
        if (n.comp === undefined || n.fx !== undefined) continue;
        const c = centres[n.comp];
        if (!c) continue;
        n.vx = (n.vx ?? 0) + (c[0] - (n.x ?? 0)) * alpha * 0.22;
        n.vy = (n.vy ?? 0) + (c[1] - (n.y ?? 0)) * alpha * 0.22;
        n.vz = (n.vz ?? 0) + (c[2] - (n.z ?? 0)) * alpha * 0.22;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph]);

  const holder = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={holder} className="absolute inset-0" style={{ background: '#020617' }}>
      {data.nodes.length === 0 ? (
        <div className="h-full flex items-center justify-center text-sm" style={{ color: '#6c7086' }}>
          {emptyGraphText(origin)}
        </div>
      ) : (
        <>
          <ForceGraph3D
            ref={fgRef as never}
            onEngineStop={() => {
              // Frame AFTER the layout settles, and then once more a beat
              // later: the first call can land while nodes are still moving,
              // which leaves the camera inside the graph. Observed doing
              // exactly that at 152 nodes.
              for (const n of data.nodes as SimNode[]) {
                if (n.x !== undefined && n.y !== undefined && n.z !== undefined) {
                  placed.current.set(n.id, { x: n.x, y: n.y, z: n.z });
                }
              }
              if (!framed.current) {
                framed.current = true;
                fgRef.current?.zoomToFit(700, 60);
                setTimeout(() => fgRef.current?.zoomToFit(500, 60), 900);
              }
            }}
            cooldownTicks={260}
            width={size.w}
            height={size.h}
            graphData={data}
            backgroundColor="#020617"
            showNavInfo={false}
            nodeLabel={(n) => `<div style="font-family:ui-monospace,monospace;font-size:12px;color:#e0f2fe;background:rgba(2,6,23,.92);padding:3px 7px;border:1px solid #334155;border-radius:4px">${(n as GNode).name}</div>`}
            nodeColor={(n) => {
              const g = n as GNode;
              return g.kind ? kindColor(g.kind) : ROLE_COLOR[g.role];
            }}
            nodeVal={(n) => valOf(n as GNode)}
            nodeRelSize={NODE_REL_SIZE}
            nodeThreeObjectExtend
            nodeThreeObject={(n) => extras(n as GNode) as never}
            nodeOpacity={0.95}
            nodeResolution={16}
            // A research relation names itself on hover (2026-11-29); other links carry no name.
            linkLabel={(l) => ((l as GLink).label
              ? `<div style="font-family:ui-monospace,monospace;font-size:11px;color:#cbd5e1;background:rgba(2,6,23,.92);padding:2px 6px;border:1px solid #334155;border-radius:4px">${(l as GLink).label}</div>`
              : '')}
            linkColor={(l) => ((l as GLink).label ? RELATION_COLOR : LINK_COLOR[(l as GLink).warrant])}
            linkOpacity={0.95}
            linkWidth={(l) => LINK_WIDTH[(l as GLink).warrant]}
            linkDirectionalParticles={(l) => ((l as GLink).warrant === 'rejected' ? 6
              : (l as GLink).warrant === 'certified' ? 1 : 0)}
            linkDirectionalParticleWidth={1.6}
            linkDirectionalParticleSpeed={0.006}
            linkDirectionalParticleColor={(l) => LINK_COLOR[(l as GLink).warrant]}
            onNodeClick={(n) => {
              const g = n as GNode;
              onNodeSelect({ id: short(g.id), label: g.name, uri: g.id });
            }}
          />
          <Legend counts={warrantCounts(data.nodes, data.links)} links={data.links} origin={origin} />
          <KindLegend nodes={data.nodes} />
        </>
      )}
    </div>
  );
}

/**
 * A heads-up panel rather than a bare key. A reader arriving at a dense graph
 * needs three things before the colours mean anything: what was read, who
 * judged it, and what the judgement was worth. Every number is counted from
 * the data on screen, never typed. The file and triple count come from
 * `origin`: the replay demo's own in replay, the loaded file's in live mode.
 */
function Legend({ counts, links, origin }: {
  counts: Record<Warrant, number>;
  links: GLink[];
  origin: GraphOrigin;
}) {
  // The ontology's own edges only: the verification layer's are drawn in the
  // same colours but are not what the rows describe (#425).
  const n = (w: Warrant) => counts[w];
  const parts = legendParts(origin, links.map((l) => l.warrant));
  return (
    <div
      className="absolute left-4 bottom-4 rounded-xl px-4 py-3 text-xs"
      style={{
        maxWidth: 560,
        background: 'linear-gradient(180deg, rgba(2,6,23,.95), rgba(8,15,40,.95))',
        border: '1px solid #1e3a5f',
        boxShadow: '0 0 30px rgba(52,211,153,.12), inset 0 0 40px rgba(14,165,233,.05)',
      }}
    >
      <div className="flex items-baseline gap-2 pb-2" style={{ borderBottom: '1px solid #1e3a5f' }}>
        <span style={{ color: parts.proof ? '#34d399' : NODE_COLOR, fontWeight: 800, letterSpacing: '.12em' }}>
          {parts.heading}
        </span>
        {parts.caption && <span style={{ color: '#64748b' }}>{parts.caption}</span>}
      </div>
      {parts.rows.map((r) => (
        <div key={r.w} className="flex items-center gap-2 pt-1.5">
          <span
            style={{
              width: 22, height: 3, display: 'inline-block',
              background: LINK_COLOR[r.w], boxShadow: `0 0 8px ${LINK_COLOR[r.w]}`,
            }}
          />
          <span style={{ color: LINK_COLOR[r.w], fontWeight: 700, letterSpacing: '.06em', width: 78 }}>
            {r.label}
          </span>
          <span style={{ color: '#e2e8f0', fontWeight: 700, width: 34, textAlign: 'right' }}>{n(r.w)}</span>
          <span style={{ color: '#94a3b8' }}>{r.means}</span>
        </div>
      ))}
      {parts.proof && (
        <div className="pt-2 mt-2" style={{ borderTop: '1px solid #1e3a5f', color: '#64748b', lineHeight: 1.55 }}>
          <span style={{ color: '#34d399', fontWeight: 700 }}>● Lean 4</span> decides.{' '}
          <span style={{ color: '#f0abfc' }}>● Isabelle/HOL</span> checks the same bytes independently.{' '}
          <span style={{ color: '#f0abfc' }}>● Vampire, E, Z3, Mace4</span> read a different artefact and
          their verdicts are oracle opinions, never certificates.
        </div>
      )}
    </div>
  );
}

/**
 * Key for the research record kinds, counted from the nodes on screen. Top left, because upstream's
 * edge legend holds the bottom left. Absent on a graph that is not a research graph.
 */
function KindLegend({ nodes }: { nodes: GNode[] }) {
  const count = new Map<string, number>();
  for (const n of nodes) if (n.kind) count.set(n.kind, (count.get(n.kind) ?? 0) + 1);
  const marked = (['awaiting', 'rejected'] as const)
    .map((st) => ({ st, n: nodes.filter((x) => x.state === st).length }))
    .filter((x) => x.n > 0);
  if (count.size === 0) return null;
  const known = Object.keys(KIND_COLOR);
  const order = [...known.filter((k) => count.has(k)), ...[...count.keys()].filter((k) => !known.includes(k)).sort()];
  return (
    <div
      className="absolute left-4 top-4 rounded-lg px-3 py-2 text-xs"
      style={{ background: 'rgba(2,6,23,.9)', border: '1px solid #1e293b', lineHeight: 1.7 }}
    >
      {order.map((k) => (
        <div key={k} className="flex items-center gap-2">
          <span style={{ width: 9, height: 9, borderRadius: 9, display: 'inline-block', background: kindColor(k) }} />
          <span style={{ color: '#cbd5e1', width: 130 }}>{kindLabel(k)}</span>
          <span style={{ color: '#64748b', textAlign: 'right', width: 24 }}>{count.get(k)}</span>
        </div>
      ))}
      {marked.map(({ st, n }) => (
        <div key={st} className="flex items-center gap-2" style={{ marginTop: 2 }}>
          <span style={{ width: 9, height: 9, borderRadius: 9, display: 'inline-block', border: `2px solid ${STATE_COLOR[st]}` }} />
          <span style={{ color: '#cbd5e1', width: 130 }}>{STATE_LABEL[st]}</span>
          <span style={{ color: '#64748b', textAlign: 'right', width: 24 }}>{n}</span>
        </div>
      ))}
    </div>
  );
}
