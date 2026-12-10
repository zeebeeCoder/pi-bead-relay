import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import relay from "../src/index.js";

const run = promisify(execFile);

export async function wakeLab(t) {
  const root = mkdtempSync(join(tmpdir(), "relay-wl1-"));
  const cwd = join(root, "ledger"),
    home = join(root, "home");
  mkdirSync(cwd);
  mkdirSync(home);
  const events = {};
  t.after(async () => {
    await events.session_shutdown?.();
    rmSync(root, { recursive: true, force: true });
  });
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Lab",
    GIT_AUTHOR_EMAIL: "lab@example.invalid",
    GIT_COMMITTER_NAME: "Lab",
    GIT_COMMITTER_EMAIL: "lab@example.invalid",
    DO_NOT_TRACK: "1",
    DOLT_DISABLE_METRICS: "true",
    BD_NON_INTERACTIVE: "1",
  };
  const opts = { cwd, env, timeout: 10000 };

  const bd = async (...args) =>
    (await run("bd", ["--sandbox", ...args], opts)).stdout.trim();

  await run("git", ["init", "-q"], opts);
  await bd(
    "init",
    "--prefix",
    "wl",
    "--skip-hooks",
    "--skip-agents",
    "--non-interactive",
  );
  await bd("config", "set", "events-journal", "true");

  const messages = [],
    notices = [],
    tools = {},
    commands = {};
  const ctx = {
    cwd,
    hasUI: true,
    ui: { notify: (text) => notices.push(text) },
  };
  let duplicate,
    replayCount = 0,
    pause;
  const api = {
    on: (name, fn) => (events[name] = fn),
    registerTool: (tool) => (tools[tool.name] = tool),
    registerCommand: (name, cmd) => (commands[name] = cmd),
    sendMessage: (message, options) =>
      messages.push(structuredClone({ message, options })),
    async exec(bin, argv, options) {
      assert.equal(bin, "bd");
      assert.equal(options.cwd, cwd);
      assert.deepEqual(argv.slice(0, 2), ["--sandbox", "--readonly"]);
      assert.ok(
        ["config", "events", "show", "list", "ready", "blocked"].includes(
          argv[2],
        ),
      );
      const tail = argv.includes("tail");
      if (pause && tail) {
        const { enter, resume } = pause;
        pause = undefined;
        enter.resolve(options.signal);
        await resume.promise;
        options.signal.throwIfAborted();
      }
      try {
        const result = await run(bin, argv, { ...opts, ...options });
        if (
          tail &&
          duplicate &&
          Number(argv[argv.indexOf("--since") + 1]) >= duplicate.seq
        ) {
          result.stdout = duplicate.line + "\n" + result.stdout;
          duplicate = undefined;
          replayCount++;
        }
        return { ...result, code: 0 };
      } catch (error) {
        return { code: error.code, killed: error.killed, stdout: error.stdout };
      }
    },
  };
  const inherited = process.env.PI_SUBAGENT_RUN_DIR;
  try {
    delete process.env.PI_SUBAGENT_RUN_DIR;
    relay(api);
  } finally {
    if (inherited !== undefined) process.env.PI_SUBAGENT_RUN_DIR = inherited;
  }

  const tool = async (name, args = {}) => {
    const result = await tools["relay_" + name].execute(
      "call",
      args,
      undefined,
      undefined,
      ctx,
    );
    assert.deepEqual(JSON.parse(result.content[0].text), result.details);
    assert.ok(!result.isError, JSON.stringify(result.details));
    return result.details;
  };

  return {
    bd,
    tool,
    messages,
    create: (...args) => bd("create", "--silent", ...args),
    json: async (...args) =>
      JSON.parse(await bd("--readonly", ...args, "--json")),
    async command(args) {
      await commands.relay.handler(args, ctx);
      return JSON.parse(notices.at(-1));
    },
    async journal(since) {
      const text = await bd(
        "--readonly",
        "events",
        "tail",
        "--since",
        String(since),
        "--json",
      );
      return text
        .split("\n")
        .filter(Boolean)
        .map((line) => ({ line, ...JSON.parse(line) }));
    },
    async drain(through) {
      const deadline = Date.now() + 20000;
      for (;;) {
        const state = await tool("status");
        assert.equal(state.phase, "watching", JSON.stringify(state));
        if (state.cursor >= through) return;
        assert.ok(Date.now() < deadline, `Timed out draining to ${through}`);
        await delay(25);
      }
    },
    replay(entry) {
      duplicate = entry;
    },
    replays: () => replayCount,
    pauseNextTail() {
      const enter = Promise.withResolvers(),
        resume = Promise.withResolvers();
      pause = { enter, resume };
      const timer = setTimeout(() => enter.reject(Error("No poll")), 10000);
      return {
        entered: enter.promise.finally(() => clearTimeout(timer)),
        release: resume.resolve,
      };
    },
    shutdown: () => events.session_shutdown({ reason: "quit" }, ctx),
  };
}
