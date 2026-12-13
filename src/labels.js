export const role = "◆ COORD";

// Keep Pi's schema, direct execution and restored labels on the same contract.
export function labelInput(name, maxLength) {
  function valid(text) {
    return (
      typeof text === "string" &&
      [...text].length <= maxLength &&
      !/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(text) &&
      /[^\s\p{Default_Ignorable_Code_Point}]/u.test(text)
    );
  }

  return {
    spec: {
      parameters: {
        type: "object",
        properties: { text: { type: "string", minLength: 1, maxLength } },
        required: ["text"],
        additionalProperties: false,
      },
      // Reject scalars before Pi can coerce them into strings.
      prepareArguments(args) {
        return typeof args?.text === "string" ? args : {};
      },
    },
    valid,
    parse(text) {
      if (!valid(text))
        throw Error(
          `${name} must be one nonblank line of 1–${maxLength} characters without controls`,
        );
      return text.trim();
    },
  };
}
