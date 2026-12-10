import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../../rex-workspace/workspace.js";

const origin = "block:11111111-1111-1111-1111-111111111111";
const block = "block:22222222-2222-2222-2222-222222222222";
const endpoint = "unix:///fixture.sock";
const launch = {
  argv: ["sh", "-c", "literal $(test); 雪", ""],
  cwd: process.cwd(),
  label: "warm",
};

test("all six operations select the local server and caller session, not the target's session", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "rl1-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // No Rex server: inspect exactly what execFile would send to the CLI.
  await writeFile(
    join(dir, "rex"),
    "#!/usr/bin/env node\nconsole.log(JSON.stringify(process.argv.slice(2)))\n",
    { mode: 0o700 },
  );
  const cases = [
    ["list", {}],
    // This ID was never opened or admitted by this runtime.
    ["send", { block, text: "雪", enter: true }],
    ["send", { block, key: "ctrl_c" }],
    ["read", { block }, { maxBytes: 8192 }],
    ["read", { block, maxBytes: 17 }],
    ["split", { block, ...launch, direction: "below" }],
    ["open", launch],
    ["close", { block }],
  ];
  const prompt = cases.map(([op, args]) => ({ name: `rex_${op}`, args }));
  const raw = execFileSync(
    "pi",
    [
      "--offline",
      "--mode",
      "json",
      "-p",
      "--no-session",
      "--no-builtin-tools",
      "--no-extensions",
      "--no-skills",
      "-e",
      resolve("rex-workspace"),
      "-e",
      resolve("test/rex/scripted-provider.js"),
      "--model",
      "rl-script/local",
      JSON.stringify(prompt),
    ],
    {
      cwd: dir,
      encoding: "utf8",
      timeout: 25000,
      env: {
        HOME: dir,
        PATH: `${dir}:${process.env.PATH}`,
        XDG_RUNTIME_DIR: dir,
        REX_BLOCK: origin,
        PI_CODING_AGENT_DIR: join(dir, "agent"),
      },
    },
  );
  const ends = raw
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter((e) => e.type === "tool_execution_end");
  assert.equal(ends.length, cases.length);
  for (const [i, [op, args, defaults]] of cases.entries()) {
    const e = ends.find((e) => e.toolCallId === `fixture-${i}`);
    assert.equal(e.toolName, `rex_${op}`);
    assert.equal(e.isError, false);
    const argv = e.result.details;
    assert.deepEqual(argv.slice(0, 9), [
      "--autostart=false",
      "--timeout",
      "4s",
      "-S",
      `unix://${join(dir, "rex", "server.sock")}`,
      "do",
      "-s",
      origin,
      "--json",
    ]);
    assert.match(argv[9], /\/rex-workspace\/operation\.lua$/);
    assert.equal(argv[10], "--args");
    assert.deepEqual(JSON.parse(argv[11]), { op, ...args, ...defaults });
  }
});

test("reject remote/default sessions, aliases, malformed launches, invalid input and unsupported keys", async (t) => {
  const env = process.env;
  process.env = {
    PATH: "",
    XDG_RUNTIME_DIR: "/fixture",
    REX_SERVER: "ssh://other",
    REX_BLOCK: origin,
  };
  t.after(() => {
    process.env = env;
  });
  await assert.rejects(run("list", {}), /local Rex Unix endpoint/);
  process.env.REX_SERVER = endpoint;
  delete process.env.REX_BLOCK;
  await assert.rejects(run("list", {}), /full REX_BLOCK/);
  for (const [op, args, error] of [
    ["close", { block: "focused" }, /full Rex block ID/],
    ["open", { ...launch, argv: [] }, /literal/],
    ["open", { ...launch, argv: ["sh", "\0"] }, /literal/],
    ["open", { ...launch, cwd: "relative" }, /absolute/],
    ["split", { ...launch, block, direction: "diagonal" }, /direction/],
    ["send", { block, text: "é".repeat(4097) }, /8 KiB/],
    ["send", { block, text: "\ud800" }, /UTF-8/],
    ["send", { block, key: "arbitrary" }, /Unsupported key/],
    ["send", { block }, /Supply text/],
    ["read", { block, maxBytes: 8193 }, /maxBytes/],
    ["read", { block, maxBytes: 0 }, /maxBytes/],
  ])
    await assert.rejects(run(op, args), error);
});

test("shipped Lua: local session membership, warm foreground, ordered keys, split placement, capture and close", () => {
  execFileSync("luajit", ["test/rex/guard-test.lua"], { stdio: "inherit" });
});
