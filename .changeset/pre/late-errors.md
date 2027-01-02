---
"arcadekit": patch
---

Two mistakes are now found early, or are none any more.

- What only `make` can do, such as `Audio.cue` or `Node.state`, no longer compiles in the callback of `Node.group` or in `wire` of `Player.each` and `Seat.each`. It failed when the first member was made, with `Service not found: arcadekit/Node/Making`. A program without types is told the name of the audio call and where it belongs. Put the call in the `make` of the member.
- `Node.all` works from the start: in the `gain` of an `Audio.mix`, in `Mode.enter` of the first mode, and in the `make` of a page. It failed with `reading 'freed'` until the root was made. A page leaves out nodes that are still being made.
