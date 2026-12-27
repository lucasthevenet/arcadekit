---
"arcadekit": minor
---

`Animation.add(name, clips)` adds a node that plays clips. It has `play`, `pose`, a signal for each marker and one for the end of a clip, and it is saved and rolled back with the game. A page can have one too. `Draw2D.AnimatedSprite` draws the pose of a sprite. `Animation.model` is for the clips of a glTF model, whose pose `Draw3D.Model` takes as its `clips`.

**Breaking:** `Animation.sprites` replaces `Animation.define`. Markers are an object, `blend` belongs to the clip that fades in, and `send` with the `on` of a clip is gone, because handlers say what to play. The state has another shape, so saves that hold one are refused. [Migration](https://arcadekit.dev/guides/migration/#animation) lists each old name beside its replacement.
