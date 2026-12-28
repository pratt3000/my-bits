#!/usr/bin/env bash
# Fetch CC0 texture maps from Poly Haven into a scratch directory (never into the repo).
#   tools/texfetch.sh <outdir> <res: 1k|2k> <maps: e.g. "Diffuse nor_gl Rough Displacement"> <asset id>...
# Files land as <outdir>/<id>/<map>.jpg. Downloads are data, not code: nothing here is executed.
set -u
out=$1; res=$2; maps=$3; shift 3
UA="bit-texture-fetch/1.0"
for id in "$@"; do
  mkdir -p "$out/$id"
  [ -s "$out/$id/files.json" ] || curl -sS -m 40 -A "$UA" -o "$out/$id/files.json" "https://api.polyhaven.com/files/$id" || { echo "$id: no file list"; continue; }
  for m in $maps; do
    [ -s "$out/$id/$m.jpg" ] && continue
    url=$(python3 -I -c 'import json,sys
d=json.load(open(sys.argv[1])); m=d.get(sys.argv[2]) or {}
r=m.get(sys.argv[3]) or {}
print((r.get("jpg") or {}).get("url",""))' "$out/$id/files.json" "$m" "$res")
    if [ -z "$url" ]; then echo "$id: no $m at $res"; continue; fi
    curl -sS -m 90 --retry 2 -A "$UA" -o "$out/$id/$m.jpg" "$url" || echo "$id: $m failed"
  done
  echo "$id: $(ls "$out/$id" | tr '\n' ' ')"
done
