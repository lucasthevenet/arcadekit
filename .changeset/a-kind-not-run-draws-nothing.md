---
"@arcadekit/three": minor
---

A kind of `Three.instances` or `Three.objects` whose system doesn't run in a frame, such as one that `System.runIf` turns off, draws nothing in that frame. Its mesh draws no instance, and its objects are removed from the scene and passed to `free`, then made again in the next frame the system runs. Such a kind kept its last frame's picture before. `Three.Render` now finishes every kind just before it renders: it sets each mesh's count to what its system drew in the frame, and removes each object that no system placed.

Nothing else changes: the options, the systems and what they draw are the same.
