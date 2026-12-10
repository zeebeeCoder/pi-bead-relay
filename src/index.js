import { watchSource } from "./watch-source.js";
import { createWatch } from "./watch.js";

const usage = "/relay watch <epic> | status | stop";
const descriptions = {
  watch: "Watch a Beads epic for newly ready or blocked work",
  status: "Show the current relay watcher and drained journal cursor",
  stop: "Stop the relay watcher",
};

export default function relay(pi) {
  if (process.env.PI_SUBAGENT_RUN_DIR) {
    return; // A spawned worker must not inherit coordinator watching.
  }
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
    current = createWatch(epic, source, (bead, reason) => {
      pi.sendMessage(
        {
          customType: "relay-wake",
          display: true,
          details: { epic, bead, reason },
          content: `[relay-wake] Reread ${bead} in ${epic}: ${reason}.`,
        },
        {
          triggerTurn: true,
          deliverAs: reason === "blocked" ? "steer" : "followUp",
        },
      );
    });
    await current.start(signal);
    return status();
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
