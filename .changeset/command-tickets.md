---
"arcadekit": minor
---

Deliver multiplayer commands reliably and predict at a measured lead.

A command now has an ID and an Effect ticket. `client.send(command, { within })` queues it, and every input packet carries it until a confirmed frame contains it. The host applies each ID at most once. A command that reaches the host after its tick was confirmed applies at the earliest tick still open, so a pause sent right after joining or over a slow link takes effect once, without a retry in game code. `ticket.awaitConfirmed` succeeds with the command's `Accepted` or `Rejected` receipt. It fails with `Multiplayer.Expired` when `within` ticks pass first, and with `Game.Closed` when the client stops. `commandCapacity` bounds the unconfirmed commands, and `send` fails with `Game.InputFull` at the limit.

`ClientHost.start` and `ClientHost.open` from the new `arcadekit/client` entry point are the client half of `ServerHost`. A client host owns its connection, joins from the host snapshot, applies confirmed frames and predicts ahead by a lead measured from the round trip. The lead adapts to latency and jitter within `maxPrediction`. Manual drivers read it from `client.lead`. `TestNetwork` links gain `link.shape` to change latency, jitter and loss mid-test.

The wire format is now version 2. Hosts and clients from earlier releases refuse its packets with `Multiplayer.InvalidPacket`, so update every peer together.

## Migrate

Replace `batch` with `controls` for sampled controls and `intent` for commands. One command stands for one scene action. `intent` receives the authenticated player. The `Multiplayer.Sample` and `Multiplayer.Submission` types are gone.

```ts
// Before
Multiplayer.define(Game.fromScene(Track), {
  players: ["coral", "mint"],
  input: { move: Input.axis() },
  command: Schema.Literal("dash"),
  batch: ({ players, order }) => ({
    input: { coral: players.coral.input.move, mint: players.mint.input.move },
    actions: order.flatMap(player => players[player].commands.map(() => new Dash({ player })))
  })
})

// After
Multiplayer.define(Game.fromScene(Track), {
  players: ["coral", "mint"],
  input: { move: Input.axis() },
  controls: ({ players }) => ({ coral: players.coral.move, mint: players.mint.move }),
  command: Schema.Literal("dash"),
  intent: ({ player }) => new Dash({ player })
})
```

Pass only the control sample to `client.step`. Send commands with `client.send`. A `BrowserInput` reader's sample no longer fits `client.step` as a whole. Pass its `input` to `step` and send each of its `commands`.

```ts
// Before
const { packet } = yield* client.step({ input: { move: 1 }, commands: ["dash"] })

// After
const ticket = yield* client.send("dash", { within: 30 })
const { packet } = yield* client.step({ move: 1 })
const receipt = yield* ticket.awaitConfirmed
```

Replace a hand-written prediction loop with `ClientHost.start`. Give the client the same `maxPrediction` as the server.

```ts
// Before
const client = yield* Multiplayer.client(Rally, "coral", yield* link.receive)
yield* Effect.forkScoped(Effect.forever(Effect.flatMap(link.receive, client.receive)))
while (true) {
  const { predicted, confirmed } = yield* client.read(s => s)
  for (let tick = predicted.tick; tick < confirmed.tick + 4; tick++) {
    yield* link.send((yield* client.step({ input: sample() })).packet)
  }
  yield* Effect.sleep(1000 / 30)
}

// After
const client = yield* ClientHost.start(Rally, "coral", link, { input: Effect.sync(sample) })
```

`Replica.player` sends take the controls and commands as separate arguments: `pilot.send(tick, { move: 1 }, ["dash"])`. The player numbers its commands above the host's cursor, so a custom replication transport passes `yield* host.accepted(player)` to `replication.open(match, player, accepted)`.
