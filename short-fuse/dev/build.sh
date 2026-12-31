#!/bin/bash
# Assemble main.js from dev/src/NN-*.js (name order), syntax-check it and run the upload lint.
#   dev/build.sh            -> ../main.js
#   dev/build.sh out.js     -> another file (the lint still reads ../plethora.json)
set -e
D="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$D/../main.js}"
TMP="$D/shots/.build-check.js"
mkdir -p "$D/shots"
cat "$D"/src/[0-9]*.js > "$TMP"
[ -n "$NOREPACK" ] || node "$D/tools/repack.mjs" "$TMP"        # the packed data, more tightly (NOREPACK=1 leaves it as base64)
node --check "$TMP" || { echo "syntax error (see above, line numbers are in $TMP); $OUT left untouched"; exit 1; }
mv "$TMP" "$OUT"
node "$D/lint.mjs" "$OUT" "$D/../plethora.json"
echo "built $(wc -c < "$OUT") bytes, $(wc -l < "$OUT") lines -> $OUT"
