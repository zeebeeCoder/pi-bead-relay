import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(
  new URL("../scripts/check-structure.js", import.meta.url),
);

function run(t, content, extension = "js") {
  const dir = mkdtempSync(join(tmpdir(), "relay-format-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, `sample file.${extension}`);
  writeFileSync(file, content);
  return spawnSync(process.execPath, [checker, file], { encoding: "utf8" });
}

for (const [label, boundary] of Object.entries({
  declaration: "function helper() {}",
  arrow: "const helper = () => {};",
  expression: "const helper = function () {};",
  lifecycle: 'pi.on("end", stop);',
  tool: "pi.registerTool({});",
})) {
  test(`${label} needs space on both sides inside a block`, (t) => {
    const result = run(
      t,
      `function main() {\nstart();\n${boundary}\nfinish();\n}`,
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /sample file.js:3: add a blank line/);
    assert.match(result.stderr, /sample file.js:4: add a blank line/);
  });
}

test("attached docs and ordinary sibling statements pass", (t) => {
  const result = run(
    t,
    "start();\nfinish();\n\n/** Doc */\nexport function helper() {}\n",
  );
  assert.equal(result.status, 0, result.stderr);
});

test("blank lines inside a comment do not count as spacing", (t) => {
  const result = run(
    t,
    "start();\n/** first\n\nlast */\nexport function helper() {}",
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sample file.js:5:/);
});

test("CommonJS registrations with a real blank line pass", (t) => {
  const result = run(
    t,
    "pi.registerTool({});\r\n\r\npi.registerTool({});",
    "cjs",
  );
  assert.equal(result.status, 0, result.stderr);
});
