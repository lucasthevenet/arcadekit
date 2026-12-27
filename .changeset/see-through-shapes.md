---
"@arcadekit/three": patch
---

A box, sphere or plane with an `opacity` below 1 no longer hides another see-through shape or a particle behind it. It used to write depth, so a ball under water disappeared where the middle of the water was farther away than the ball. An effect that reads the `depth` of a `RenderGraph.panel` now sees what is behind such a shape.
