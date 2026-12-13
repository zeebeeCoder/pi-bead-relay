import assert from "node:assert/strict";
import test from "node:test";
import relay from "../src/index.js";
import { widgetSession } from "./ui-fixture.js";

// Exercise the public extension seam, not the two modules in isolation.
function session(t, branch) {
  const events = {},
    tools = {};
  const { ctx, widgets } = widgetSession(t, "Pilot");
  ctx.sessionManager.getBranch = () => branch;
  const inherited = process.env.PI_SUBAGENT_RUN_DIR;
  try {
    delete process.env.PI_SUBAGENT_RUN_DIR;
    relay({
      registerTool: (tool) => (tools[tool.name] = tool),
      registerCommand() {},
      on: (name, handler) => (events[name] = handler),
      appendEntry: (customType, data) =>
        branch.push({ type: "custom", customType, data }),
    });
  } finally {
    if (inherited !== undefined) process.env.PI_SUBAGENT_RUN_DIR = inherited;
  }

  const render = () =>
    [...widgets.values()]
      .flatMap((w) => w.render(90))
      .join("\n")
      .replace(/<\/?\w+>/g, "");

  return { ctx, events, tools, widgets, render };
}

test("coordinator launch → focus → restart restores the label without starting a watch", async (t) => {
  const branch = [];
  const first = session(t, branch);
  await first.events.session_start({ reason: "startup" }, first.ctx);
  assert.match(first.render(), /COORD/);
  first.widgets.set("subagents", { render: () => ["worker A"] });
  const text = "Checking the handoff";
  await first.tools.relay_set_focus.execute(
    "id",
    { text },
    undefined,
    undefined,
    first.ctx,
  );
  assert.equal(
    first.render(),
    "\uE0B6 ◆ COORD  Checking the handoff \uE0B4\nworker A",
  );
  await first.events.session_shutdown({ reason: "quit" }, first.ctx);

  const next = session(t, structuredClone(branch));
  await next.events.session_start({ reason: "startup" }, next.ctx);
  assert.match(next.render(), /COORD.*last known: Checking the handoff/);
  const status = await next.tools.relay_status.execute(
    "id",
    {},
    undefined,
    undefined,
    next.ctx,
  );
  assert.equal(status.details.phase, "stopped");
});
