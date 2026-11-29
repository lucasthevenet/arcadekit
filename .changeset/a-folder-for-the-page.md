---
"arcadekit": minor
---

What only a page can use is a folder, `src/Browser/`. `arcadekit/Browser/Browser` is its `Browser.ts`, and the page's sound is a module of its own beside it, `arcadekit/Browser/Audio`: `Audio.layerSound`, `Audio.stream`, `Audio.sound`, `Audio.AudioLike` and `Audio.MediaLike`. What both keep to themselves sits beside them in `src/Browser/`, and is no entry.

Nothing breaks: `arcadekit/Browser/Browser` exports the same names, with the same types and doc comments, the page's sound among them, and does what it did. `arcadekit/Browser/Audio` only adds an entry.
