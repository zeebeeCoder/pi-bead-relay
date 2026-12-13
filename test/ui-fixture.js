import assert from "node:assert/strict";

// Pi disposes a replaced widget and moves the new one to the end of its slot.
export function widgetSession(t, name) {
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
      widgets.get(key)?.dispose?.();
      widgets.delete(key);
      widgets.set(key, factory(tui, theme));
    }),
  };
  const ctx = {
    mode: "tui",
    hasUI: true,
    cwd: "/work/project",
    ui,
    sessionManager: { getSessionName: () => name },
  };
  t.after(() => {
    for (const widget of widgets.values()) widget.dispose?.();
  });
  return { ctx, widgets, tui, theme };
}
