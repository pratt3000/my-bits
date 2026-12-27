#!/bin/bash
# Fetch the pinned libraries and fonts the harness serves locally (not committed).
# The game itself loads them from Plethora's registry through ctx.importModule / ctx.loadFont.
set -e
cd "$(dirname "$0")/harness/vendor"
get() { # url sha256 out
  if [ -f "$3" ] && [ "$(sha256sum "$3" | cut -d' ' -f1)" = "$2" ]; then return; fi
  curl -sS -m 120 -o "$3" "$1"
  got=$(sha256sum "$3" | cut -d' ' -f1)
  [ -z "$2" ] || [ "$got" = "$2" ] || { echo "sha256 mismatch for $3: $got"; exit 1; }
  echo "fetched $3 ($(wc -c < "$3") bytes)"
}
get https://libs.plethora.studio/three/0.164.1/three.module.js a97ec6852978949b7941c070b81292b842473a37549222353fa0a70c18d7285a three.module.js
curl -sS -m 60 -o libraries.json https://agent.plethora.studio/v1/agent/libraries.json
python3 - <<'PY'
import json, subprocess, hashlib, os
d = json.load(open('libraries.json'))
d = d.get('data', d)
want = {('bebas-neue', '400', 'normal'), ('inter', '400', 'normal'), ('inter', '600', 'normal'), ('inter', '700', 'normal'),
        ('space-grotesk', '300 700', 'normal'), ('space-mono', '400', 'normal'), ('space-mono', '700', 'normal')}
for f in d['fontRegistry']['fonts']:
    key = (f['name'], str(f['weight']), f['style'])
    if key not in want: continue
    out = 'font-%s-%s-%s.%s' % (f['name'], str(f['weight']).replace(' ', '_'), f['style'], f['url'].rsplit('.', 1)[-1])
    sha = f['sha256'].split(':')[-1]
    if os.path.exists(out) and hashlib.sha256(open(out, 'rb').read()).hexdigest() == sha: continue
    subprocess.check_call(['curl', '-sS', '-m', '120', '-o', out, f['url']])
    got = hashlib.sha256(open(out, 'rb').read()).hexdigest()
    assert got == sha, 'sha256 mismatch for ' + out
    print('fetched', out, os.path.getsize(out))
PY
ls -la
