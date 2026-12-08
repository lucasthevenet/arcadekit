---
"@arcadekit/net": minor
---

One peer can order a game: `Session.make(game, { me, others, host, hz })` makes a `Session.Hosted`, a peer of a game that `host`, one of `me` and `others`, orders. Each other peer sends the host alone what its player issued, and the host puts it on the next tick it runs, runs the tick, and sends every peer what it held. No peer waits for another, and the host waits for nobody: a peer whose socket dropped catches up when it is back, four ticks on each tick of its driver, and only a peer whose host stays away fails with `Session.AwayTooLong`. Every tick a peer runs is final, and a peer whose hash differs from the host's stops with `Drift.Drifted`, alone. The host may be a server that plays nothing: a handler reads `from`, as in any session. `Session.connect` connects both kinds. Without `host`, every peer orders the game, as before.

Every frame of a session a host orders fits what a relay takes. A turn carries up to 61,374 bytes of actions, each reckoned as it takes on a turn of its own, one from each peer in turn and from another peer first on each tick, and leaves the rest for the next turn. A peer dies on an action too large for any turn, and the Effect `Session.make` returns dies when the first turn can't say what the session was made with. A session a host orders plays on a channel whose name takes 1,024 bytes at most, and a lobby that connects one on a channel of 1,016 bytes at most: `Session.connect` and `lobby.connect` die on a longer one. A session every peer orders plays on any.

A peer sends its host up to some 960 KB of what its player issued that it hasn't found on a turn, and more as it finds them, and the host holds that much of what one peer sent, whatever order it arrives in, so the host takes all it is sent, over a wire that holds frames back or brings them twice too, and a player that issues more than a turn carries fills the turns while what it sends is back on a turn before it has that much out. Over a wire slower than that, it fills fewer. It sends what it hasn't found again when its host comes back, and when its host's turns have carried none of it for a second. Over a relay, a peer cut off for two minutes of a game at 30 ticks a second, while its player issued 300 bytes a tick, had every action on a turn 22 ticks after its socket opened again, and sent 2.2 MB in all. A peer's `stats.unheard` counts what it hasn't found, and one that grows says the game issues more than the turns carry.

Peers made with different hosts stop with `Drift.Unlike`, whose `differ` names `"host"`, and a peer stops only on the word of the peer it waits for: a peer whose host was made with another host, or none, on what its host says back, and a peer made with no host on a turn from one of its peers. A peer that hears the turns of a peer other than its host runs none of them, and one whose host never comes fails with `Session.AwayTooLong`, whose message now says the peers it names stayed away, which holds for a peer that never came as for one that went. The host stops for nobody, so a peer that names itself the host while the others name another orders a game of its own.

What is new beside it:

- `channel.send(bytes, { to })` says something to one peer of the channel alone, and `Message.Envelope` has `to`. `Relay.forward` and `Hub` pass such an envelope to that member alone, and a room that every frame reaches, such as the tabs' `BroadcastChannel`, drops it on arrival at every other.
- A channel answers a peer that came to it, or that is new to the room, to that peer alone.
- `Message.Played` and `Message.Turn` are what the peers of a host say, with `Message.encodePlayed`, `decodePlayed`, `encodeTurn` and `decodeTurn`. `Message.Made` has `host`, the peer that orders the game, which the host's first turn says, and is a schema: `Message.encodeMade` and `decodeMade` write and read it, as a peer answers one that takes it for its host.

What breaks:

- An envelope's bytes are laid out otherwise, so a relay deployed with an earlier `@arcadekit/net` refuses what a room of this one sends. Deploy the game's relay again with this release.
- A room made by hand that wraps another passes `send`'s options on to the channel it wraps, or what a peer says to its host alone reaches every peer, which drops it.
- `Session.Connected` has no `receive`, `outgoing` or `resend`, since a `Session.Hosted` has none: a connection says what its session says itself.
- `Session.make` given options whose `host` the compiler can't tell is there makes a `Session | Session.Hosted`.
