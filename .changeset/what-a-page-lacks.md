---
"arcadekit": minor
"@arcadekit/jolt": minor
---

With `authority: "server"`, a page no longer confirms a state that its room never had, and a rule that runs ahead no longer acts on an answer that nobody gave.

- While a mesh or a crater is on its way, `match.read`, `match.model`, `Node.confirmed` and `h.confirmed` give nothing for what needs it. They gave the value from before, beside others that were new. A view still draws what was there before.
- A rule that runs ahead waits for a mesh that is not there, as it does for a random number. What it has done until then is taken back. That also holds when it takes the error away, such as with `Effect.exit`. Only an `Unknown` that the types show can be caught and answered, and that of a class of which the page never had a node, because there it cannot say whether the class hides.
- A rule that asks for nodes of a class waits while one of them is held back for its mesh: for all of them, for those that are `known`, for one with `find` or `Node.part`, and for the nearest. So do `Sight2D` and `Avoidance`, `poseOf` of a node that is not found, and whoever asks for a mode or a cast that is held back. A view gets those that are here.
- `touching` waits where the ground or a body is missing, as rays and `slide` do. All of them wait in the plane too, and a `Body2D` stands still there.
- A node that is there stays when it gets another mesh, and its body keeps the one it had until the new one is there. A new node still comes once all its meshes are there, those in its states too. A body with a joint to one that is not there yet stands still.

**Breaking:** a confirmed read can give nothing for a moment where it gave an old value. Show something else then, or read what is drawn with `match.predicted`.

See [the guide](https://arcadekit.dev/guides/hidden-information/#while-geometry-is-on-its-way).
