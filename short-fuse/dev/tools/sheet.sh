#!/bin/bash
# Contact sheet of look-dev frames: dev/tools/sheet.sh out.png cols frame1.png frame2.png ...
out="$1"; cols="$2"; shift 2
montage "$@" -tile "${cols}x" -geometry 300x+4+4 -background '#111' -fill '#ddd' -font DejaVu-Sans -pointsize 13 -label '%t' "$out" 2>/dev/null || montage "$@" -tile "${cols}x" -geometry 300x+4+4 -background '#111' "$out"
echo "sheet -> $out"
