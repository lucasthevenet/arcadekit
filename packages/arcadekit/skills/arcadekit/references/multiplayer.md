# Local and network play

## Several players on one device

Import `Input` from `arcadekit`. Use `Input.seats(playerIds, layout)` to repeat a control layout for local players. Give `seats.layout` to the scene and use `seats.read(ctx.input, player)` in its rules. Bind each player's devices with `seats.bindings` in the browser.

Use `Input.controller` or the `Devices` rig from `arcadekit/testing` to test two simultaneous inputs. Verify that each seat reads its own controls.

Read [Local multiplayer](https://arcadekit.dev/guides/input/).

## Simulate the same game on clients and the authority

For prediction and rollback, `Multiplayer.define` from `arcadekit/multiplayer` takes one `Game.fromScene` game and a fixed player roster. Keep menus, changing rosters and loading outside that match. Share the same versions of the scene, input protocol and simulation data.

1. Define `players`, the per-player `input` layout, a `build` ID and a `batch` function. Turn per-player samples into the scene's inputs and actions in the supplied player order. For one-shot requests declare a `command` schema.
2. Open `Multiplayer.host(definition, props, options)` in an Effect scope. Give each live run a unique `match` ID. Bootstrap each `Multiplayer.client(definition, player, snapshot)` from `yield* host.snapshot`.
3. A client calls `yield* client.step(submission)`, renders the prediction and sends the result's `packet`. Pass it to `host.receive(player, packet)` using identity from the authenticated connection.
4. Drive predictions with `yield* host.step()`. Keep `batch` and `predict` pure. Missing input holds the previous sample by default. Commands never repeat automatically. Late changes can replace unconfirmed ticks.
5. Finalize each tick with `yield* host.confirm()`. Send the returned packet to every client, including the sender. Apply it with `client.receive(packet)` and read the corrected state. Use `session.frames` for final receipts. Only the host runs authority policies on confirmation.

Keep one driver per session. Stop prediction at `WindowExceeded` and let confirmations catch up. On divergence, compare build, seed, content and tick inputs. Recover from a trusted host snapshot.

Read [Prediction and rollback](https://arcadekit.dev/guides/multiplayer/).

## Choose a transport and what to share

- **Dedicated authority.** `ServerHost.start` from `arcadekit/server` drives its own fixed clock. Use `ServerHost.open` with `yield* server.advance` for manual control. Serve one authenticated player per connection with `server.serve(player, link)`.
- **Connections and lobbies.** `Transport` from `arcadekit/transport` supplies WebSocket and in-memory links. Bound queues and packet sizes. Use `Rooms` and `SessionAuth` from `arcadekit/rooms` for matchmaking, spectators and reconnects.
- **Private state.** A client running the full simulation receives state needed to reproduce it. For hidden objectives or per-player visibility, use `Replica.project` and `Interest` from `arcadekit/replication` to send filtered views of confirmed state instead. Test the payload each audience can actually read.
- **Tests.** Simulate delayed and duplicate input with `TestNetwork` from `arcadekit/testing`. Check that clients converge on confirmed state after correction, rewards are applied once, and reconnecting restores the right player and tick.

Read [Dedicated servers](https://arcadekit.dev/guides/server/), [Rooms](https://arcadekit.dev/guides/rooms/) and [State replication](https://arcadekit.dev/guides/replication/).
