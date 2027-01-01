---
"arcadekit": minor
"@arcadekit/jolt": minor
---

With `authority: "server"`, a page no longer confirms a state that its room never had, and a rule that runs ahead no longer acts on an answer that nobody gave.

- While a mesh or a crater is on its way, `match.read`, `match.model`, `Node.confirmed` and `h.confirmed` give nothing for what needs it. They gave the value from before, beside others that were new. A view still draws what was there before.
- A rule that runs ahead waits for a mesh that is not there, as it does for a random number. What it has done until then is taken back. That also holds when it takes the error away, such as with `Effect.exit`. Only an `Unknown` that the types show can be caught and answered.
- A rule that asks for all nodes of a class waits while one of them is held back for its mesh, and so do `Spatial3D.nearest`, `Spatial2D.nearest`, `Sight2D` and `Avoidance`. A view gets those that are here.
- `touching` waits where the ground or a body is missing, as rays and `slide` do.
- A body that gets another mesh keeps the one it had until the new one is there. One with a joint to a body that is not there yet stands still.

**Breaking:** a confirmed read can give nothing for a moment where it gave an old value. Show something else then, or read what is drawn with `match.predicted`.

See [the guide](https://arcadekit.dev/guides/hidden-information/#while-geometry-is-on-its-way).
