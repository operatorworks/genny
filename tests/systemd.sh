#!/usr/bin/env bash
# Disposable Linux user-service drill. Requires a functioning systemd user manager.
set -euo pipefail
node=$(command -v node)
for scenario in kill watchdog generate describe; do
  dir=$(mktemp -d)
  unit=genny-drill-$$-$scenario
  cleanup() { systemctl --user stop "$unit" || true; }
  trap cleanup EXIT
  "$node" --import tsx --input-type=module -e 'import {makeVisionConfig} from "./tests/fixtures/profiles.ts";makeVisionConfig(process.argv[1])' "$dir"
  if [[ $scenario = kill || $scenario = watchdog ]]; then echo detach > "$dir/mode"; fi
  systemd-run --user --unit="$unit" --working-directory="$PWD" \
    -p KillMode=control-group -p Restart=on-failure -p RestartSec=1 \
    -E GENNY_DATA="$dir/data" -E GENNY_SOCKET="$dir/api.sock" -E GENNY_OWNER=drill \
    -E GENNY_ORIGIN=https://drill.test -E GENNY_PROFILES="$dir/profiles.json" -E GENNY_TIMEOUT_MS=5000 \
    "$node" apps/server/dist/main.js
  api() {
    curl -fsS --unix-socket "$dir/api.sock" -H 'X-Genny-Owner: drill' -H 'Origin: https://drill.test' \
      -H 'Idempotency-Key: drill' -H 'Content-Type: application/json' "http://localhost/api/v1/$@"
  }
  for i in {1..60}; do [[ -S "$dir/api.sock" ]] && break; sleep 1; done
  if [[ $scenario = generate || $scenario = describe ]]; then
    "$node" tests/fixtures/cancel-drill.mjs "$dir" "$scenario"
    cleanup
    trap - EXIT
    echo "$scenario passed. Evidence in $dir"
    continue
  fi
  cmd='{"kind":"grid","draft":{"model":"qwen-image-21","freeText":"test","character":[],"pose":[],"scene":[],"savedPromptIds":[]}}'
  payload=$(api preview -d "$cmd" | "$node" -e 'const {digest,revision,directives}=JSON.parse(require("fs").readFileSync(0));console.log(JSON.stringify({command:JSON.parse(process.argv[1]),digest,expectedRevision:revision,directives}))' "$cmd")
  api batches -d "$payload" >/dev/null
  for i in {1..100}; do [[ -e "$dir/held" ]] && break; sleep .1; done
  test -e "$dir/held"
  echo check-lock > "$dir/mode"
  if [[ $scenario = kill ]]; then systemctl --user kill --kill-whom=main --signal=KILL "$unit"; fi
  for i in {1..60}; do [[ -e "$dir/released" ]] && break; sleep 1; done
  test -e "$dir/released" && test ! -e "$dir/overlap" || exit 1
  api batches | grep -q interrupted
  cleanup
  trap - EXIT
  echo "$scenario passed. Evidence in $dir"
done
