import { basename } from "node:path";
import { role } from "./labels.js";

const headers = new WeakMap();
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
  // Powerline half-circles occupy one cell each. Keep the role on narrow panes.
  const rounded = width >= role.length + 2;
  const label = width >= role.length + 4 ? ` ${role} ` : role.slice(0, width);
  const badge = theme.inverse(theme.fg("accent", theme.bold(label)));
  if (!rounded) return [badge];
  const start = theme.fg("accent", "\uE0B6") + badge;
  const remaining = width - label.length - 4; // two caps and two focus spaces
  if (!text || remaining <= 0) return [start + theme.fg("accent", "\uE0B4")];
  const focus = restored ? `last known: ${text}` : text;
  const detail = theme.style(` ${clip(focus, remaining)} `, {
    fg: restored ? "muted" : "syntaxVariable",
    bg: "toolPendingBg",
  });
  const end = theme.style("\uE0B4", { fg: theme.colors.toolPendingBg });
  return [start + detail + end];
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

  // Pi moves a replaced widget to the end. Reserve the slot before a
  // potentially deferred mount so focus and name changes update it in place.
  const header = headers.get(ui);
  if (header) {
    Object.assign(header, { text, restored });
    header.refresh?.();
    refreshTitle(ctx);
    return;
  }
  const state = { text, restored };
  headers.set(ui, state);
  refreshTitle(ctx);
  ui.setWidget(
    "pi-bead-relay.identity",
    (tui, theme) => {
      state.refresh = () => tui.requestRender();
      // Pi normally restores its default title after session_start.
      const reapply = setImmediate(() => {
        if (headers.get(ui) === state) ui.setTitle?.(state.title);
      });
      return {
        render: (width) => render(theme, state, width),
        invalidate() {},
        dispose() {
          clearImmediate(reapply);
          if (headers.get(ui) === state) headers.delete(ui);
        },
      };
    },
    { placement: "belowEditor" },
  );
}
