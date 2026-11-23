#!/bin/bash
set -euo pipefail
# Secure-ish parallel range download for large model files. Intended for the
# self-hosted model setup script, not for user recordings.
URL="${1:?url}"; OUT="${2:?out}"; PARTS="${3:-12}"
mkdir -p "$(dirname "$OUT")"
if [ -f "$OUT" ]; then echo "Already exists: $OUT"; exit 0; fi
TMP="${OUT}.parts"
rm -rf "$TMP"; mkdir -p "$TMP"
SIZE=$(curl -L -sI --max-time 40 "$URL" | tr -d '\r' | awk 'tolower($1)=="content-length:"{v=$2} END{print v}')
if [ -z "${SIZE:-}" ] || [ "$SIZE" -lt 1000 ]; then echo "No content length for $URL"; exit 1; fi
echo "Downloading $(basename "$OUT") ($((SIZE/1024/1024)) MB) in $PARTS parts"
CHUNK=$(( (SIZE + PARTS - 1) / PARTS ))
pids=()
for i in $(seq 0 $((PARTS-1))); do
  START=$(( i * CHUNK )); END=$(( START + CHUNK - 1 )); [ "$END" -ge "$SIZE" ] && END=$((SIZE-1))
  (
    for attempt in 1 2 3 4 5; do
      curl -L --fail --retry 3 --retry-delay 2 -sS -r "$START-$END" -o "$TMP/part-$i" "$URL" && break
      echo "Retry part $i ($attempt)" >&2; sleep 2
    done
  ) &
  pids+=($!)
done
fail=0
for pid in "${pids[@]}"; do wait "$pid" || fail=1; done
[ "$fail" -eq 0 ] || { echo "One or more parts failed"; exit 1; }
: > "$OUT"
for i in $(seq 0 $((PARTS-1))); do cat "$TMP/part-$i" >> "$OUT"; done
GOT=$(wc -c < "$OUT" | tr -d ' ')
if [ "$GOT" -ne "$SIZE" ]; then echo "Size mismatch: $GOT != $SIZE"; exit 1; fi
rm -rf "$TMP"
echo "Done $(basename "$OUT") ($((GOT/1024/1024)) MB)"
