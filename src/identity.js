import { basename } from "node:path";

const headers = new WeakMap();
const role = "◆ COORD";
const graphemes = new Intl.Segmenter();

// The relay also loads in plain Node without pi-tui. Budget conservatively
// for wide characters, and never cut through a grapheme or a theme escape.
function clip(text, width) {
  if (text.length * 2 <= width) return text;
  let end = 0;
  for (const { index, segment } of graphemes.segment(text)) {
    width -= segment.replace(/[^ -~]/gu, "  ").length;
    if (width < 0) return text.slice(0, end) + "…";
    if (width > 0) end = index + segment.length;
  }
  return text;
}

function render(theme, { text, restored }, width) {
  if (width <= 0) return [];
  const label = width >= role.length + 2 ? ` ${role} ` : role.slice(0, width);
  const badge = theme.inverse(theme.fg("accent", theme.bold(label)));
  const remaining = width - label.length - 2; // pad both ends of the focus panel
  if (!text || remaining <= 0) return [badge];
  const focus = restored ? `last known: ${text}` : text;
  const detail = theme.style(` ${clip(focus, remaining)} `, {
    fg: restored ? "muted" : "syntaxVariable",
    bg: "toolPendingBg",
  });
  return [badge + detail];
}

export function refreshTitle(ctx) {
  if (!ctx.hasUI || ctx.mode === "rpc") return;
  const { ui } = ctx;
  const name = ctx.sessionManager?.getSessionName?.();
  const title = ["π", "COORD", basename(ctx.cwd) || ctx.cwd, name]
    .filter(Boolean)
    .join(" · ")
    .replace(/\p{Cc}/gu, " ");
  // A rename can arrive before the deferred startup write.
  const header = headers.get(ui);
  if (header) header.title = title;
  ui.setTitle?.(title);
}

export function showIdentity(ctx, { text, restored }) {
  if (!ctx.hasUI || ctx.mode === "rpc") return;
  const { ui } = ctx;

  // Pi moves a replaced widget to the end. Keep our original slot above workers.
  const header = headers.get(ui);
  if (header) {
    Object.assign(header, { text, restored });
    header.refresh();
  } else {
    ui.setWidget(
      "pi-bead-relay.identity",
      (tui, theme) => {
        const state = {
          text,
          restored,
          refresh: () => tui.requestRender(),
        };
        headers.set(ui, state);
        // Reassert once: Pi normally restores its default title after session_start.
        const reapply = setImmediate(() => ui.setTitle?.(state.title));
        return {
          render: (width) => render(theme, state, width),
          invalidate() {},
          dispose() {
            clearImmediate(reapply);
            headers.delete(ui);
          },
        };
      },
      { placement: "belowEditor" },
    );
  }
  refreshTitle(ctx);
}
