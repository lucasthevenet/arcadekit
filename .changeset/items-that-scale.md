---
"arcadekit": minor
"@arcadekit/gpu": minor
"@arcadekit/pixi": minor
"@arcadekit/vgpu": minor
---

`Draw2D.item({ scale, pivot })` draws a node with all below it larger, squashed or mirrored about a point, for a squash, a pop or a flip. The game does not know of it, so a body keeps its shape. `Node2D.pose` on a page says where the node is drawn then. `Node2D.toLocal` gives a point as a node sees it, such as the end of a beam, in a game and on a page. What `Node2D.bind` or `Node3D.bind` is given can ask where its node is, so a gun can turn to its target. A control of `arcadekit/ui` takes a `scale` that keeps its room. A slider and a list follow the finger when they are mirrored, scaled or under a camera that zooms.

A renderer of your own for `Draw2D.Renderer2D` has to draw `transform`, which puts shapes through a matrix. The place that a shader of `Vgpu.paint` gets has a `matrix` too.
