import { execFile } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const script = fileURLToPath(new URL("./operation.lua", import.meta.url));
export const blockId = /^block:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;

export async function call(request, signal) {
  signal?.throwIfAborted();
  const { REX_SERVER, XDG_RUNTIME_DIR, REX_BLOCK: origin } = process.env;
  const endpoint =
    REX_SERVER ??
    (isAbsolute(XDG_RUNTIME_DIR ?? "")
      ? `unix://${join(XDG_RUNTIME_DIR, "rex", "server.sock")}`
      : undefined);
  if (!endpoint?.startsWith("unix:///") || !blockId.test(origin))
    throw new Error("Need a local Rex Unix endpoint and full REX_BLOCK");
  const args = [
    "--autostart=false",
    "--timeout",
    "4s",
    "-S",
    endpoint,
    "do",
    "-s",
    origin,
    "--json",
    script,
    "--args",
    JSON.stringify(request),
  ];
  try {
    const { stdout } = await exec("rex", args, { timeout: 6000, signal });
    return JSON.parse(stdout);
  } catch (error) {
    // Neither the command line nor the Rex error is safe to echo (argv/input).
    if (error.stderr?.includes("block outside local Rex session"))
      throw new Error("Block not found in this local Rex session");
    throw new Error("Rex request failed; inspect before retrying a mutation");
  }
}
