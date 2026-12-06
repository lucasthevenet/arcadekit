#!/usr/bin/env bash
# Runs publint and @arethetypeswrong/cli on each published package, then
# tooling/lint/consumer.ts on a program that installs them all, and compiles what it writes.
# Packs each package with bun first, so the checks see exactly what npm would get
# (only `files` included), and fails on a package.json in a tarball that still holds a
# `workspace:` range, which no one could install. Build first:
#   bun run build:packages && bun run lint:packages
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

consumer="$out/consumer"
mkdir -p "$consumer"
echo '{ "type": "module" }' >"$consumer/package.json"

failed=()
for name in arcadekit net relay-cloudflare three effect-ui; do
  dir="$root/packages/$name"
  tarball="$(cd "$dir" && "$root/node_modules/.bin/bun" pm pack --quiet --destination "$out" | tail -n 1)"
  if tar -xzOf "$tarball" package/package.json | grep -q '"workspace:'; then
    failed+=("workspace-range($name)")
  fi
  installed="$consumer/node_modules/$(node -p "require('$dir/package.json').name")"
  mkdir -p "$installed"
  tar -xzf "$tarball" -C "$installed" --strip-components=1
  if ! "$root/node_modules/.bin/publint" run "$tarball" --strict; then
    failed+=("publint($name)")
  fi
  if ! "$root/node_modules/.bin/attw" "$tarball" --profile esm-only --no-emoji; then
    failed+=("attw($name)")
  fi
done

# The peers, at the versions the workspace locks.
for peer in effect @effect/platform-browser three @types/three; do
  mkdir -p "$(dirname "$consumer/node_modules/$peer")"
  ln -s "$(readlink -f "$root/packages/three/node_modules/$peer")" "$consumer/node_modules/$peer"
done
mkdir -p "$consumer/node_modules/@effect"
ln -s "$(readlink -f "$root/packages/effect-ui/node_modules/@effect/ui")" "$consumer/node_modules/@effect/ui"
# Every entry but @arcadekit/net/Relay/Cloudflare loads with no Alchemy installed, as a game that
# hosts no relay installs none. Then Alchemy, for the game's relay that consumer.ts writes.
if ! node "$root/tooling/lint/consumer.ts" "$consumer"; then
  failed+=("consumer(run time)")
fi
for peer in alchemy @alchemy.run/cloudflare; do
  mkdir -p "$(dirname "$consumer/node_modules/$peer")"
  ln -s "$(readlink -f "$root/packages/net/node_modules/$peer")" "$consumer/node_modules/$peer"
done
mkdir -p "$consumer/node_modules/@cloudflare"
ln -s "$(readlink -f "$root/packages/relay-cloudflare/node_modules/@cloudflare/workers-types")" "$consumer/node_modules/@cloudflare/workers-types"
if ! "$root/node_modules/.bin/tsc" -p "$consumer"; then
  failed+=("consumer(types)")
fi
if ! "$root/node_modules/.bin/tsc" -p "$consumer/relay"; then
  failed+=("consumer(relay types)")
fi
if ! "$root/node_modules/.bin/tsc" -p "$consumer/cloudflare"; then
  failed+=("consumer(cloudflare types)")
fi

if ((${#failed[@]} > 0)); then
  echo "Failed: ${failed[*]}" >&2
  exit 1
fi
echo "arcadekit, @arcadekit/net, @arcadekit/relay-cloudflare, @arcadekit/three and @arcadekit/effect-ui pass publint, attw and the consumer check."
