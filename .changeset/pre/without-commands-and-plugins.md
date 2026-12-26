---
"arcadekit": minor
---

`arcadekit/commands` and `arcadekit/plugins` are gone, because nodes do the work of both.

**Commands.** Run a request or a stream in a node of the page with `Node.fork`, which ends with its node. Where requests may overlap, make each one a node in a `Node.group`. Call `free()` on the group before `spawn` for what `Command.latest` did. [The page guide](https://arcadekit.dev/guides/page/#decide-what-overlapping-requests-do) has the other rules. Without a page, use `FiberMap` from Effect, which interrupts the older fiber of a key.

**Plugins.** Export a node from a module, and declare what it needs with a `Node.Contract`. A game that lacks it does not compile. Join the components, resources and systems of several modules in `World.define`, and provide their layers where the program runs. `World.define` still refuses a missing system in `after` or `before` and two writers without an order. Nothing checks versions, `owns` or `capabilities` any more, and a world no longer carries the fingerprint of its build, so change its `version` yourself when saved data means something else.
