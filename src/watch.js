// Rows invalidate a snapshot; they never authorize a wake. Fence every graph
// read, including the initial silent baseline, before publishing its diff.
export function createWatch(epic, source, publish) {
  const lifetime = new AbortController();
  const state = { epic, phase: "starting", cursor: null };
  let previous, timer, pending;

  async function observe(signal) {
    let next = await source.drain(state.cursor ?? 0, signal);
    if (previous && !next.gap && next.cursor === state.cursor) return;
    for (;;) {
      if (next.gap) previous = undefined;
      const graph = await source.graph(signal);
      const fence = await source.drain(next.cursor, signal);
      signal.throwIfAborted();
      if (!fence.gap && fence.cursor === next.cursor) {
        for (const [bead, now] of graph) {
          if (previous && now && previous.get(bead) !== now) publish(bead, now);
        }
        previous = graph;
        state.cursor = next.cursor;
        return;
      }
      next = fence;
    }
  }

  async function poll(signal, initial) {
    try {
      if (initial) await source.check(signal);
      await observe(signal);
      signal.throwIfAborted();
      state.phase = "watching";
      timer = setTimeout(() => {
        pending = poll(lifetime.signal, false);
      }, 1000);
      timer.unref();
    } catch (error) {
      if (!lifetime.signal.aborted)
        Object.assign(state, { phase: "held", error: error.message });
    }
  }

  return {
    status: () => ({ ...state }),
    start(signal) {
      pending = poll(
        signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal,
        true,
      );
      return pending;
    },
    async stop() {
      clearTimeout(timer);
      lifetime.abort();
      await pending;
    },
  };
}
