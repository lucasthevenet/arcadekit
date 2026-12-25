---
"arcadekit": minor
---

A scene that all players share can read the controls of each one in the same `step`. `$.seats` has one entry per member in slot order, with the names of `$.input` and the values of that member alone.

```ts
step: $ => {
  const [left, right] = $.seats
  return left?.input.Throw && right?.input.Throw ? $.evolve({ clash: true }) : $
}
```

- A member who sends nothing has an entry with neutral values. A member who left has none.
- `$.input` still holds the strongest value that any member gave.
- An ECS system already had the same list as `seats`. A game that ran a system only to read each player's controls can drop it.

[The multiplayer guide](https://arcadekit.dev/guides/multiplayer/#resolve-every-player-in-one-scene) has a fighting game as an example.
