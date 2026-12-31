#!/bin/bash
# Work out a model's hands again and look: ./grips.sh <model> "<grip grip ...>" <view> [view ...]
cd "$(dirname "$0")"
m="$1"; g="$2"; shift 2
python3 build.py "$m" --grips | grep grip && python3 posed.py "$m" $g > /dev/null && node view.mjs "$m+h" "$@" --w 1100 --h 620 | tail -n +2
