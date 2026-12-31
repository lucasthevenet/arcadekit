---
"@arcadekit/gpu": patch
---

`Gpu` works on graphics cards without the WebGPU feature `indirect-first-instance`, both for the nodes of `Draw2D` and for worlds. Starting the page failed there with a `Renderer.Unavailable`, whatever the page drew.

A picture that `Gpu.load` has refused no longer ends the page when the device is lost later.
