import { isAbsolute, join } from "node:path";
import { validLabel } from "./focus.js";

// Resolve the tab from the caller's block, not the focused tab. Keep the
// read/rename together and pass the label as data, never Lua source.
const nameTab = `
local a, session = rex.args, assert(rex.session_id)
local host = assert(rex.call("server.status")).host_id
local function owner()
  local view = assert(rex.call("session.view", {session_id=session}))
  for _, w in ipairs(view.windows) do
    for _, layer in ipairs(w.layers) do
      for _, b in ipairs(layer.blocks) do
        if b.block_id == a.block and b.host_id == host then return w end
      end
    end
  end
end
local w = assert(owner())
if w.label == a.label then return {tab="unchanged"} end
if w.label ~= "Window " .. w.window_id:sub(-8) then return {tab="preserved"} end
assert(rex.call("session.set_window_label", {
  session_id=session, window_id=w.window_id, label=a.label
}))
local after = assert(owner())
assert(after.window_id == w.window_id and after.label == a.label)
return {tab="named"}`;

async function nameRexTab(pi, text, signal) {
  const { REX_BLOCK: block, REX_SERVER, XDG_RUNTIME_DIR } = process.env;
  if (!block) return "not in Rex";
  const endpoint =
    REX_SERVER ??
    (isAbsolute(XDG_RUNTIME_DIR ?? "")
      ? `unix://${join(XDG_RUNTIME_DIR, "rex", "server.sock")}`
      : undefined);
  if (
    !endpoint?.startsWith("unix:///") ||
    !/^block:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(block)
  )
    return "skipped: no local Rex target";

  try {
    const result = await pi.exec(
      "rex",
      [
        "--autostart=false",
        "--timeout",
        "3s",
        "-S",
        endpoint,
        "do",
        "-s",
        block,
        "--json",
        "-e",
        nameTab,
        "--args",
        JSON.stringify({ block, label: `◆ COORD · ${text}` }),
      ],
      { signal, timeout: 5000 },
    );
    if (result.code === 0 && !result.killed) {
      const { tab } = JSON.parse(result.stdout);
      if (["named", "preserved", "unchanged"].includes(tab)) return tab;
    }
  } catch {
    // The local Pi name is still valid. Don't retry a possibly applied write.
  }
  return "unconfirmed: check Rex";
}

export function registerIntent(pi) {
  pi.registerTool({
    name: "relay_set_intent",
    label: "Relay mission",
    description:
      "Name this Pi session and its local Rex tab once with a short, stable mission. Preserves custom names. Use relay_set_focus for progress.",
    parameters: {
      type: "object",
      properties: { text: { type: "string", minLength: 1, maxLength: 60 } },
      required: ["text"],
      additionalProperties: false,
    },
    prepareArguments(args) {
      return typeof args?.text === "string" ? args : {};
    },
    async execute(_id, args, signal) {
      if (!validLabel(args?.text) || [...args.text].length > 60)
        throw Error(
          "Mission must be one nonblank line of 1–60 characters without controls",
        );
      signal?.throwIfAborted();
      const text = args.text.trim();
      const existing = pi.getSessionName();
      if (!existing) pi.setSessionName(text);
      const session = existing
        ? existing === text
          ? "unchanged"
          : "preserved"
        : "named";
      const tab = await nameRexTab(pi, text, signal);
      return {
        content: [
          { type: "text", text: `Pi session: ${session}. Rex tab: ${tab}.` },
        ],
        details: { session, tab },
      };
    },
  });
}
