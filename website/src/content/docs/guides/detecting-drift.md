---
title: "Detecting drift"
description: "Peers that were not made alike, or whose worlds' hashes differ, stop with a report that names the peers and the tick. Learn what each report says and how soon it comes."
---

A session reports **drift** when its peers hold different games: `Drift.Unlike` when they were not made alike, and `Drift.Drifted` when their worlds' hashes differ. Either way, the sessions stop. [Several players](../concepts/several-players.md#peers-that-drift-apart-stop) explains why peers drift, and [determinism](../concepts/determinism.md) what keeps them in sync.

## Read why peers were not made alike

A peer's first message says what the peer was made with: a hash of what its game simulates, its `alike`, its `hz`, the names of every peer, and the tick its game begins at. A peer that hears of another made otherwise stops with `Drift.Unlike` before it runs a tick it is sure of, and so does every peer that hears from it. `session.tick()` fails with the report, on that tick and every later one. `session.drifted` keeps it.

- The report names both peers, what each was made with, and `differ`, the parts that differ: `"alike"`, `"game"`, `"hz"`, `"peers"` or `"start"`. Its message says what to give every peer.
- What is compared of a game is what it simulates: the systems of the tick in the order they run, the hooks of its states, the actions it handles, and its version, all by name. Frame and input systems are left out, so a peer that draws the game plays with one that doesn't.
- Data the world doesn't hold, such as a [resource](plugins.md#configure-a-plugin-with-a-resource) or a level loaded from a file, is compared only as `alike`. Give `Session.make` a hash of that data, or the id of your game's build, as `alike`, and peers on two builds stop before they play. Peers that give none are alike in it.
- A peer that the others leave out of their names is found too, since its own list of names differs from theirs.
- Peers that begin at different ticks, from different saves, are found, where they would otherwise wait for each other.
- The seed is not compared, nor what two systems of one name do. The worlds' hashes find a difference in either, as below.
- In a game a host orders, a peer whose game, `hz`, or `alike` differs from the host's fails `Session.join` with `Drift.Unlike` before entering the game.

## Read where peers drifted apart

Each peer sends the others the [hash checks](replays.md#verify-a-replay-with-hash-checks) its log records, each the world's hash at a tick, inside the messages it sends anyway. When every peer has reported its hash for a tick and the hashes differ, every session stops with `Drift.Drifted`. `session.tick()` fails with it, and the failure stops a driver, on that tick and every later one. `session.drifted` keeps it for a UI to show, and so does the connection `Driver.start` hands back as `run.app`. `run.join` fails with it, so a program catches it by its tag, `"DriftDrifted"`, as [drive a session](sessions.md#drive-a-session) shows.

- The report holds the tick, every peer's hash by name, and `agreedAt`, the last tick the hashes matched. With three or more peers, the hashes show which peer is the odd one out. With a hash check every tick, `agreedAt` is the tick before they diverged.
- A peer that stops sends its hash first, so the others stop with the same report instead of waiting for it.
- In a game a host orders, each peer compares its world's hash with the host's on the ticks it is sure of, up to `confirmed`. A peer whose hash differs stops with `Drift.Drifted` alone, and the host and the other peers play on.
- A hash check adds about 30 bytes to a message. The hash is the one the app already computes for its log.

What the hash doesn't cover is detected only once it [reaches the world](../concepts/several-players.md#peers-that-drift-apart-stop).

## Choose how soon drift is caught

Drift is caught within a bounded number of ticks, however slow the network:

- A peer whose `ahead` is 0 runs at most `hashEvery - 1 + delay` ticks past the first tick whose world differed, where `delay` is the largest any peer uses. With a hash check every tick and a delay of 2, that is two ticks.
- A peer that runs ahead runs at most `2 × ahead` ticks more, since it sends a tick's hash once every peer has sent their actions for that tick.

`Session.make` takes `hashEvery` as `App.make` does. A smaller value catches drift sooner, at the cost of one hash of the world per hash check.

- The peers compare their starting state first, whatever `hashEvery` is, since a session records a hash check when it begins. Peers whose `ahead` is 0, made with a different seed or with different entities spawned at startup, never run a tick, and the report says they didn't start from the same state. A peer that runs ahead may run some ticks before the report comes, within the bound above.
- After that, peers compare what their logs record: every 60 ticks by default, and nothing more with `hashEvery: 0`. Peers with different intervals compare the ticks both record. A hash check one peer records by hand with `Replay.hashCheck(app)` isn't held against the others.

## Start again after drift

Peers that drift apart stay stopped. To go on, every peer makes its session again from one peer's save.

## Read more

- [Sessions](sessions.md), and [testing](testing-peers.md#connect-several-peers) two peers side by side.
- [`Drift`](/reference/net/Drift) in the API reference.
