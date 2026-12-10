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
    [1, "ready"],
    [2, "blocked"],
    [2],
    // poll: a transient ready state disappears before the fence
    [3, "ready"],
    [4, "blocked"],
    [4],
    // retention: no trusted before-image
    [20, "ready", true],
    [20],
    // a stable, subsequent edit
    [21, "blocked"],
    [21],
  ];
  let row,
    done = Promise.withResolvers();
  const messages = [];
  const source = {
    check() {},
    drain() {
      row = scenario.shift();
      assert.ok(row, "extra journal read");
      return { cursor: row[0], gap: row[2] };
    },
    graph() {
      assert.ok(row[1], "unexpected graph read");
      return new Map([["child", row[1]]]);
    },
  };
  const w = createWatch("epic", source, (bead, state) => {
    messages.push([bead, state]);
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
  assert.deepEqual(messages, [["child", "blocked"]]);
  assert.equal(w.status().cursor, 21);
});
