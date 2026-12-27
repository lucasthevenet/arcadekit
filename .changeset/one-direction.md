---
"arcadekit": minor
---

A direction is one action again:

```ts
const Walk = Input.actions("Walk", { Move: Input.vector({ steps: 127, deadZone: 0.15 }) })
const WalkKeys = Input.bind(Walk, {
  Move: {
    x: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
    y: [Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]
  }
})

const { Move } = yield* Input.read(Walk) // { x, y }, never longer than 1
h.div.class("stick").attrs(h.hold(Walk.Move)) // A stick for a thumb
```

- Two keys at once are no faster than one, and neither is a player who sends more than their keys could.
- The dead zone is round. A stick that rests beside its center does not bend the way of a key.
- `Input.map`, `Input.drive`, `Input.capture`, a system of `World`, `Story.hold` and `UI.control` take a vector as `{ x, y }`.
- Of `Player.anyone` it is the longest one.

On the network, in a recording and in a saved binding a vector is two axes, `Walk.Move.x` and `Walk.Move.y`, so no format changes. Both are actions of their own for `keys.change`. A game that moves from two axes to a vector gives them new names there, so its old recordings and the keys that players saved for those two axes no longer match. See [reading a direction](https://arcadekit.dev/guides/input/#read-a-direction).
