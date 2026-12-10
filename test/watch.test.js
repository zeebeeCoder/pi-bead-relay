import test from "node:test";
import assert from "node:assert/strict";
import relay from "../src/index.js";
import { createWatch } from "../src/watch.js";

test("managed workers register no coordinator tools, commands or watcher", () => {
  const old = process.env.PI_SUBAGENT_RUN_DIR;
  try {
    process.env.PI_SUBAGENT_RUN_DIR = "/unused/worker";
    relay({}); // Any registration or attempt at I/O would fail.
  } finally {
    if (old === undefined) delete process.env.PI_SUBAGENT_RUN_DIR;
    else process.env.PI_SUBAGENT_RUN_DIR = old;
  }
});

test("a write racing a graph read discards that snapshot; a retention gap rebaselines silently", async (t) => {
  const scenario = [
    // baseline: an edit races the graph; never notify for ready-at-start
    [1, [["child", "ready"]]],
    [2, [["child", "blocked"]]],
    [2],
    // poll: a transient ready state disappears before the fence
    [3, [["child", "ready"]]],
    [4, [["child", "blocked"]]],
    [4],
    // retention: no trusted before-image
    [20, [["child", "ready"]], true],
    [20],
    // a stable, subsequent edit touching two children in one snapshot
    [
      21,
      [
        ["child", "closed"],
        ["next", "ready"],
      ],
    ],
    [21],
  ];
  let row,
    done = Promise.withResolvers();
  const batches = [];
  const source = {
    check() {},
    drain() {
      row = scenario.shift();
      assert.ok(row, "extra journal read");
      return { cursor: row[0], gap: row[2] };
    },
    graph() {
      assert.ok(row[1], "unexpected graph read");
      return new Map(row[1]);
    },
  };
  const w = createWatch("epic", source, (changes) => {
    batches.push(changes);
    if (!scenario.length) done.resolve();
  });
  const timeout = setTimeout(
    () => done.reject(Error(JSON.stringify(w.status()))),
    10000,
  );
  t.after(async () => {
    clearTimeout(timeout);
    await w.stop();
  });
  await w.start();
  assert.deepEqual(w.status(), { phase: "watching", epic: "epic", cursor: 2 });
  await done.promise;
  assert.deepEqual(batches, [
    [
      { bead: "child", reason: "closed" },
      { bead: "next", reason: "ready" },
    ],
  ]);
  assert.equal(w.status().cursor, 21);
});

test("a failed initial relay_watch clears state so retrying works without relay_stop", async () => {
  const tools = {},
    events = {};
  let journalEnabled = false;
  const api = {
    on: (name, fn) => (events[name] = fn),
    registerTool: (tool) => (tools[tool.name] = tool),
    registerCommand() {},
    sendMessage() {},
    async exec(_bin, argv) {
      if (argv[2] === "config") {
        return {
          code: 0,
          stdout: JSON.stringify({ value: journalEnabled ? "true" : "false" }),
        };
      }
      if (argv[2] === "events") return { code: 0, stdout: "" };
      if (argv[2] === "show")
        return {
          code: 0,
          stdout: JSON.stringify([
            { id: "ep-1", issue_type: "epic", status: "open" },
          ]),
        };
      return { code: 0, stdout: "[]" };
    },
  };
  const old = process.env.PI_SUBAGENT_RUN_DIR;
  try {
    delete process.env.PI_SUBAGENT_RUN_DIR;
    relay(api);
  } finally {
    if (old !== undefined) process.env.PI_SUBAGENT_RUN_DIR = old;
  }
  const ctx = { cwd: "/tmp" };
  try {
    const failed = await tools.relay_watch.execute(
      "c1",
      { epic: "ep-1" },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(failed.isError, true);
    assert.equal(failed.details.phase, "held");
    assert.match(failed.details.error, /events-journal/);
    const afterFail = await tools.relay_status.execute(
      "c2",
      {},
      undefined,
      undefined,
      ctx,
    );
    assert.deepEqual(afterFail.details, { phase: "stopped" });
    journalEnabled = true;
    const retried = await tools.relay_watch.execute(
      "c3",
      { epic: "ep-1" },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(retried.isError, false);
    assert.equal(retried.details.phase, "watching");
  } finally {
    await events.session_shutdown?.();
  }
});
