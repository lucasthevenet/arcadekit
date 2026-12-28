---
"arcadekit": minor
"@arcadekit/rapier": minor
---

`Node.timeScale(scale)` says how fast time goes for a node and all below it, for hit stop, slow motion and a pause of a part. It takes a number or an Effect that is asked at the start of each tick, and 0 stands still. Timers, timelines, tweens, abilities, behavior trees, animations, bodies and `Node.delta` follow, and scales multiply down the tree. `Node.unscaled` declares something that goes with the time around the node, such as the timer that ends a hit stop. [Slow motion, hit stop and pause](https://arcadekit.dev/guides/time-scale/) shows how.

A game without a time scale plays as before, and its saves still load. `Node.process` that moves a fixed step on every tick does not slow down. Multiply a speed per second by `Node.delta`.

A physics engine of your own finds the new optional `pace` on each row. Until it uses that, a body with a time scale has the wrong gravity and damping. [Use another solver](https://arcadekit.dev/guides/physics2d/#use-another-solver) says what to do with it.
