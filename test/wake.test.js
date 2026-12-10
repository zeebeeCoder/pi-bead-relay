import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { wakeLab } from "./wake-lab.js";

test("WL1: fenced native changes on a scratch embedded ledger reach the coordinator's Pi API", async (t) => {
  const f = await wakeLab(t);
  const epic = await f.create("--type", "epic", "Scope");
  const doneBefore = await f.create("--parent", epic, "Already closed");
  await f.bd("close", doneBefore);
  const target = await f.create("--parent", epic, "Ordinary build task");
  const first = await f.create("--parent", epic, "First prerequisite");
  const chained = await f.create("--parent", epic, "Unblocked by target");
  const last = await f.create("External prerequisite");
  const related = await f.create("Related only");
  const outsideEpic = await f.create("--type", "epic", "Elsewhere");
  const outside = await f.create("--parent", outsideEpic, "Other target");
  const other = await f.create("--parent", outsideEpic, "Other blocker");
  const branch = await f.create("--parent", epic, "Branch");
  const nested = await f.create("--parent", branch, "Grandchild");
  await f.bd("dep", "add", target, first);
  await f.bd("dep", "add", target, last);
  await f.bd("dep", "add", target, related, "--type", "relates-to");
  await f.bd("dep", "add", chained, target);
  await f.bd("dep", "add", outside, other);
  await f.bd("dep", "add", nested, other);

  const ready = async () =>
    (await f.json("ready", "--parent", epic, "--limit", "0")).some(
      (i) => i.id === target,
    );

  const blockers = async () =>
    (await f.json("blocked", "--parent", epic)).find((i) => i.id === target)
      ?.blocked_by ?? [];

  assert.deepEqual((await blockers()).sort(), [first, last].sort());
  assert.equal(await ready(), false);
  assert.deepEqual(await f.tool("status"), { phase: "stopped" });
  const started = await f.tool("watch", { epic });
  assert.equal(started.phase, "watching");
  let cursor = (await f.journal(0)).at(-1).seq;
  assert.equal(started.cursor, cursor);
  await assert.rejects(
    f.tool("watch", { epic: outsideEpic }),
    /already configured/,
  );
  assert.deepEqual(await f.command("status"), started);
  assert.deepEqual(f.messages, [], "no wake from history");
  const expected = [];

  function wake(bead, reason) {
    expected.push({
      message: {
        customType: "relay-wake",
        display: true,
        details: { epic, bead, reason },
        content: `[relay-wake] Reread ${bead} in ${epic}: ${reason}.`,
      },
      options: {
        deliverAs: reason === "blocked" ? "steer" : "followUp",
        triggerTurn: true,
      },
    });
  }

  function wakeBatch(changes) {
    const summary = changes
      .map(({ bead, reason }) => `${bead} ${reason}`)
      .join(", ");
    expected.push({
      message: {
        customType: "relay-wake",
        display: true,
        details: { epic, changes },
        content: `[relay-wake] Reread ${epic}: ${summary}.`,
      },
      options: {
        deliverAs: changes.some((c) => c.reason === "blocked")
          ? "steer"
          : "followUp",
        triggerTurn: true,
      },
    });
  }

  async function step(label, ...args) {
    await f.bd(...args);
    const entries = await f.journal(cursor);
    assert.ok(entries.length, `No committed journal input: ${label}`);
    cursor = entries.at(-1).seq;
    await f.drain(cursor);
    assert.deepEqual(f.messages, expected, label);
    return entries;
  }

  await step("comment", "comments", "add", target, "fixture text never sent");
  await step(
    "self bookkeeping",
    "--actor",
    "coordinator",
    "update",
    target,
    "--set-metadata",
    "progress=observed",
  );
  await step(
    "unrelated epic and nested grandchild become ready",
    "close",
    other,
  );
  await step("related close", "close", related);
  wake(first, "closed");
  await step("direct child closes while target still blocked", "close", first);
  assert.deepEqual(await blockers(), [last]);
  assert.equal(await ready(), false);
  wake(target, "ready");
  const final = await step("last blocker closes", "close", last);
  assert.deepEqual(await blockers(), []);
  assert.equal(await ready(), true);
  const closure = final.find(
    (row) => row.op === "close" && row.issue_id === last,
  );
  assert.ok(closure);
  f.replay(closure);
  await step(
    "same journal row offered again",
    "comments",
    "add",
    target,
    "drain barrier",
  );
  assert.equal(f.replays(), 1);

  wake(target, "blocked");
  await step("explicit hold", "update", target, "--status", "blocked");
  await step("still held", "update", target, "--set-metadata", "progress=held");
  await step("outside explicit hold", "update", outside, "--status", "blocked");
  wake(target, "ready");
  await step(
    "native ready after explicit hold lifted",
    "update",
    target,
    "--status",
    "open",
  );
  await step(
    "adding a dependency without a status change is silent",
    "dep",
    "add",
    target,
    outside,
  );
  assert.equal((await f.json("show", target))[0].status, "open");
  const [created] = await step(
    "creating an already dependency-blocked child is silent",
    "create",
    "--parent",
    epic,
    "--deps",
    outside,
    "Waiting on other work",
  );
  const waiting = created.issue_id;
  assert.ok(
    (await f.json("blocked", "--parent", epic)).some(
      (i) => i.id === waiting && i.blocked_by.includes(outside),
    ),
  );
  wake(waiting, "blocked");
  await step(
    "explicit hold on dependency-blocked child",
    "update",
    waiting,
    "--status",
    "blocked",
  );
  wake(target, "ready");
  await step("edge removed", "dep", "remove", target, outside);
  wakeBatch([
    { bead: target, reason: "closed" },
    { bead: chained, reason: "ready" },
  ]);
  await step(
    "closing a direct child that unblocks another coalesces into one wake",
    "close",
    target,
  );
  wake(epic, "blocked");
  await step("epic hold", "update", epic, "--status", "blocked");

  if (process.env.PI_SDK) {
    const { SessionManager, convertToLlm } = await import(
      pathToFileURL(process.env.PI_SDK)
    );
    const sm = SessionManager.inMemory();
    const readyWake = f.messages.find(
      (m) =>
        m.message.details.bead === target &&
        m.message.details.reason === "ready",
    );
    const { customType, content, display, details } = readyWake.message;
    sm.appendCustomMessageEntry(customType, content, display, details);
    const visible = convertToLlm(sm.buildSessionContext().messages).at(-1);
    assert.equal(visible.role, "user");
    assert.deepEqual(visible.content, [
      {
        type: "text",
        text: `[relay-wake] Reread ${target} in ${epic}: ready.`,
      },
    ]);
  }
  assert.deepEqual(await f.tool("stop"), { phase: "stopped" });
  assert.equal((await f.command("watch " + epic)).phase, "watching");
  assert.deepEqual(await f.command("stop"), { phase: "stopped" });
  await f.tool("watch", { epic });
  const barrier = f.pauseNextTail();
  const signal = await barrier.entered;
  const stopping = f.shutdown();
  try {
    assert.equal(signal.aborted, true, "shutdown aborts the in-flight read");
  } finally {
    barrier.release();
    await stopping;
  }
  assert.deepEqual(await f.tool("status"), { phase: "stopped" });
  assert.deepEqual(
    f.messages,
    expected,
    "restart is silent; shutdown joins the watcher",
  );
});
