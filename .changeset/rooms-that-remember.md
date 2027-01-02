---
"arcadekit": minor
---

`Room` runs a match on a server. It knows who somebody is, keeps their place while their link is down, and says no with a reason.

```ts
const room = yield* Room.open(Race, { name: "harbor", fill: 4, grace: 30 })
yield* Effect.forkScoped(Room.pace(room))

// For each link
const caller = yield* Room.greet(link)
yield* room.admit(caller, { key: account, players: 2 })
```

- **`Room.greet(link)`** reads what a machine wants to play, with how many people, and its `pass`. **`caller.refuse(reason)`** says no.
- **`room.admit(caller, { key, players, wait })`** lets it in and serves it until its link ends. The same `key` gets the same players back within the `grace`, and a newer link takes the place of an older one. With `wait`, the machine watches a full match until there is a place.
- **`Room.open`** takes `fill`, which keeps a number of players in the match, `reserve`, which keeps the places of a lobby by slot, and `resume`, which goes on from `room.save` with everybody's players.
- **`caller.game` and `caller.props`** say what the page would open the match with. A server can open the right match for its first player with them. They come from a client, so validate them.
- **`room.members`, `room.read`, `room.tell`, `room.drop`** and `room.recording` are for the server around it.

**A page gives the link and nothing else.** `Session.Transport` takes `connect`, and the library writes the first messages:

```ts
Layer.succeed(Session.Transport, { connect: room => Transport.connect("wss://example.com/" + room) })
```

`SessionHost` is gone, and so is `join` of a transport. `Rooms` of `arcadekit/rooms`, the directory of lobbies, is gone as well. Your server keeps its own list of lobbies and opens a `Room` for each match that starts, as [the guide](https://arcadekit.dev/guides/rooms/) shows. `SessionAuth` stays.

What changed for code that exists:

- A page takes the `maxPrediction` of the room. It used to assume 12 and was refused by a host with another one.
- The far end of `Transport.pair` and of `TestNetwork.pair` still receives what was sent before the link was closed, and then learns of the close. It used to lose those packets.
- A client that finds its link closed reads what had arrived before it fails, so it knows why it was refused.
