// Test-only local model. It emits fixture-requested tool calls, but cannot execute
// a tool or synthesize its result. The driver observes Pi's tool_execution_end.
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";

export default function scriptedModel(pi) {
  const model = fauxProvider({
    provider: "rl-script",
    models: [{ id: "local" }],
  });
  pi.registerProvider(model.provider);

  pi.on("input", ({ text }) => {
    const calls = JSON.parse(text).map(({ name, args }, i) => {
      if (!name.startsWith("rex_")) throw new Error("Expected Rex tool");
      return fauxToolCall(name, args, { id: `fixture-${i}` });
    });
    model.setResponses([
      fauxAssistantMessage(calls, { stopReason: "toolUse" }),
      fauxAssistantMessage("done"),
    ]);
  });
}
