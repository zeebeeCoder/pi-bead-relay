const PAGE = 64;

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("Invalid Beads JSON"); // Parse errors may quote a journal payload.
  }
}

export function watchSource(pi, cwd, epic) {
  async function run(signal, ...args) {
    signal.throwIfAborted();
    const result = await pi.exec(
      "bd",
      ["--sandbox", "--readonly", ...args, "--json"],
      { cwd, signal, timeout: 10000 },
    );
    signal.throwIfAborted();
    if (result.killed || result.truncated)
      throw Error(`Incomplete bd ${args[0]} read`);
    return result;
  }

  async function json(signal, ...args) {
    const { code, stdout } = await run(signal, ...args);
    if (code !== 0) throw Error(`bd ${args[0]} failed`);
    return parse(stdout);
  }

  return {
    async check(signal) {
      if (
        (await json(signal, "config", "get", "events-journal")).value !== "true"
      )
        throw Error("Enable events-journal in this workspace before watching");
    },
    async drain(cursor, signal) {
      for (;;) {
        const { code, stdout } = await run(
          signal,
          "events",
          "tail",
          "--since",
          String(cursor),
          "--limit",
          String(PAGE),
        );
        if (code !== 0) {
          const gap = parse(stdout || "null");
          if (
            gap?.code === "events_journal_truncated" &&
            gap.since === cursor &&
            Number.isSafeInteger(gap.head) &&
            gap.head >= cursor
          )
            return { cursor: gap.head, gap: true };
          throw Error("bd events tail failed");
        }
        const lines = stdout.trim().split("\n").filter(Boolean);
        const start = cursor;
        for (const line of lines) {
          const { seq } = parse(line);
          if (!Number.isSafeInteger(seq)) throw Error("Invalid journal cursor");
          if (seq <= cursor) continue;
          if (seq !== cursor + 1) throw Error("Noncontiguous journal");
          cursor = seq;
        }
        if (lines.length < PAGE || cursor === start) return { cursor };
      }
    },
    async graph(signal) {
      // Sequential reads release the embedded DB between commands. ready/blocked
      // can include deeper descendants; list --parent supplies direct membership.
      const [root] = await json(signal, "show", "--brief-deps", "--id=" + epic);
      if (root?.id !== epic || root.issue_type !== "epic")
        throw Error("Expected an existing epic");
      const parent = ["--parent", epic];
      const brief = [...parent, "--brief", "--limit", "0"];
      const children = await json(signal, "list", "--all", ...brief);
      const ready = new Set(
        (await json(signal, "ready", ...brief)).map((i) => i.id),
      );
      const blocked = new Set(
        (await json(signal, "blocked", ...parent)).map((i) => i.id),
      );
      const states = new Map([
        [epic, root.status === "blocked" ? "blocked" : null],
      ]);
      for (const child of children) {
        if (child.parent !== epic) continue;
        const readyNow = !blocked.has(child.id) && ready.has(child.id);
        states.set(
          child.id,
          child.status === "blocked"
            ? "blocked"
            : child.status === "closed"
              ? "closed"
              : readyNow
                ? "ready"
                : null,
        );
      }
      return states;
    },
  };
}
