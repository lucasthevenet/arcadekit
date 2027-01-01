---
"arcadekit": patch
---

Rays, `castShape`, `overlap` and `point` no longer find the last body of a match after it was freed. In a game with `Body2D.setup`, `Body3D.setup` or land, they went on finding it until another body joined. It is now gone as soon as one of several bodies is.

Saves from an earlier build still load. A recording from an earlier build in which that happened diverges from that tick on.

With `authority: "server"`, the first tick that a page runs ahead after the room freed a body no longer finds that body either, and `slide` no longer stops at it. The next packet had to correct that.
