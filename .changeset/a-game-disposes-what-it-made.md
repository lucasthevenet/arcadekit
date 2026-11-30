---
"@arcadekit/three": minor
---

`Three.dispose(object)` removes an object from its parent and disposes of every geometry and material that it and everything under it are drawn with, and every texture those materials hold, in a field or a uniform. It disposes of each once, however many parts share it. It is for what a game adds to the scene itself: the systems dispose of what they make. `@arcadekit/three/Scene` gives it too. Nothing breaks.
