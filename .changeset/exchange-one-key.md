---
"arcadekit": minor
---

A player can exchange one key and keep the others. `keys.slots(action)` has one entry for each key, gamepad button, mouse button, stick and end of an axis, and `keys.listen(slot)` waits for what takes its place:

```ts
const keys = yield* Input.bindings
const [space, south] = yield* keys.slots(Pad.Jump)
yield* keys.listen(space) // The gamepad still jumps
yield* keys.change(Pad.Run, Input.key("KeyA"), Input.key("KeyQ")) // The same without waiting, for one end of an axis
```

Another action of the same group that has the new key gets the old one, so no action loses its key. `keys.cancel` ends the wait, and so does a key or a gamepad button that does not fit the slot.

**Breaking**

- `keys.listen(action)` adds a key to a button. It replaced everything that drove the action, so a new key took the gamepad away. It no longer takes an axis, which had no key left afterwards. Pass one of its slots.
- `keys.reset` is a function: `keys.reset()` for everything, or `keys.reset(action)` for one action.
- `Input.click({ button: 2 })` is the right button of the mouse and `1` the middle one, as in the browser. They were the other way round.

An axis that a player lost in this way gets its declared keys back. The saved form stays the same, and holds only what differs from the defaults.

The browser no longer opens its menu, scrolls or leaves the page when a player uses a button of the mouse on a surface that the game has bound. `story.tap` also pushes a stick and clicks.
