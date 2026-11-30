---
"arcadekit": minor
---

`Input.Pointer` has `touch(slot)`, one finger on a touch screen: whether it is held, pressed or released, its place, and how far it moved since the previous sample. The first finger on the target takes slot 0, and each one after it the lowest slot free, which it keeps until it is lifted, so a game reads a move stick and a look drag at once. A slot's codes are `Input.touch(slot)`: a button, `Input.TouchCode`, which a control can be bound to, and four axes, `Input.TouchAxisCode`. A finger is still the pointer too, so a game that reads only the pointer plays as it did.
