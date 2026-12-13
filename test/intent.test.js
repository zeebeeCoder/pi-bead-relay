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

test("invalid or cancelled requests do not reach either name", async (t) => {
  const { pi, tool, set } = setup(t, {
    REX_BLOCK: block,
    REX_SERVER: "unix:///fixture.sock",
  });
  assert.deepEqual(tool.prepareArguments({ text: 3 }), {});
  for (const text of [null, "\n", "\u200b", "foo\x1b[2J", "a".repeat(61)])
    await assert.rejects(set(text), /Mission/);
  await assert.rejects(set("Valid", AbortSignal.abort()), /abort/i);
  assert.equal(pi.setSessionName.mock.callCount(), 0);
  assert.equal(pi.exec.mock.callCount(), 0);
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

// Exercise the actual Rex Lua with a non-focused caller and a focused decoy.
// A different target, a write to an operator label, or a stale readback must fail.
test("only the caller's default Rex window can be named", async (t) => {
  const { pi, set } = setup(
    t,
    { REX_BLOCK: block, XDG_RUNTIME_DIR: "/local" },
    "Operator title",
  );
  const mission = `Review 'UI' $(echo x)`;
  let scenario;
  pi.exec.mock.mockImplementation((bin, argv) => {
    assert.equal(bin, "rex");
    assert.deepEqual(argv.slice(0, 9), [
      "--autostart=false",
      "--timeout",
      "3s",
      "-S",
      "unix:///local/rex/server.sock",
      "do",
      "-s",
      block,
      "--json",
    ]);
    const script = argv[argv.indexOf("-e") + 1];
    assert.ok(!script.includes(mission));
    assert.deepEqual(JSON.parse(argv.at(-1)), {
      block,
      label: `◆ COORD · ${mission}`,
    });
    const code = `
local case = "${scenario}"
local own = {window_id="window:12345678", label="Window 12345678", layers={{blocks={{block_id="caller",host_id="here"}}}}}
local decoy = {window_id="window:12345679", label="Window 12345679", layers={{blocks={{block_id="other",host_id="here"}}}}}
if case == "manual" then own.label="My tab" end
if case == "same" then own.label="mission" end
if case == "foreign" then own.layers[1].blocks[1].host_id="elsewhere" end
local writes=0
rex={session_id="local",args={block="caller",label="mission"}}
function rex.call(method, a)
 if method=="server.status" then return {host_id="here"} end
 assert(a.session_id=="local")
 if method=="session.view" then return {windows={decoy,own},active_window_id=decoy.window_id} end
 assert(method=="session.set_window_label" and a.window_id==own.window_id and a.label=="mission")
 writes=writes+1
 if case~="stale" then own.label=a.label end
 return {}
end
local ok,res=pcall(function() ${script} end)
assert(writes==((case=="default" or case=="stale") and 1 or 0))
print(ok and res.tab or "failed")`;
    const tab = execFileSync("luajit", ["-"], {
      input: code,
      encoding: "utf8",
    }).trim();
    return { code: 0, stdout: JSON.stringify({ tab }) };
  });
  for (const [input, expected] of Object.entries({
    default: "named",
    manual: "preserved",
    same: "unchanged",
    foreign: "unconfirmed: check Rex",
    stale: "unconfirmed: check Rex",
  })) {
    scenario = input;
    const result = await set(mission);
    // The tool catches Rex errors, but fixture assertions must never be swallowed.
    assert.ifError(pi.exec.mock.calls.at(-1).error);
    assert.deepEqual(result, { session: "preserved", tab: expected });
  }
  assert.equal(pi.setSessionName.mock.callCount(), 0);
});
