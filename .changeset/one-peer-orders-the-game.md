---
"@arcadekit/net": minor
---

One peer can order a game: `Session.make(game, { me, others, host, hz })` makes a `Session.Hosted`, a peer of a game that `host`, one of `me` and `others`, orders. Each other peer sends the host alone what its player issued, and the host puts it on the next tick it runs, runs the tick, and sends every peer what it held. No peer waits for another, and the host waits for nobody: a peer whose socket dropped catches up when it is back, four ticks on each tick of its driver, and only a peer whose host stays away fails with `Session.AwayTooLong`. Every tick a peer runs is final, and a peer whose hash differs from the host's stops with `Drift.Drifted`, alone. The host may be a server that plays nothing: a handler reads `from`, as in any session. `Session.connect` connects both kinds. Without `host`, every peer orders the game, as before.

Every frame of a session a host orders fits what a relay takes. A turn carries some 60 KB of actions, one from each peer in turn and from another peer first on each tick, and leaves the rest for the next turn. A peer dies on an action too large for any turn, `Session.make` throws when the first turn can't say what the session was made with, and `Session.connect` dies on a channel whose name takes more than 1,024 bytes. The host holds some 960 KB of what one peer issued, and drops the rest, which the peer sends again a second later.

Peers made with different hosts stop with `Drift.Unlike`, whose `differ` names `"host"`: a peer of a host that hears another peer order a game and nothing from its own for three seconds, a peer whose host was made with none, and a peer made with no host that hears a host. The host stops for nobody.

What is new beside it:

- `channel.send(bytes, { to })` says something to one peer of the channel alone, and `Message.Envelope` has `to`. `Relay.forward` and `Hub` pass such an envelope to that member alone, and a room that every frame reaches, such as the tabs' `BroadcastChannel`, drops it on arrival at every other.
- A channel answers a peer that came to it, or that is new to the room, to that peer alone.
- `Message.Played` and `Message.Turn` are what the peers of a host say, with `Message.encodePlayed`, `decodePlayed`, `encodeTurn` and `decodeTurn`. `Message.Made` has `host`, the peer that orders the game, which the host's first turn says.

What breaks:

- An envelope's bytes are laid out otherwise, so a relay deployed with an earlier `@arcadekit/net` refuses what a room of this one sends. Deploy the game's relay again with this release.
- A room made by hand that wraps another passes `send`'s options on to the channel it wraps, or what a peer says to its host alone reaches every peer, which drops it.
- `Session.Connected` has no `receive`, `outgoing` or `resend`, since a `Session.Hosted` has none: a connection says what its session says itself.
- `Session.make` given options whose `host` the compiler can't tell is there makes a `Session | Session.Hosted`.
