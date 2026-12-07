---
"@arcadekit/net": minor
---

A program joins a room while its game runs, and stays in it across games. `Room.join({ relay, room, me })` succeeds once the relay has let the peer in, and fails with `Room.Closed`, with the relay's reason, such as `"name taken"`, when it doesn't. A room says who is in it, `room.members` and `room.changes`, and opens channels, `room.channel(name)`: a channel carries bytes to the other peers with that channel open, and says who came to it and who went. What is said on one channel never reaches another, so two matches, a lobby and its session, or a party and a match, share one room. A peer that opens a channel late is sent again what the others' sessions said before. `Room.joinBroadcastChannel`, `Room.fromWire` and `Room.makeHub` join a room the other ways a transport did.

A relay reads only an envelope, `Message.Envelope`: who sent it, the channel's name, and bytes it never reads. It still refuses an envelope in another peer's name, and tells a room who joined and who left. It tells a peer it let in that it joined, first, so the peer knows it is in.

What breaks:

- `Transport` is gone. `Transport.layerWebSocket(Relay.address(url, { room, peer }))` is `Room.join({ relay: url, room, me: peer })`, `Transport.layerBroadcastChannel(name, me)` is `Room.joinBroadcastChannel(name, { me })`, `Transport.fromWire(wire)` is `Room.fromWire(wire, { me })`, `Transport.makeHub(options)` is `Room.makeHub(options)`, and a hub's `port(peer)` is `hub.join(peer)`. A room is a value in the scope it is joined in, not a service a layer provides.
- `Transport.connect(session, options)` is `Session.connect(session, channel, options)`, with a channel of the room: `Session.connect(session, yield* room.channel("duel"))`. `Transport.Connected` and `Transport.ConnectOptions` are `Session.Connected` and `Session.ConnectOptions`. A connection's `close` closes its session and leaves the channel and the room open.
- `Transport.Left` is `Session.AwayTooLong`, caught by its tag, `"SessionAwayTooLong"`, and `Transport.Closed` is `Room.Closed`, `"RoomClosed"`.
- `Lobby.join({ me, ...options })` is `Lobby.join(room, options)`, with `me` the room's. It speaks on a channel of its own, `"arcadekit/Lobby"` or the `channel` it is given, and `lobby.connect(session)` plays the session on a second one.
- `Message.Aside`, `Message.encodeAside` and `Message.decodeAside` are gone: a channel's name does what an aside's topic did. `Message.Envelope`, `Message.encodeEnvelope` and `Message.decodeEnvelope` are what a room sends.
- A relay of this version refuses what a peer of an earlier one sends. An earlier relay never says it let a peer of this one in, so `Room.join` to it waits for ever. Deploy the game's relay again with its pages.
