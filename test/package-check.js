// Real npm artifacts + the installed Pi resource loader. No registry, install,
// Pi session, Rex invocation, provider call or project/user settings changes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const self = fileURLToPath(import.meta.url),
  repo = dirname(dirname(self));
const packages = {
  "pi-bead-relay": {
    dir: ".",
    entry: "src/index.js",
    runtime: [
      "src/index.js",
      "src/focus.js",
      "src/identity.js",
      "src/intent.js",
      "src/labels.js",
      "src/watch.js",
      "src/watch-source.js",
    ],
    tools: [
      "relay_set_focus",
      "relay_set_intent",
      "relay_status",
      "relay_stop",
      "relay_watch",
    ],
    peers: {},
  },
  "pi-rex-workspace": {
    dir: "rex-workspace",
    entry: "index.js",
    runtime: ["index.js", "workspace.js", "cli.js", "operation.lua"],
    tools: [
      "rex_close",
      "rex_list",
      "rex_open",
      "rex_read",
      "rex_send",
      "rex_split",
    ],
    peers: { "@earendil-works/pi-ai": "*", typebox: "*" },
  },
};

async function discover(name, cwd) {
  const { DefaultResourceLoader, VERSION } = await import(
    pathToFileURL(process.env.PI_SDK)
  );
  const agentDir = process.env.PI_CODING_AGENT_DIR,
    artifact = join(cwd, "package"),
    manifestPath = join(artifact, "package.json"),
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const { entry, tools, peers } = packages[name];
  assert.equal(manifest.name, name);
  assert.deepEqual(manifest.pi, { extensions: ["./" + entry] });
  assert.deepEqual(manifest.peerDependencies ?? {}, peers);
  assert.ok(manifest.keywords.includes("pi-package"));
  assert.deepEqual(manifest.dependencies ?? {}, {});
  // No physical copy from this checkout, an ancestor node_modules, or NODE_PATH.
  const fromArtifact = createRequire(manifestPath);
  for (const id of Object.keys(peers))
    assert.throws(() => fromArtifact.resolve(id), { code: "MODULE_NOT_FOUND" });
  assert.equal(agentDir, join(cwd, "home", "agent"));
  writeFileSync(
    join(agentDir, "settings.json"),
    JSON.stringify({ packages: [artifact] }),
    { flag: "wx", mode: 0o600 },
  );
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const { extensions, errors, warnings } = loader.getExtensions();
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings ?? [], []);
  // SDK built-ins aren't resources from either artifact.
  const external = extensions.filter((x) => x.sourceInfo?.source !== "builtin");
  assert.equal(external.length, 1);
  const [x] = external;
  assert.equal(x.resolvedPath, join(artifact, entry));
  assert.equal(x.sourceInfo.origin, "package");
  const registered = [...x.tools.keys()].sort();
  assert.deepEqual(registered, tools);
  const relay = name === "pi-bead-relay";
  assert.deepEqual([...x.commands.keys()], relay ? ["relay"] : []);
  if (relay) assert.ok(x.handlers.has("session_shutdown"));
  console.log(
    JSON.stringify({
      version: VERSION,
      package: name,
      entry: x.resolvedPath,
      origin: x.sourceInfo.origin,
      tools: registered,
    }),
  );
}

function packAndCheck(sdk) {
  const root = realpathSync(mkdtempSync("/tmp/pbr-package-check-"));
  for (const [name, { dir, runtime }] of Object.entries(packages)) {
    const source = join(repo, dir),
      cwd = join(root, name),
      home = join(cwd, "home"),
      agentDir = join(home, "agent");
    mkdirSync(agentDir, { recursive: true });
    const env = {
      ...process.env,
      HOME: home,
      PI_SDK: sdk,
      PI_CODING_AGENT_DIR: agentDir,
      PI_OFFLINE: "1",
      NODE_PATH: "",
      npm_config_cache: join(home, "npm-cache"),
    };
    delete env.PI_SUBAGENT_RUN_DIR; // Test installation for a fresh coordinator.
    const [pack] = JSON.parse(
      execFileSync(
        "npm",
        [
          "pack",
          "--offline",
          "--ignore-scripts",
          "--json",
          "--pack-destination",
          cwd,
          ".",
        ],
        { cwd: source, env, encoding: "utf8" },
      ),
    );
    assert.equal(pack.name, name);
    for (const { path } of pack.files) {
      assert.ok(
        [...runtime, "package.json", "README.md"].includes(path),
        `${name}: unexpected packed file ${path}`,
      );
    }
    execFileSync("tar", ["-xzf", join(cwd, pack.filename), "-C", cwd], { env });
    if (name === "pi-rex-workspace") {
      assert.deepEqual(
        readFileSync(join(cwd, "package/operation.lua")),
        readFileSync(join(source, "operation.lua")),
      );
    }
    console.log(`${name}: ${pack.integrity}`);
    execFileSync(process.execPath, [self, "discover", name], {
      cwd,
      env,
      stdio: "inherit",
    });
  }
}

if (!process.env.PI_SDK)
  throw Error(
    "Set PI_SDK to the installed pi-coding-agent/dist/index.js (no dependency installation)",
  );
if (process.argv[2] === "discover")
  await discover(process.argv[3], realpathSync(process.cwd()));
else packAndCheck(realpathSync(resolve(process.env.PI_SDK)));
