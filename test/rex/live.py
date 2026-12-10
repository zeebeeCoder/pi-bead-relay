"""RL2@1: exercise registered tools on one fresh, independently identified background block."""
import json
import os
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / 'test/rex'


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def until(check, message):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(.05)
    raise RuntimeError(message)


def gone(pid):
    try:
        os.kill(pid, 0)
        return False
    except ProcessLookupError:
        return True


def smoke(work):
    endpoint, origin = os.environ['REX_SERVER'], os.environ['REX_BLOCK']
    require(endpoint.startswith('unix:///') and origin.startswith('block:'), 'need a local Rex caller')
    env = {k: os.environ[k] for k in ('HOME', 'PATH', 'REX_SERVER', 'REX_BLOCK')}
    env.update(PI_CODING_AGENT_DIR=str(work / 'agent'), PI_OFFLINE='1')

    def rex(*args):
        raw = subprocess.check_output(['rex', '--autostart=false', '-S', endpoint, *args], env=env, timeout=8)
        return json.loads(raw)

    def tool(op, **args):
        # Each call starts a clean Pi. No persisted model or tool transcripts.
        name = 'rex_' + op
        cmd = ['pi', '--offline', '--mode', 'json', '-p', '--no-session', '--no-builtin-tools',
               '--no-extensions', '--no-skills', '-e', str(ROOT / 'rex-workspace'),
               '-e', str(FIXTURE / 'scripted-provider.js'), '--model', 'rl-script/local',
               json.dumps([dict(name=name, args=args)])]
        raw = subprocess.check_output(cmd, env=env, cwd=work, timeout=25, stderr=subprocess.DEVNULL)
        events = [json.loads(line) for line in raw.splitlines() if line.startswith(b'{')]
        ends = [e for e in events if e['type'] == 'tool_execution_end']
        require(len(ends) == 1 and ends[0]['toolName'] == name and not ends[0]['isError'], f'{name} failed')
        return ends[0]['result']['details']

    who = rex('whoami', '--json')
    require(who['endpoint'] == endpoint and who['principal']['transport'] == 'unix'
            and who['block_id'] == origin, 'local Rex origin not confirmed')
    session = who['session_id']

    def blocks():
        return rex('block', 'ls', '-s', session, '--json')['blocks']

    def focus():
        view = rex('session', 'inspect', session, '--json')
        active = view['active_window_id']
        return active, next(w['focused_block_id'] for w in view['windows'] if w['window_id'] == active)

    original = blocks()
    old_blocks = {b['block_id'] for b in original}
    old_windows = {b.get('window_id') for b in original}
    old_focus = focus()
    label = 'rl2-' + uuid.uuid4().hex

    def fixtures():
        return [b for b in blocks() if b['label'] == label and b['host_id'] == who['host_id']
                and b['block_id'] not in old_blocks and b.get('window_id') not in old_windows]

    try:
        address = tool('open', cwd=str(work), label=label, argv=[
            '/bin/sh', '-c', '"$1" -I "$2"; :', 'rl2', sys.executable, str(FIXTURE / 'recipient.py')])
        fresh = fixtures()
        require(len(fresh) == 1 and fresh[0]['block_id'] == address['block']
                and fresh[0]['window_id'] == address['window'] and address['session'] == session, 'not a fresh fixture')
        block = address['block']
        ready = work / 'ready'
        until(ready.exists, 'recipient did not start')
        recipient = json.loads(ready.read_text())
        require(recipient['block'] == block and focus() == old_focus, 'wrong recipient or focus')
        listing = tool('list')
        require(listing['session'] == session and any(b['block'] == block and b['label'] == label
                for b in listing['blocks']), 'fixture missing in rex_list')
        payload = 'snow-雪-' + uuid.uuid4().hex[:8]
        tool('send', block=block, text=payload, enter=True)
        marker = 'CHILD:' + payload.upper()

        def read_reply():
            view = tool('read', block=block)
            return view if marker in view['output'] else None

        view = until(read_reply, 'missing recent child reply in scrollback tail')
        full = rex('api', 'call', '-s', session, 'com.superlogical.terminal.format',
                   json.dumps(dict(block_id=block, args=dict(format='text', trim=True, unwrap=True))))['content'].encode()
        require(len(full) > 8192 and b'OLDEST-RL2' in full, 'fixture did not fill scrollback')
        require(view['truncated'] and view['output'] == full[-8192:].decode('utf-8', 'ignore'),
                'default read is not the latest complete UTF-8 characters')
        require(view['process']['child']['pid'] == recipient['parent']
                and Path(view['process']['child']['cwd']).resolve() == work, 'wrong terminal process')
        # Force the byte offset into the middle of the final multi-byte character.
        limit = len(full) - full.rindex('雪'.encode()) - 1
        small = tool('read', block=block, maxBytes=limit)
        require(small['truncated'] and small['output'] == full[-limit:].decode('utf-8', 'ignore'),
                'small tail starts with a partial character')
        require(tool('close', block=block)['closed'] == block, 'wrong close receipt')
        until(lambda: all(b['block_id'] != block for b in blocks()), 'fixture block survived close')
        until(lambda: gone(recipient['pid']) and gone(recipient['parent']), 'fixture process survived close')
        require(focus() == old_focus, 'focus changed')
    finally:
        # Recover an open whose receipt was lost. Never close by label, position or focus.
        remaining = fixtures()
        if remaining:
            require(len(remaining) == 1, 'ambiguous fixture; refusing cleanup')
            rex('api', 'call', '-s', session, 'block.close',
                json.dumps(dict(block_id=remaining[0]['block_id'], undoable=False)))
            until(lambda: not fixtures(), 'fixture cleanup failed')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='pbr-rl2-') as tmp:
        smoke(Path(tmp).resolve())
    print('RL2@1 PASS: >8 KiB tail, UTF-8 boundary, process and child reply verified; focus unchanged; 0 fixture blocks or processes remain')
