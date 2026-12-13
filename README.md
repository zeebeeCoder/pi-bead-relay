# pi-bead-relay

Two independent extensions for the Pi coding agent: **Bead Relay** notifies the coordinator when work in a Beads epic becomes ready or explicitly blocked; **Rex Workspace** lets an agent operate terminal blocks in its current local Rex session. Neither extension automatically dispatches work.

## Quick start

Use Node.js 22.19+ and Pi (tested with 1.7.0). The relay needs the Beads CLI (`bd`, tested with 1.3.4); the workspace extension needs the Rex CLI (tested with preview.25).

```sh
git clone https://github.com/zeebeeCoder/pi-bead-relay.git
relay_dir="$(cd pi-bead-relay && pwd)"
# From the Beads project you want to watch, inside a local Rex session:
pi -e "$relay_dir" -e "$relay_dir/rex-workspace"
```

Omit either `-e` to load only the other package. These flags add to your usual extensions; add `--no-extensions` to load only the explicit paths. No global installation is needed.

### Everyday shell shortcut (optional)

For regular use, install `rex-workspace` globally so any Pi session in Rex has the `rex_*` tools, and keep the Beads relay opt-in for coordinator sessions via a shell function:

```sh
pi install "$relay_dir/rex-workspace"
```

```sh
# ~/.zshrc or ~/.bashrc
PBR_ROOT="/absolute/path/to/pi-bead-relay"

# Coordinator: global Pi (includes pi-rex-workspace) + opt-in Beads relay
pior() {
  command pi -e "$PBR_ROOT" "$@"
}

# Or, without installing rex-workspace globally:
# pior() { command pi -e "$PBR_ROOT" -e "$PBR_ROOT/rex-workspace" "$@"; }
```

## Coordinator identity and focus

Loading the relay opts a top-level Pi session into coordinator mode, even before a watch starts. Look below the editor for **◆ COORD** near the worker list. The header works without the subagent extension. Managed workers (`PI_SUBAGENT_RUN_DIR`) don't get coordinator UI, guidance or tools.

Once the mission is clear, the coordinator can call `relay_set_intent({text: "Orchestrator UX"})` (one line, up to 60 characters). This sets Pi's native session name if unnamed and labels the current block's default Rex **tab** `◆ COORD · Orchestrator UX`. It leaves existing names alone, including `/name` and custom tab labels. The pane label, other tabs and Beads are untouched. Rex is optional: the tool reports the two results separately. An unconfirmed tab change should be inspected, not blindly retried.

The coordinator can call `relay_set_focus({text: "Checking the handoff after resume"})` when the work changes. This is a short human-readable judgment, not a live count, grant, or change to the Beads graph. It doesn't rename the session or make another model request. Pi stores the focus on the current session branch. On reload or resume the previous focus is historical until the coordinator checks the live state and sets it again. A new session starts without a focus; `--no-session` doesn't save one to disk.

For extension upgrades on Pi 1.10.0, exit and resume with `pior --session <id>`: `/reload` can retain the previous module. After restart or `/reload`, start the watch again if needed. A restored label does **not** mean the watcher is running.

## Watch one epic

Enable the Beads events journal in the coordinator's ledger (`bd config set events-journal true`). Start the watcher from that workspace. A Pi subagent with `PI_SUBAGENT_RUN_DIR` set does not register relay tools or commands.

| Coordinator tool      | Operator command      | Effect                                                                                                 |
| --------------------- | --------------------- | ------------------------------------------------------------------------------------------------------ |
| `relay_watch({epic})` | `/relay watch <epic>` | Take a silent baseline and start observing. Stop the current watch before choosing another epic.       |
| `relay_status({})`    | `/relay status`       | Show the epic, phase and last drained journal cursor; `held` means polling stopped after a read error. |
| `relay_stop({})`      | `/relay stop`         | Abort and join the watcher. Session shutdown does this too.                                            |

The watcher polls `bd events tail --since`, rereads `bd show/list/ready/blocked` and checks the journal again before using that snapshot. A newly ready or closed direct child produces a `[relay-wake]` follow-up (multiple changes in one snapshot coalesce into one wake). Setting a direct child or the epic itself to explicit status `blocked` produces a steer, even if a prerequisite already blocks it. Either wake requests a turn; neither assigns work. Adding an unmet dependency is silent. Comments, metadata and changes outside the epic don't wake Pi unless the watched state actually changes. Messages contain IDs and the state, not journal text.

A wake summarizes the difference between stable observations, not every intermediate write. There is no replay on start, reload or journal retention gaps. Keep the same Beads branch and replica while watching; stop and restart after a sync or switch. Inspect the graph before acting.

## Rex workspace

[`pi-rex-workspace`](rex-workspace/README.md) lists, opens, splits, reads, sends to and closes warm blocks in the current Rex session. It does not depend on the relay.

## Verification

For development, run `npm ci`, then `npm test`. The Rex contract tests also require LuaJIT; the optional live smoke test requires Python 3 and a local Rex session.

- `npm run test:coordinator` — coordinator identity, guidance, focus and session restoration.
- `npm run test:wake` — real scratch embedded ledger; observes Pi's message API without starting Pi. Set `PI_SDK` to also check model-visible wake text with the installed SDK.
- `npm run test:rex` — deterministic Rex contract. `npm run test:rex:live` uses disposable blocks in a local Rex session.
- `PI_SDK=/absolute/path/to/pi-coding-agent/dist/index.js npm run test:packages` — pack both packages offline and load each artifact independently with the Pi resource loader. No provider calls or global installs.
