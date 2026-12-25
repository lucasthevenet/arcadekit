---
"@arcadekit/three": patch
---

A directional or spot light inside a glTF model turns and moves with the model. In a model drawn by `h.model`, the point such a light shines at used to stay behind, so a turn did not turn the light and a move skewed it. This also works for a light that several nodes of the glTF share.
