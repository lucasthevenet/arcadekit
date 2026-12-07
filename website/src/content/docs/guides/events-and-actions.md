---
title: "Events and actions"
description: "An event records something the simulation did, for the game's rules, and a signal records it for the game's views. An action is a request to change the game. Learn how to use all three, and how actions are validated, applied or refused."
---

An **event** records something that happened in the simulation, for the game's rules to read. A **signal** records it for the game's views alone: the frame stage, the input stage, sound and a UI. An **action** is a request to change the game, which its handler validates and then applies or refuses.

## Choose an event or a signal

Ask whether a rule of the game reads it. If one does, it is an event. If only the views hear it, it is a signal.

- An event waits in the world until every system of the tick has had its chance to read it. A save, the world's hash, a capture and a rewind hold it, a refused action takes back what its handler read, and a [migration](migrating-saves.md) can rename it or change its payloads.
- A signal never enters the world. The frame stage, the input stage and code outside the simulation hear it. A save, the hash and a capture leave it out, so a tick can emit hundreds of damage numbers and sounds at no cost to them.
- The code of the tick reads events and never a signal. A system of the tick or a handler that asks for a `Signal.Reader` throws, and the error says what to do.
- The views hear both. A system of the frame or input stage reads an event as it reads a signal.

## Emit and read an event

```ts
import { Component, EntityId, Event, Field, Query, System } from "arcadekit";
import { Schema } from "effect";

const Body = Component.define("physics/Body", { y: Field.f32 });
const Bodies = Query.all(Body);

const Landed = Event.define(
  "physics/Landed",
  Schema.Struct({ entity: EntityId })
);

const Ground = System.tick("physics/Ground", function* () {
  const landed = yield* Event.Emitter(Landed);
  (yield* Query.View(Bodies)).each((body, entity) => {
    if (body.y <= 0) {
      landed.emit({ entity }); // a plain call, fine inside a loop
    }
  });
});

const Dust = System.tick("fx/Dust", function* () {
  for (const { entity } of (yield* Event.Reader(Landed)).read()) {
    // every event this system hasn't seen
  }
});
```

