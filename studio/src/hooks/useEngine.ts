import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import * as mcp from '../lib/mcp-client';
import { notifyGraphChanged } from '../lib/graph-refresh';

type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

interface EngineStore {
  status: ConnectionStatus;
  stats: { triples: number; classes: number; properties: number; individuals: number } | null;
  error: string | null;
  connect: () => Promise<void>;
  refreshStats: () => Promise<void>;
}

export const useEngine = create<EngineStore>((set, get) => ({
  status: 'disconnected',
  stats: null,
  error: null,

  connect: async () => {
    set({ status: 'connecting', error: null });

    for (let i = 0; i < 10; i++) {
      try {
        // Use REST API for connectivity check, no MCP session needed
        const stats = await mcp.getStats();
        if (stats) {
          set({ status: 'connected' });
          // Also init MCP session for write operations
          mcp.initialize().catch(() => {/* MCP writes degrade gracefully */});
          // Load persisted graph from file, but only into an EMPTY engine (local change,
          // 2026-11-29). /api/load adds to the store, and the app may attach to an engine that
          // already holds a graph someone loaded on purpose (engine.rs attaches to a listening
          // engine; research_graph.py view keeps a research project live in it): adding the app's
          // last auto-save on top mixed a stale copy of the research into the live one. An engine
          // the app just spawned is empty, so the restore still runs where it was meant to.
          if (stats.triples === 0) await mcp.loadGraphFromFile();
          await get().refreshStats();
          // Tell every mounted graph view to re-read the store
          setTimeout(notifyGraphChanged, 300);
          watchStore();
          return;
        }
      } catch {
        // Engine not ready yet
      }
      await new Promise(r => setTimeout(r, 1000));
    }

    set({ status: 'error', error: 'Could not connect to engine after 10 attempts' });
  },

  refreshStats: async () => {
    try {
      const stats = await mcp.getStats();
      set({ stats });
    } catch (e) {
      console.error('Failed to refresh stats:', e);
    }
  },
}));

// Listen for engine lifecycle events from Tauri
listen('engine-ready', () => {
  useEngine.getState().connect();
});

listen('engine-stopped', () => {
  useEngine.setState({ status: 'disconnected', error: 'Engine stopped' });
});

/**
 * Redraw when the store changes from OUTSIDE the app (local change, 2026-11-29, step 5 of the
 * owner's five): a research project reloaded into the engine by watch-and-run.sh, a script, or
 * another client. The app's own edits already notify; nothing told it about anyone else's.
 *
 * Polls the engine's counts every few seconds and notifies on any change. Counts can in principle
 * stay equal across a change of the same size, a miss the next real change corrects; a content
 * hash would need a new engine endpoint, which this fork does not add. A failed poll is logged
 * every time, never swallowed, and the poll goes on; the engine's own stop event sets the status.
 */
const WATCH_MS = 3000;
let watching: ReturnType<typeof setInterval> | null = null;

function watchStore() {
  if (watching) return;
  watching = setInterval(async () => {
    if (useEngine.getState().status !== 'connected') return;
    try {
      const now = await mcp.getStats();
      const before = useEngine.getState().stats;
      const sig = (x: typeof before) => (x ? `${x.triples}/${x.classes}/${x.properties}/${x.individuals}` : '');
      if (now && sig(now) !== sig(before)) {
        useEngine.setState({ stats: now });
        notifyGraphChanged();
      }
    } catch (e) {
      console.error('Store watch: could not read the engine counts:', e);
    }
  }, WATCH_MS);
}

