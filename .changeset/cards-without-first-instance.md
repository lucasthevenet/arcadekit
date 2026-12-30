---
"@arcadekit/gpu": patch
---

`Gpu.layer` draws the nodes of `Draw2D` on graphics cards without the WebGPU feature `indirect-first-instance`. Starting the page failed there with a `Renderer.Unavailable`, whatever the page drew.

Pictures of a world work on such a card too, unless the rows of a list have meshes of their own. `Gpu.load` then fails with a `Renderer.Unavailable` that names the thing and the feature.

A game can catch that failure and go on with `Draw2D`. A picture that was refused no longer ends the page when the device is lost later.
