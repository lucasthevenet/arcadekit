---
"@arcadekit/three": patch
---

A glTF model takes the shadow maps of its lights with it when it goes away. Each time that a model with a light that casts a shadow was shown, its shadow map stayed on the graphics card.
