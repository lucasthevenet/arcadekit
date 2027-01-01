---
"arcadekit": minor
---

There is one way to open a match on a page, one way to run it on a server, and one way to ask for controls. The old ones are gone, without an alias. [The upgrade guide](https://arcadekit.dev/guides/migration/) lists each old name beside its replacement.

| Gone | Now |
| --- | --- |
| `Session.local`, `Session.online` | `Session.add(name, Game, { at })` with `Session.here` or `Session.room`, and `Session.run(Game, options)` without a page |
| `Session.replica` | `Replica.watch(name, View, { at })` of `arcadekit/replication` |
| `SessionHost`, `join` of a `Session.Transport`, `signature` | `Room`, `connect`, and `version` of `Node.simulation` |
| `Node.players`, `Node.joined`, `Node.left` | `Player.all`, `Player.joined`, `Player.left` and `Player.each` |
| `Node.input`, `Node.pressed`, `Node.press`, `Node.capture` | `Input.read`, `Input.pressed`, `Input.press` and `Input.capture` in the branch of a player or a seat, or the same of `Player.of`, `Player.anyone`, `Seat.of` and `Seat.anyone` |
| `actions` of `Browser.run`, `Browser.attach` and `Story.run` | `Input.layer` |
| `Input.Bindings` | `Input.bindings` |
| `Input.press()` as the source of a button | `Input.pointerDown()`. `Input.press(Pad.Boost)` presses a button from the page |
| `Input.read` and `Input.pressed` of a frame | `frame.actions[Pad.Boost.id]` |
| `input` of `Session.add` | `Input.map` in the branch of a seat |
| `match.seats` | `match.mine` |

Peers speak wire version 25, so update pages and servers together.
