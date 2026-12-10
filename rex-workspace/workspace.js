import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { blockId, call } from "./cli.js";

export const keys = [
  "enter",
  "tab",
  "escape",
  "backspace",
  "ctrl_c",
  "arrow_up",
  "arrow_down",
  "arrow_left",
  "arrow_right",
];
export const directions = ["left", "right", "above", "below"];
export const maxBytes = 8192;

function utf8(value) {
  return typeof value === "string" && value.isWellFormed();
}

export async function run(op, args, signal) {
  const { block, argv, cwd, text, key, enter, direction, label } = args;
  if (!["open", "list"].includes(op) && !blockId.test(block))
    throw new Error("Need a full Rex block ID");
  switch (op) {
    case "list":
      return call({ op }, signal);
    case "open":
    case "split":
      if (
        !Array.isArray(argv) ||
        !argv[0] ||
        argv.length > 128 ||
        argv.some((s) => !utf8(s) || s.includes("\0")) ||
        Buffer.byteLength(JSON.stringify(argv)) > 16384
      )
        throw new Error("Need a literal UTF-8 program argv (max 16 KiB)");
      if (!utf8(cwd) || !isAbsolute(cwd) || !(await stat(cwd)).isDirectory())
        throw new Error("Need an existing absolute working directory");
      if (
        op === "split" &&
        direction !== undefined &&
        !directions.includes(direction)
      )
        throw new Error("Unsupported split direction");
      return call(
        { op, argv, cwd, label, ...(op === "split" && { block, direction }) },
        signal,
      );
    case "send":
      if (
        text !== undefined &&
        (!utf8(text) || Buffer.byteLength(text) > maxBytes)
      )
        throw new Error("Need UTF-8 text of at most 8 KiB");
      if (key !== undefined && !keys.includes(key))
        throw new Error("Unsupported key");
      if (!text && !key && !enter)
        throw new Error("Supply text, a key, or enter:true");
      return call({ op, block, text, key, enter }, signal);
    case "read": {
      const limit = args.maxBytes ?? maxBytes;
      if (!Number.isInteger(limit) || limit < 1 || limit > maxBytes)
        throw new Error("maxBytes must be an integer from 1 to 8192");
      return call({ op, block, maxBytes: limit }, signal);
    }
    case "close":
      return call({ op, block }, signal);
    default:
      throw new Error("Unknown Rex operation");
  }
}
