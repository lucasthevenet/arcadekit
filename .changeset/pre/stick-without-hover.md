---
"arcadekit": minor
---

`Input.pointer("x", { zone, hover: false })` reads a stick on the screen. The axis is 0 until a finger, or a mouse or pen button, goes down in the zone. It then follows that pointer until it lifts. A mouse that rests over the stick no longer moves the character.

Without the option an axis still follows a resting mouse, which is what a paddle needs. A saved binding keeps the option. `hover: false` without a `zone` throws a `TypeError`.
