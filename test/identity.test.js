import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { refreshTitle, showIdentity } from "../src/identity.js";

function session(t, name) {
  const widgets = new Map();
  const theme = {
    fg: (color, text) => `<${color}>${text}</${color}>`,
    bold: (text) => `<b>${text}</b>`,
    inverse: (text) => `<inverse>${text}</inverse>`,
    colors: { toolPendingBg: "panelColor" },
    style: (text, { fg, bg }) =>
      bg ? `<${bg}><${fg}>${text}</${fg}></${bg}>` : `<${fg}>${text}</${fg}>`,
  };
  const tui = { requestRender: t.mock.fn() };
  const ui = {
    setTitle: t.mock.fn(),
    setWidget: t.mock.fn((key, factory, options) => {
      assert.equal(options.placement, "belowEditor");
      assert.notEqual(key, "subagents");
      widgets.get(key)?.dispose();
      widgets.delete(key);
      widgets.set(key, factory(tui, theme));
    }),
  };
  const ctx = {
    mode: "tui",
    hasUI: true,
    cwd: "/work/project",
    ui,
    sessionManager: Object.freeze({ getSessionName: () => name }),
  };
  t.after(() => {
    for (const widget of widgets.values()) widget.dispose?.();
  });
  return { ctx, widgets, tui, theme };
}

const start =
  "<accent>\uE0B6</accent><inverse><accent><b> ◆ COORD </b></accent></inverse>";
const badge = start + "<accent>\uE0B4</accent>";

function panel(text, fg = "syntaxVariable") {
  return `${start}<toolPendingBg><${fg}> ${text} </${fg}></toolPendingBg><panelColor>\uE0B4</panelColor>`;
}

test("C1: launch without focus shows the role immediately and survives Pi's title reset", async (t) => {
  const { ctx, widgets } = session(t, "Release plan");
  assert.equal(showIdentity(ctx, { text: "", restored: false }), undefined);
  const [header] = widgets.values();
  assert.deepEqual(header.render(80), [badge]);
  const title = "π · COORD · project · Release plan";
  assert.deepEqual(ctx.ui.setTitle.mock.calls[0].arguments, [title]);
  ctx.ui.setTitle("π - Release plan - project");
  await setImmediate();
  assert.deepEqual(ctx.ui.setTitle.mock.calls.at(-1).arguments, [title]);
});

test("C1: /name wins over a pending startup title without changing focus", async (t) => {
  const { ctx, widgets, tui } = session(t, "Old name");
  showIdentity(ctx, { text: "Review C1", restored: false });
  const [header] = widgets.values();
  // Pi resets the terminal title before notifying session_info_changed handlers.
  ctx.ui.setTitle("π - Delivery - project");
  refreshTitle({
    ...ctx,
    sessionManager: { getSessionName: () => "Delivery" },
  });
  const title = "π · COORD · project · Delivery";
  assert.deepEqual(ctx.ui.setTitle.mock.calls.at(-1).arguments, [title]);
  await setImmediate();
  assert.deepEqual(ctx.ui.setTitle.mock.calls.at(-1).arguments, [title]);

  refreshTitle({ ...ctx, sessionManager: { getSessionName: () => undefined } });
  assert.deepEqual(ctx.ui.setTitle.mock.calls.at(-1).arguments, [
    "π · COORD · project",
  ]);
  assert.deepEqual(header.render(80), [panel("Review C1")]);
  assert.equal(ctx.ui.setWidget.mock.callCount(), 1);
  assert.equal(tui.requestRender.mock.callCount(), 0);
});

test("C1: restored, current and cleared focus update in place above the worker list", (t) => {
  const { ctx, widgets, tui } = session(t);
  showIdentity(ctx, { text: "Check replay", restored: true });
  const [header] = widgets.values();
  assert.deepEqual(header.render(80), [
    panel("last known: Check replay", "muted"),
  ]);
  const workers = {};
  widgets.set("subagents", workers);
  showIdentity({ ...ctx }, { text: "Review C1", restored: false });
  assert.deepEqual(header.render(80), [panel("Review C1")]);
  showIdentity(ctx, { text: "", restored: true });
  assert.deepEqual(header.render(80), [badge]);
  assert.equal(tui.requestRender.mock.callCount(), 2);
  assert.equal(ctx.ui.setWidget.mock.callCount(), 1);
  assert.deepEqual([...widgets.values()], [header, workers]);
  assert.deepEqual(ctx.ui.setTitle.mock.calls.at(-1).arguments, [
    "π · COORD · project",
  ]);
});

test("C1: narrow renders stay on one row and resize without losing focus or freezing the theme", (t) => {
  const { ctx, widgets, theme } = session(t);
  delete ctx.ui.setTitle;
  const text = "界".repeat(100);
  showIdentity(ctx, { text, restored: false });
  const [header] = widgets.values();
  assert.deepEqual(header.render(18), [panel("界界…")]);
  assert.deepEqual(header.render(13), [badge]);
  assert.deepEqual(header.render(9), [badge.replace(" ◆ COORD ", "◆ COORD")]);
  assert.deepEqual(header.render(7), [
    "<inverse><accent><b>◆ COORD</b></accent></inverse>",
  ]);
  assert.deepEqual(header.render(0), []);
  theme.fg = (_, value) => value;
  theme.style = (value) => value;
  header.invalidate();
  assert.deepEqual(header.render(213), [
    `\uE0B6<inverse><b> ◆ COORD </b></inverse> ${text} \uE0B4`,
  ]);
});

test("C1: disposal cancels stale title writes and allows a fresh mount", async (t) => {
  const { ctx, widgets } = session(t);
  showIdentity(ctx, { text: "Old", restored: false });
  const [header] = widgets.values();
  header.dispose();
  widgets.clear();
  await setImmediate();
  assert.equal(ctx.ui.setTitle.mock.callCount(), 1);
  showIdentity(ctx, { text: "", restored: false });
  const [next] = widgets.values();
  assert.deepEqual(next.render(80), [badge]);
});

test("C1: no terminal UI work in headless or RPC mode", () => {
  for (const ctx of [{ hasUI: false }, { hasUI: true, mode: "rpc" }]) {
    refreshTitle(ctx);
    showIdentity(ctx, { text: "", restored: false });
  }
});
