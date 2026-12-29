---
"@arcadekit/rapier": patch
---

`body.slide` and `moveCharacter` no longer lose speed on a flat floor. When a character pressed on the floor, as gravity makes it do, Rapier took some of its steps away, although nothing was in its way. In space it also caught on the seams of a floor made of tiles. A game can now keep the velocity that `slide` gives back. A character that comes up short, such as one that pushes at a wall, now costs about two and a half times as much time as before.
