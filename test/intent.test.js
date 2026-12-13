import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { registerIntent } from "../src/intent.js";

const block = "block:11111111-1111-1111-1111-111111111111";

function setup(t, env = {}, name) {
  const saved = process.env;
  process.env = { PATH: saved.PATH, ...env };
  t.after(() => {
    process.env = saved;
  });
  let tool;
  const pi = {
    registerTool(def) {
      tool = def;
    },
    getSessionName: () => name,
    setSessionName: t.mock.fn((next) => {
      name = next;
    }),
    exec: t.mock.fn(),
  };
  registerIntent(pi);
  assert.equal(tool.name, "relay_set_intent");
  return {
    pi,
    tool,
    set: async (text, signal) =>
      (await tool.execute("id", { text }, signal)).details,
  };
}

test("mission persists via native Pi name without Rex and never replaces an existing name", async (t) => {
  const { pi, set } = setup(t);
  assert.deepEqual(await set("  Review UI  "), {
    session: "named",
    tab: "not in Rex",
  });
  assert.equal(pi.getSessionName(), "Review UI");
  assert.equal((await set("Review UI")).session, "unchanged");
  assert.equal((await set("Different")).session, "preserved");
  assert.equal(pi.setSessionName.mock.callCount(), 1);
  assert.equal(pi.exec.mock.callCount(), 0);
});

test("mission length uses the same 60-code-point limit in the schema and handler", async (t) => {
  const { pi, tool, set } = setup(t);
  const title = "🟢".repeat(60);
  assert.equal(tool.parameters.properties.text.maxLength, 60);
  await assert.rejects(set(title + "x"), /Mission/);
  await assert.rejects(set("Valid", AbortSignal.abort()), /abort/i);
  assert.equal(pi.setSessionName.mock.callCount(), 0);
  assert.equal(pi.exec.mock.callCount(), 0);
  await set(title);
  assert.equal(pi.getSessionName(), title);
});

test("skip remote endpoints or ambiguous caller IDs", async (t) => {
  const { pi, set } = setup(
    t,
    { REX_BLOCK: block, REX_SERVER: "ssh://other" },
    "My title",
  );
  assert.match((await set("Mission")).tab, /skipped/);
  process.env.REX_SERVER = "unix:///fixture.sock";
  process.env.REX_BLOCK = "focused";
  assert.match((await set("Mission")).tab, /skipped/);
  assert.equal(pi.exec.mock.callCount(), 0);
});

test("failed Rex confirmation keeps the Pi name and does not retry", async (t) => {
  const { pi, set } = setup(t, {
    REX_BLOCK: block,
    REX_SERVER: "unix:///fixture.sock",
  });
  pi.exec.mock.mockImplementation(() => {
    throw Error("timeout");
  });
  assert.deepEqual(await set("Mission"), {
    session: "named",
    tab: "unconfirmed: check Rex",
  });
  assert.equal(pi.getSessionName(), "Mission");
  assert.equal(pi.exec.mock.callCount(), 1);
});

test("only the caller's default Rex window can be named", async (t) => {
  const { pi, set } = setup(
    t,
    { REX_BLOCK: block, XDG_RUNTIME_DIR: "/local" },
    "Operator title",
  );
  const mission = `Review 'UI' $(echo x)`;
  pi.exec.mock.mockImplementation(() => ({
    code: 0,
    stdout: '{"tab":"named"}',
  }));
  assert.deepEqual(await set(mission), { session: "preserved", tab: "named" });
  assert.equal(pi.setSessionName.mock.callCount(), 0);
  assert.equal(pi.exec.mock.callCount(), 1);
  const [bin, argv] = pi.exec.mock.calls[0].arguments;
  assert.equal(bin, "rex");
  assert.deepEqual(argv.slice(0, 10), [
    "--autostart=false",
    "--timeout",
    "3s",
    "-S",
    "unix:///local/rex/server.sock",
    "do",
    "-s",
    block,
    "--json",
    "-e",
  ]);
  const [script, flag, json] = argv.slice(10);
  assert.ok(!script.includes(mission));
  assert.equal(flag, "--args");
  const args = JSON.parse(json);
  assert.deepEqual(args, { block, label: `◆ COORD · ${mission}` });
  execFileSync("luajit", ["test/intent-fixture.lua", args.block, args.label], {
    input: script,
  });
});