- Every system sees every event exactly once, whatever order systems run in. A system that a condition [switched off](systems.md#run-a-system-only-when-a-condition-holds) hears no event from the ticks it skipped.
- A system reads only what was emitted before it began to run. A system that runs before the emitter therefore sees the event on the next tick, and so does the emitter itself, so the entities its own events name are spawned by the time it reads them.
- An event is dropped once every system has had a chance to read it.
- The frame and input stages also see every event once, however many ticks ran between two frames. Sound and a UI follow the game by reading events there. A UI hears an event through its bridge with [`ui.events`](ui.md#hear-the-games-events), a Stream, once each, in the frame after its tick.
- A system never waits for an event. It reads what is there and finishes within its tick.
- Only the simulation emits: a system of the tick, an action handler or a plugin's `setup`. An event is in no log, so emitting from anywhere else throws. Code outside the simulation issues an [action](#define-and-issue-an-action) whose handler emits the event.

An emitter emits and reads nothing. A system that emits an event and reads it too asks for both handles, `Event.Emitter(Landed)` and `Event.Reader(Landed)`, and they share where it has read to.

An event is a fact, so name it in the past tense, prefixed with its feature, such as `"physics/Landed"`. The name identifies the event within an app, among its events and signals. A second, different event or signal with the same name is refused when it is first used.

The payload's type comes from the schema. Emitting validates nothing, so it stays cheap inside a loop. A save uses the schema to store the events waiting to be read. `Event.encode` and `Event.decode` use it to convert a payload to JSON and back, and each returns an `Exit` that fails with `Event.Invalid`. An event with no payload takes only its name, `Event.define("Started")`.

## Emit and hear a signal

```ts
import { Query, Signal, System, Transform2d } from "arcadekit";
import { Schema } from "effect";

const Sparked = Signal.define(
  "fx/Sparked",
  Schema.Struct({ x: Schema.Number, y: Schema.Number })
);

const Sparks = System.tick("fx/Sparks", function* () {
  const sparked = yield* Signal.Emitter(Sparked);
  (yield* Query.View(Query.all(Transform2d.Position))).each(({ x, y }) => {
    sparked.emit({ x, y });
  });
});

const Draw = System.frame("fx/Draw", function* () {
  for (const { x, y } of (yield* Signal.Reader(Sparked)).read()) {
    // a spark at (x, y), drawn once
  }
});
```

- The frame and input stages hear every signal once, however many ticks ran between two frames. A UI hears a signal through its bridge with [`ui.events`](ui.md#hear-the-games-events), as it hears an event.
- After a session takes the game back to run the same ticks again, each signal of those ticks is heard once. After the game goes back and plays on, as an undo does, its signals are heard afresh.
- A signal that the handler of a refused action emitted is never heard.
- Only the simulation emits a signal, as only it emits an event.
- `app.inspect().events` lists the events and signals of the last tick, by name.

Name a signal as you name an event. Its schema gives the payload's type and is used for nothing else, since nothing encodes a signal. A signal with no payload takes only its name, `Signal.define("Started")`.

## Define and issue an action

An action is how anything outside the simulation changes the game, such as a player's move, a UI button or a message from another machine.

```ts
import { Action, Commands, EntityId, World } from "arcadekit";
import { Effect, Schema } from "effect";

class NoSuchFighter extends Schema.TaggedError<NoSuchFighter>()(
  "NoSuchFighter",
  {}
) {}

const Strike = Action.define("duel/Strike", {
  payload: Schema.Struct({ attacker: EntityId, target: EntityId }),
  error: NoSuchFighter,
});

const strike = Action.handler(Strike, function* ({ attacker, target }) {
  const world = yield* World;
  if (!world.isAlive(attacker) || !world.isAlive(target)) {
    return yield* NoSuchFighter.make({});
  }
  (yield* Commands).despawn(target);
});
```

List the handler in a plugin's `handlers`. The app then accepts the action in two ways:

- **`app.dispatch(Strike, payload)`** applies it immediately. Its Effect succeeds with the handler's result, or fails with why it was refused. Use it for turn-based input.
- **`app.enqueue(Strike, payload)`** queues it for the start of the next tick, where a refusal becomes an `Action.Rejected` event. Use it for real-time input. A payload the schema refuses is refused at once. `enqueue` then fails with `Action.InvalidPayload`, and nothing is queued or logged.

Dispatching an action that has no handler, or with the wrong payload, is a compile error.

Both are for code outside the simulation, such as the entry point, the network or a test. They are the only way such code changes the game, because an app has no world to write and `app.read` takes nothing that writes. Everything that changes a game from outside is therefore logged, and a [replay](replays.md) reproduces it.

- `dispatch` works only between ticks. It throws during a tick, during the frame or input stage, and from a handler.
- In a multiplayer game, use `enqueue` only. On an app a session has taken over, `dispatch` throws, because it would change this machine's game alone. See [sessions](sessions.md).

The payload's type comes from the schema. Its JSON encoding is what the log and saves store, and what other peers receive. Bigints and dates in a payload are converted along the way. An action with no payload takes only its name, `Action.define("Pass")`, is issued with `undefined`, and is logged as `null`.

## Check and refuse an action

Before the handler runs, the app validates the payload against the schema, including refinements the compiler can't see, such as a number between 1 and 10. A mismatch fails with `Action.InvalidPayload`.

The handler checks the game's rules and refuses with a typed error, a tagged class made with `Schema.TaggedError`. Fail with it and return, as in `return yield* NoSuchFighter.make({})`. Without the `return`, TypeScript doesn't know that the code below is unreachable. The caller handles the refusal by its tag, and the `Exit`'s type lists the possible errors. Give each error its own tag, because two classes with the same tag are caught as one, with no warning.

The action declares the schema of its error beside its payload in `Action.define`, as `{ payload, error: NoSuchFighter }`, or `{ error: Schema.Union([NoSuchFighter, NotYourTurn]) }` for several. An action without an `error` can't be refused. A handler that fails with an error outside the schema doesn't compile, and the compiler names the error. The schema gives a refusal its JSON form, so every peer and a save hold the same refusal. Each error has a `_tag`, as a `Schema.TaggedError` or a `Schema.TaggedStruct` has, and a schema without one doesn't compile.

A refusal changes nothing, even after the handler has written to the world, so a handler can check as it goes. A refusal rolls back:

- its writes to components, and the random numbers it drew
- the commands it queued, and the ids of the entities they would have spawned, so the next entities get the ids they would have had
- the events and signals it emitted, and the actions it enqueued
- its position in the events it read and in its change queries, so the next action sees what this one saw

The same applies to a handler that dies from a bug halfway through. A refused action isn't logged, so a replay never runs it. Anything it left behind would therefore make the replay diverge. A bug isn't a refusal, though: a queued action whose handler dies fails the tick, as a system that dies does, and `app.tick` throws once the tick's other actions and systems have run.

A refusal doesn't roll back anything outside the world, such as a module variable the handler changed. A field's value is read-only, so a handler replaces it, and a refusal puts the old value back. A fiber the handler forks ends with the handler. A fiber that would outlive it makes `dispatch` throw, with the handler's changes undone. A refusal also doesn't undo a write forced through a raw column of a component the query [only reads](queries.md#name-what-a-query-writes), which only an app made with `verifyFrames` refuses.

A handler follows a few rules of its own:

- It finishes at once, and doesn't wait.
- It changes which entities exist through `Commands` alone, and sets a component of one entity through `World.writes`. A handler that requires `Entities` doesn't compile, since a refusal could not take back a change made at once. See [create and change entities](components.md#create-and-change-entities).
- It reads its own writes while it runs.
- It can't dispatch another action. It issues one with `Actions.enqueue`, and a refusal rolls that back too.

An accepted action costs one copy of what it is about to write, and no copy back. A `world.set` copies one row, in about 0.2 µs. A loop copies the columns of the query's terms in each table it visits, except the terms it only reads. With the storage core alone, code uses the same mechanism: `world.begin()`, then `world.commit()` or `world.rollback()`.

## Check who issued an action

A handler receives the action's origin alongside the payload:

```ts sketch
const pass = Action.handler(Pass, function* (_, { from }) {
  const turn = yield* Singleton.Read(Turn);
  if (turn.player !== from) {
    return yield* NotYourTurn.make({});
  }
  /* … */
});
```

In a multiplayer game, `from` is the name of the peer that issued the action, the same on every peer. In a single-player game it is `undefined`, as it is for actions the simulation issues itself. Check permissions against `from`, never against a name in the payload, which the sender controls.

The log and a save keep `from` for queued actions, and so does a refusal of one, so a UI can show players their own refusals.

## Read the refusals of an action

A queued action that is refused becomes an event, `Action.Rejected`, which a rule of the game can read. `Action.rejected(action)` is the signal of one action's refusals, which the views hear, with its payload and its error typed:

```ts sketch
const Refusals = System.frame("ui/Refusals", function* () {
  for (const { error, from } of (yield* Signal.Reader(
    Action.rejected(Strike)
  )).read()) {
    if (error._tag === "NoSuchFighter") {
      /* … */
    }
  }
});
```

Each refusal is `{ payload, error, from }`: the payload the handler received, an error the action's schema takes, and who issued it. A payload that the action's schema doesn't take never reaches the handler, and isn't among them. A component of Effect UI hears them through its bridge, with [`rejected`](ui.md#read-views-hear-events-and-send-actions).

`Action.Rejected` is the event of every refusal, whatever the action. It carries the action's name, its payload in JSON form, the error in JSON form with its `_tag`, and `from`. Its error is a refusal the action declares, `Action.InvalidPayload` for a payload the schema doesn't take, or `Action.Unknown` for an action the game has no handler for.

A schema validates only a payload's shape. Have the handler check whether an entity id in the payload is still alive, and whether it belongs to the player who sent it.

## Issue an action from the game

A system or a handler issues actions through the `Actions` service, so bots follow the same rules as players:

```ts sketch
const Bot = System.tick("game/Bot", function* () {
  (yield* Action.Actions).enqueue(Strike, { attacker, target });
});
```

The action is applied at the start of the next tick. The service's `handles(action)` reports whether the game has a handler for an action, and `enqueue` throws without one.

`Actions.enqueue` and `app.enqueue` are the same, and where they are called decides whether the action is logged. From a tick, a handler or a plugin's `setup`, the action is the simulation's own. It isn't logged, because a replay's own systems issue it again. Between ticks, the action is input, like a key press or a UI button, and is logged. The frame and input stages count as between ticks, because they are outside the simulation and a replay runs neither.

## Issue an action from JSON

Input that arrives as JSON goes through `app.dispatchByName(name, json)` or `app.enqueueByName(name, json)`. With `dispatchByName`, an unknown name or an invalid payload fails with `Action.Unknown` or `Action.InvalidPayload`. With `enqueueByName`, it becomes an `Action.Rejected` event. Neither crashes the game.

Both accept the issuer as a third argument, for a program that relays actions on someone else's behalf, such as a server for its clients: `app.enqueueByName(name, json, client)`. Don't pass it on an app in a session, where each peer's actions carry that peer's own name.

The JSON form of no payload is `null`: `app.enqueueByName("duel/Pass", null)`. A payload that is no JSON value, such as none at all, is refused where `enqueueByName` is called. It fails with `Action.InvalidPayload`, as `enqueue` does, and nothing is queued, logged or sent to the other peers.

`app.actionLog` holds every action from outside the simulation, in JSON form, with hash checks of the world's hash among them. `Replay.record(app)` gives the log with how long each tick was. `Replay.encode` and `Replay.decode` convert that recording to bytes and back. See [replays](replays.md).

## Read more

- [`Event`](/reference/arcadekit/Event), [`Signal`](/reference/arcadekit/Signal) and [`Action`](/reference/arcadekit/Action) in the API reference.
- [`examples/duel`](../../../../../examples/duel), a turn-based game built on actions.
