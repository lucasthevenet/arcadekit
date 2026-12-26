---
"arcadekit": minor
---

A part of the game can belong to a player. Each of its nodes knows whose it is and hears only their controls, so no player id has to go from node to node.

```ts
class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    const x = yield* Node.state(slot * 20)
    yield* Node.connect(Input.pressed(Pad.Dash), () => x.update(x => x + 6))
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Move }) => x.update(x => x + Move)))
    return { x: x.get }
  })
}) {}

class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const cars = yield* Player.each("Cars", Car)
    return { cars: cars.all }
  })
}) {}
```

- `Player.each` keeps a branch for each player, from when they join until they leave. `Player.group` opens branches for the players you name.
- `Player.Me` is the `id` and the `slot` of the player, and `Player.here` says whether they are at the controls.
- `Input.read`, `Input.pressed` and `Input.capture` are about the player of the branch. With `players: 1` the whole game is one branch. A node that asks for the controls of nobody does not compile.
- `Player.of(id)` and `Player.anyone` read, hear and hold back the controls of a player you name, and of everybody. A press of `Player.anyone` brings `{ by, data }`.
- `Player.joined` and `Player.left` bring the `id` and the `slot`. The branches of the player are there when either is told.
- A checkpoint holds whose a branch is, and the inspector shows it.

`Node.players`, `Node.joined`, `Node.left`, `Node.input`, `Node.pressed` and `Node.capture` work as before. `Node.joined` and `Node.left` have no `emit` any more, because only the match can say who plays.
