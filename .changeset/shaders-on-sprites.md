---
"arcadekit": minor
"@arcadekit/pixi": patch
---

`Draw2D.shader({ name, uniforms, reach, fragment })` defines a shader of your own in GLSL, for a white flash, an outline or a dissolve. `Draw2D.Image`, `Draw2D.Sprite` and `Draw2D.AnimatedSprite` take it as `shader`, with its numbers. It looks the same with every renderer, also on a 2D canvas and with one of your own, because Arcadekit runs it on a hidden WebGL 2 canvas and gives the renderer the picture. Without WebGL 2 a sprite is drawn without its shader.
