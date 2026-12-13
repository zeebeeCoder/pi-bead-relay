import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { refreshTitle, showIdentity } from "../src/identity.js";
import { widgetSession as session } from "./ui-fixture.js";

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

test("C1: deferred widget mount keeps the latest name and focus", async (t) => {
  const { ctx, tui, theme } = session(t, "Old");
  let mount;
  ctx.ui.setWidget.mock.mockImplementation((_key, factory) => {
    mount = factory;
  });
  showIdentity(ctx, { text: "Old focus", restored: true });
  ctx.sessionManager.getSessionName = () => "Delivery";
  showIdentity(ctx, { text: "Review C1", restored: false });
  assert.equal(ctx.ui.setWidget.mock.callCount(), 1);
  const widget = mount(tui, theme);
  t.after(() => widget.dispose());
  await setImmediate();
  assert.deepEqual(ctx.ui.setTitle.mock.calls.at(-1).arguments, [
    "π · COORD · project · Delivery",
  ]);
  assert.deepEqual(widget.render(80), [panel("Review C1")]);
});

test("C1: late disposal cannot remove the replacement header or reorder workers", (t) => {
  const { ctx, widgets } = session(t);
  showIdentity(ctx, { text: "First", restored: false });
  const [old] = widgets.values();
  old.dispose();
  widgets.clear();
  showIdentity(ctx, { text: "Second", restored: false });
  const [current] = widgets.values();
  widgets.set("subagents", {});
  old.dispose();
  showIdentity(ctx, { text: "Third", restored: false });
  assert.equal(ctx.ui.setWidget.mock.callCount(), 2);
  assert.equal([...widgets.values()][0], current);
  assert.deepEqual(current.render(80), [panel("Third")]);
});

test("C1: no terminal UI work in headless or RPC mode", (t) => {
  for (const mode of [{ hasUI: false }, { hasUI: true, mode: "rpc" }]) {
    const { ctx } = session(t);
    Object.assign(ctx, mode);
    refreshTitle(ctx);
    showIdentity(ctx, { text: "", restored: false });
    assert.equal(ctx.ui.setTitle.mock.callCount(), 0);
    assert.equal(ctx.ui.setWidget.mock.callCount(), 0);
  }
});
