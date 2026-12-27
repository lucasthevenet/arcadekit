---
"arcadekit": minor
"@arcadekit/gpu": minor
"@arcadekit/pixi": minor
"@arcadekit/vgpu": minor
---

`Draw2D.item({ visible, opacity })` hides a node with all below it, or lets what is behind them through. The opacities of nodes in each other multiply.

`Draw2D.Rect` takes a `radius` for its corners and a `stroke: { color, width }`, a line inside its edge. `h.rect` of `Canvas.paint`, `Pixi.paint` and `Vgpu.paint` does too.

A renderer of your own for `Draw2D.Renderer2D` has to draw both, and `clip`, which cuts shapes to a box. What one `fade` lets through, another one around it lets through more of. PixiJS and vgpu used the last one alone.
