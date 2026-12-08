---
"@arcadekit/net": minor
---

A program joins a room while its game runs, and stays in it across games. `Room.join({ relay, room, me })` succeeds once the relay has let the peer in, and fails with `Room.Closed`, with the relay's reason, such as `"name taken"`, when it doesn't. A room says who is in it, `room.members` and `room.changes`, and opens channels, `room.channel(name)`: a channel carries bytes to the other peers with that channel open, and says who came to it and who went. What is said on one channel never reaches another, so two matches, a lobby and its session, or a party and a match, share one room. A peer that opens a channel late is sent again what the others' sessions said before. `Room.joinBroadcastChannel` and `Room.fromWire` join a room the other ways a transport did, and `Hub.make`, of `@arcadekit/net/Hub`, makes a room in memory for tests.

A relay reads only an envelope, `Message.Envelope`: who sent it, the channel's name, and bytes it never reads. It still refuses an envelope in another peer's name, and tells a room who joined and who left. It tells a peer it let in that it joined, first, so the peer knows it is in.

What breaks:

- `Transport` is gone. `Transport.layerWebSocket(Relay.address(url, { room, peer }))` is `Room.join({ relay: url, room, me: peer })`, `Transport.layerBroadcastChannel(name, me)` is `Room.joinBroadcastChannel(name, { me })`, and `Transport.fromWire(wire)` is `Room.fromWire(wire, { me })`. A room is a value in the scope it is joined in, not a service a layer provides.
- The hub is a module of its own, for tests. `Transport.makeHub(options)` is `Hub.make(options)`, from `@arcadekit/net` or `@arcadekit/net/Hub`, and a hub's `port(peer)` is `hub.join(peer)`, which joins its room. `Transport.Hub` and `Transport.HubOptions` are `Hub.Hub` and `Hub.Options`.
- A session's connection opens its channel and closes it. `Transport.connect(session, { awayFor })` is `Session.connect(session, room, { channel: "duel", awayFor })`, which needs a scope. Its `close`, or the scope closing, whichever comes first, closes the session and the channel, and leaves the room open, so the other peers hear that this one went however its game ends. `Transport.Connected` and `Transport.ConnectOptions` are `Session.Connected` and `Session.ConnectOptions`, which takes the channel's name.
- `Transport.Left` is `Session.AwayTooLong`, caught by its tag, `"SessionAwayTooLong"`, and `Transport.Closed` is `Room.Closed`, `"RoomClosed"`.
- A lobby takes its channel's name, with no default. `Lobby.join({ me, ...options })` is `Lobby.join(room, { channel: "match-1", ...options })`, with `me` the room's: each match's lobby takes a name of its own. `lobby.connect(session)` plays the session on a second channel, `"match-1/session"`.
- `Message.Aside`, `Message.encodeAside` and `Message.decodeAside` are gone: a channel's name does what an aside's topic did. `Message.Envelope`, `Message.encodeEnvelope` and `Message.decodeEnvelope` are what a room sends.
- A relay of this version refuses what a peer of an earlier one sends. An earlier relay never says it let a peer of this one in, so `Room.join` to it waits for ever. Deploy the game's relay again with its pages.
