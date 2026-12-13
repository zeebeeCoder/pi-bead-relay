import { registerFocus } from "./focus.js";
import { refreshTitle, showIdentity } from "./identity.js";
import { registerIntent } from "./intent.js";
import { watchSource } from "./watch-source.js";
import { createWatch } from "./watch.js";

const usage = "/relay watch <epic> | status | stop";
const descriptions = {
  watch: "Watch a Beads epic for ready, closed, or blocked work",
  status: "Show the current relay watcher and drained journal cursor",
  stop: "Stop the relay watcher",
};

export default function relay(pi) {
  if (process.env.PI_SUBAGENT_RUN_DIR) {
    return; // A spawned worker must not inherit coordinator watching.
  }
  registerFocus(pi, showIdentity);
  registerIntent(pi);

  pi.on("session_info_changed", (_event, ctx) => refreshTitle(ctx));

  let current;

  function status() {
    return current?.status() ?? { phase: "stopped" };
  }

  async function stop() {
    const watcher = current;
    await watcher?.stop();
    if (current === watcher) current = undefined;
    return status();
  }

  async function control(verb, epic, ctx, signal) {
    if (verb === "status" && !epic) return status();
    if (verb === "stop" && !epic) return stop();
    if (verb !== "watch" || !/^\w[\w.-]{0,127}$/.test(epic ?? ""))
      throw Error(usage);
    if (current) throw Error("Relay already configured; stop it first");
    const source = watchSource(pi, ctx.cwd, epic);
    const watcher = createWatch(epic, source, (changes) => {
      const single = changes.length === 1;
      const summary = changes
        .map(({ bead, reason }) => `${bead} ${reason}`)
        .join(", ");
      const details = single
        ? { epic, bead: changes[0].bead, reason: changes[0].reason }
        : { epic, changes };
      const content = single
        ? `[relay-wake] Reread ${changes[0].bead} in ${epic}: ${changes[0].reason}.`
        : `[relay-wake] Reread ${epic}: ${summary}.`;
      pi.sendMessage(
        {
          customType: "relay-wake",
          display: true,
          details,
          content,
        },
        {
          triggerTurn: true,
          deliverAs: changes.some((c) => c.reason === "blocked")
            ? "steer"
            : "followUp",
        },
      );
    });
    current = watcher;
    await watcher.start(signal);
    const state = watcher.status();
    if (state.phase !== "watching") {
      await watcher.stop();
      if (current === watcher) current = undefined;
    }
    return state;
  }

  for (const [verb, description] of Object.entries(descriptions)) {
    const watch = verb === "watch";

    pi.registerTool({
      name: `relay_${verb}`,
      label: `Relay ${verb}`,
      description,
      parameters: {
        type: "object",
        properties: watch ? { epic: { type: "string" } } : {},
        required: watch ? ["epic"] : [],
        additionalProperties: false,
      },
      async execute(_id, { epic }, signal, _update, ctx) {
        const details = await control(verb, epic, ctx, signal);
        return {
          content: [{ type: "text", text: JSON.stringify(details) }],
          details,
          isError: watch && details.phase === "held",
        };
      },
    });
  }

  pi.registerCommand("relay", {
    description: usage,
    async handler(args, ctx) {
      const [verb, epic, extra] = args.trim().split(/\s+/);
      if (extra) throw Error(usage);
      const state = await control(verb, epic, ctx);
      if (ctx.hasUI)
        ctx.ui.notify(
          JSON.stringify(state),
          state.phase === "held" ? "warning" : "info",
        );
    },
  });

  pi.on("session_shutdown", stop);
}
