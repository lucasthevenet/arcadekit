---
"arcadekit": minor
---

A part of the page can belong to a seat, which is a place at this machine with devices and bindings of its own. Every node in it has the controls of that seat, and a HUD knows whom the seat plays.

```ts
class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fn(function*(car: Node.Observed<typeof Car>) {
    const help = yield* Node.state(false)
    yield* Node.connect(Input.pressed(Keys.Help), () => help.update(open => !open))
    return { boosts: car.boosts, help: help.get, boost: Input.press(Pad.Boost) }
  })
}) {}

class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Race", Session.local(Race, { seats: 2 }))
    yield* Seat.follow(Car, Hud, { in: match })
  })
}) {}

Browser.run(ScreenView, element, { seats: 2, input: [Race, Keys] })
```

- `Seat.each` keeps a branch for each seat, or with `in` for each seat that plays in a match. `Seat.follow` follows the nodes of a game that belong to the people at this machine. `Seat.group` opens branches for the seats you name.
- `Seat.Me` is the seat of the branch, and `Player.Me` the player it plays. `match.mine` lists the seats that play.
- `Input.read`, `Input.pressed` and `Input.capture` work in the branch of a seat too. `Input.press(Pad.Boost)` presses a button for it, and `Input.bindings` holds its keys. A click in the view of such a branch counts for its seat.
- `Seat.of(seat)` and `Seat.anyone` are for a node that is about several seats. A press of `Seat.anyone` brings `{ by, data }`.
- `input` of `Browser.run`, `Browser.attach` and `Story.run` takes groups of actions and games. A page that listens to an action it does not list does not compile. `actions` works as before and checks nothing.
- The inspector shows the seat of a branch.

`Node.players`, `Node.joined`, `Node.left`, `Node.input`, `Node.pressed`, `Node.press`, `Node.capture` and `Input.Bindings` work as before on a page.
