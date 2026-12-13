import assert from "node:assert/strict";
import test from "node:test";
import { registerFocus } from "../src/focus.js";

function harness(branch = []) {
  const ctx = { sessionManager: { getBranch: () => branch } };
  const handlers = {};
  const shown = [];
  let tool;
  const pi = {
    on(name, handler) {
      handlers[name] = handler;
    },
    registerTool(definition) {
      assert.equal(definition.name, "relay_set_focus");
      tool = definition;
    },
    appendEntry(customType, data) {
      branch.push({ type: "custom", customType, data });
    },
  };

  registerFocus(pi, (actual, focus) => {
    assert.equal(actual, ctx);
    shown.push(focus);
  });
  return {
    branch,
    shown,
    tool,
    emit: (name, event = {}) => handlers[name](event, ctx),
    set: (text) => tool.execute("id", { text }, undefined, undefined, ctx),
  };
}

test("fresh prompts and resumed relay wakes add the same grant-bounded guidance", () => {
  for (const [reason, messageType] of [
    ["startup", "user"],
    ["resume", "custom"],
  ]) {
    const { emit, branch } = harness();
    emit("session_start", { reason });
    const sections = { project: "Keep these instructions" };
    if (reason === "resume") sections.bead_relay = "Earlier guidance";
    const result = emit("before_agent_start", {
      messageType,
      systemPrompt: "Base prompt",
      systemPromptOptions: { sections },
    });
    assert.equal(result, undefined);
    assert.equal(sections.project, "Keep these instructions");
    const role = sections.bead_relay;
    if (reason === "resume") assert.ok(role.startsWith("Earlier guidance\n\n"));
    assert.match(role, /coordinator/i);
    assert.match(role, /neither .*role .*relay-wake.*grants authority/i);
    assert.match(role, /wake or resume.*live Beads.*existing grant/i);
    assert.match(role, /eligible work only within that grant/i);
    assert.match(role, /keep existing checkpoints and escalation/i);
    assert.match(role, /relay_set_intent.*once.*stable mission/i);
    assert.match(
      role,
      /material changes.*relay_set_focus\(\{text\}\).*operator/i,
    );
    assert.match(role, /no extra inference or ledger writes/i);
    emit("before_agent_start", { systemPromptOptions: { sections } });
    assert.equal(sections.bead_relay, role);
    assert.deepEqual(branch, []);
  }
});

test("appends to an earlier forced prompt without replacing prior instructions", () => {
  const { emit } = harness();
  const systemPrompt = "Earlier instructions";
  const result = emit("before_agent_start", {
    systemPrompt,
    systemPromptOptions: { sections: {}, forceSystemPrompt: systemPrompt },
  });
  assert.ok(result.systemPrompt.startsWith(systemPrompt + "\n\n"));
  assert.match(result.systemPrompt, /relay_set_focus/);
});

test("startup and tool display synchronously; only the session receives focus", async () => {
  const { emit, shown, set, branch } = harness();
  emit("session_start", { reason: "startup" });
  assert.deepEqual(shown, [{ text: "", restored: false }]);
  for (const text of ["A", "🟢".repeat(100)]) {
    const pending = set(text);
    assert.deepEqual(shown.at(-1), { text, restored: false });
    assert.deepEqual(branch.at(-1), {
      type: "custom",
      customType: "bead-relay-focus",
      data: { text },
    });
    assert.equal((await pending).content[0].type, "text");
  }
  assert.equal(branch.length, 2);
});

test("resume, reload, fork and tree navigation restore only the last valid focus on the active path", async () => {
  const initial = harness();
  await initial.set("Build");
  await initial.set("  Verify  ");
  const [first, last] = initial.branch;
  const path = [
    first,
    last,
    { ...last, type: "custom_message", data: { text: "Other message" } },
    { ...last, customType: "other", data: { text: "Other tool" } },
    { ...last, data: null },
    { ...last, data: { text: "\x1b[2J" } },
    { type: "compaction" },
  ];
  for (const reason of ["startup", "resume", "reload", "fork"]) {
    const { emit, shown, branch } = harness([...path]);
    emit("session_start", { reason });
    assert.deepEqual(branch, path);
    branch.length = 1;
    emit("session_tree");
    branch.length = 0;
    emit("session_tree");
    assert.deepEqual(shown, [
      { text: "Verify", restored: true },
      { text: "Build", restored: true },
      { text: "", restored: false },
    ]);
    assert.deepEqual(branch, []);
  }
});

test("non-string focus fails required-field validation before Pi can coerce it", () => {
  const { tool } = harness();
  assert.deepEqual(tool.parameters.required, ["text"]);
  for (const text of [true, 42, null, ["x"]])
    assert.equal(tool.prepareArguments({ text }).text, undefined);
  assert.deepEqual(tool.prepareArguments({ text: "Verify" }), {
    text: "Verify",
  });
});

test("invalid focus cannot change the session or display", async () => {
  const { set, branch, shown } = harness();
  for (const text of [
    undefined,
    null,
    123,
    {},
    [],
    "",
    "  ",
    "\u200b",
    "x".repeat(101),
    "\ntext",
    "text\r",
    "a\tb",
    "a\0b",
    "\x1b[31mred",
    "\x7f",
    "\x9b2J",
    "a\u2028b",
    "a\u2029b",
    "a\u202eb",
    "\ud800",
  ]) {
    await assert.rejects(set(text), /one nonblank line/);
  }
  assert.deepEqual(branch, []);
  assert.deepEqual(shown, []);
});
