#!/usr/bin/env bash
# Build `wasm/jolt.js` from the sources of a pinned Jolt release and `jolt.cpp`. Needs Emscripten 7.0.5 on the PATH.
# The result is committed, so only a change here or in `jolt.cpp` needs this script.
set -euo pipefail
version=5.6.0
sum=6e069ee0172478cc78182047aac87e5310ba14a67a53348ae14cc37801fd3f8e
here=$(cd "$(dirname "$0")" && pwd)
cache=${JOLT_CACHE:-$here/.cache}
source=$cache/jolt-$version

mkdir -p "$cache"
if [ ! -d "$source" ]; then
  curl -fsSL "https://codeload.github.com/jrouwe/JoltPhysics/tar.gz/refs/tags/v$version" -o "$cache/jolt.tgz"
  echo "$sum  $cache/jolt.tgz" | sha256sum -c -
  mkdir "$source.part"
  tar xzf "$cache/jolt.tgz" --strip-components=1 -C "$source.part"
  # A cast of Jolt that stops getting closer says that it hit, also when it is far from what it says it hit.
  # In its continuous collision, a triangle has a front only, a body whose center of mass is off its middle misses hits, what is hit depends on the age of the tree of the bodies,
  # a body that moves itself is hit off its place, so it spins and loses energy,
  # a cone has no size, and a small hull loses its small faces. A joint goes past its limit before the limit holds, a hinge turns bodies around their centers,
  # and one that is bent past 90 degrees pushes with the impulse of another axis. For the plane, it solves the two points of a contact together, as
  # tall towers need, and lets `flat.h` see what the continuous collision hits. For land, it does not make one contact of two on different pieces.
  patch -d "$source.part" -p1 < "$here/jolt.patch"
  mv "$source.part" "$source"
fi

# Every page of a match has to get the same bits, so no fused operations and no math from the host.
flags="-O3 -std=c++17 -DNDEBUG -DJPH_CROSS_PLATFORM_DETERMINISTIC -DJPH_DISABLE_CUSTOM_ALLOCATOR -DJPH_OBJECT_LAYER_BITS=16
  -fno-rtti -fno-exceptions -ffp-contract=off -ffp-model=precise -msimd128 -msse4.2 -I$source"
objects=$cache/objects
if [ ! -f "$cache/libjolt.a" ]; then
  mkdir -p "$objects"
  export flags objects source
  find "$source/Jolt" -name '*.cpp' -print0 | xargs -0 -P "$(nproc)" -I{} bash -c \
    'name=${1#"$source"/}; em++ $flags -c "$1" -o "$objects/${name//\//_}.o"' _ {}
  emar rcs "$cache/libjolt.a" "$objects"/*.o
fi

# The contacts of a tick are read from Jolt's cache, which is private.
em++ $flags -fno-access-control "$here/jolt.cpp" "$cache/libjolt.a" -o "$cache/jolt.wasm" \
  -sSTANDALONE_WASM --no-entry -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=33554432 -sMAXIMUM_MEMORY=4294967296 -sSTACK_SIZE=2097152
node "$here/embed.mjs" "$cache/jolt.wasm" "$here/../wasm/jolt.js" "$version"
