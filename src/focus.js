import { labelInput } from "./labels.js";

const focus = labelInput("Focus", 100);
const entryType = "bead-relay-focus";
const guidance = `You are the Beads relay coordinator. Neither this role nor a [relay-wake] grants authority.
On wake or resume, reconcile live Beads state (comments, claims, receipts) with the existing grant. Advance all eligible work only within that grant, without routine confirmation. Keep existing checkpoints and escalation rules.
When the mission is clear, call relay_set_intent({text}) once with a short, stable mission title, not a status. Respect manual names.
At material changes, use relay_set_focus({text}) for a short operator-readable judgment. Prefer a single glanceable phrase about what matters now, not a progress report. Use the current turn; no extra inference or ledger writes for focus.`;

function withGuidance(prompt) {
  if (!prompt) return guidance;
  return prompt.includes(guidance) ? prompt : `${prompt}\n\n${guidance}`;
}

export function registerFocus(pi, showIdentity) {
  function restore(_event, ctx) {
    const last = ctx.sessionManager
      .getBranch()
      .findLast(
        (entry) =>
          entry.type === "custom" &&
          entry.customType === entryType &&
          focus.valid(entry.data?.text),
      );
    showIdentity(ctx, { text: last?.data.text.trim() ?? "", restored: !!last });
  }

  pi.on("session_start", restore);

  pi.on("session_tree", restore);

  pi.on("before_agent_start", ({ systemPrompt, systemPromptOptions }) => {
    // Preserve structured prompt patches unless an earlier handler forced text.
    if (
      !systemPromptOptions?.sections ||
      systemPromptOptions.forceSystemPrompt !== undefined
    )
      return { systemPrompt: withGuidance(systemPrompt) };
    const { sections } = systemPromptOptions;
    sections.bead_relay = withGuidance(sections.bead_relay);
  });

  pi.registerTool({
    name: "relay_set_focus",
    label: "Relay focus",
    description:
      "Set the coordinator's current focus for the operator in this Pi session only. Use one nonblank line without controls.",
    ...focus.spec,
    async execute(_id, params, _signal, _update, ctx) {
      const text = focus.parse(params?.text);
      pi.appendEntry(entryType, { text });
      showIdentity(ctx, { text, restored: false });
      return {
        content: [{ type: "text", text: "Focus updated." }],
        details: undefined,
      };
    },
  });
}
