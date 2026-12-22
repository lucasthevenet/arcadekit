---
"arcadekit": minor
---

Add `Inspect`, `Profile` and `Colliders`: the inspector over a tree of the scene kernel, beside the old `Inspector` and `Profiler`.

`Inspect.mount(source, options)` mounts the panel over a handle from `Screen.attach` or over a bare `Session.Running`. It shows the whole tree — the page's own local scenes and the sessions under them, each with its model, props, place and random state — the ECS world of any node that has one, the events and messages of each tick, a window of history to scrub, the profile, the network samples of an online session, and solver geometry over your own canvas. The transport's picker says which part of the tree the panel reads, because a session carries the clock, the checkpoint and the recording that belong to it: **Checkpoint** saves the selected tick of the selected session for `Session.run(value, { checkpoint })`, **Replay** writes what the session recorded, and **Load** browses a checkpoint or a recording from disk against that session's logic without touching the live game.

`Profile.attach(source, options)` is the profiler without a panel, for a bench or a test: the same `Report` the panel downloads, now `format: 2`, with one entry per node that ran and the host-measured cost of each tick and display frame. `Profile.traffic()` wraps a `Transport.Connection` to count bytes. `Colliders.lines(scene, world)` reads the solver geometry of one node's world, and `Inspect.mount`'s `collisions` draws it over the canvas your page already owns.

The kernel gains one seam for all of this, and no hooks: a session, a local tree and a browser host each take `watch(open)`, asked once before a tick for the `Probe` the kernel already fills, so a game nobody watches pays one call a tick and allocates nothing more. One tool watches one tree at a time; a second `Inspect.mount` or `Profile.attach` fails with `Unavailable`. `Screen.attach` now returns a `clock` that pauses, steps and reports what each tick and frame cost, and `Screen.drive(handle, element, options)` runs the display loop `Screen.run` always ran, so a tool can mount between the two.

These names are additive: `Inspector` and `Profiler` are unchanged. A later release renames `Inspect` to `Inspector`, `Profile` to `Profiler` and `Colliders` to `Collisions`.
