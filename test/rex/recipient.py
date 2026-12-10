"""Disposable child of a shell; report only this fixture's identity, never execute input."""
import json
import os
import sys
from pathlib import Path

pid = os.getpid()
Path('ready.tmp').write_text(json.dumps(dict(block=os.environ['REX_BLOCK'], pid=pid, parent=os.getppid())))
Path('ready.tmp').replace('ready')
for line in sys.stdin:
    print('OLDEST-RL2')
    for _ in range(160):
        print('warm line ' + '"雪"\\' * 12)
    print('CHILD:' + line.rstrip('\r\n').upper(), flush=True)
