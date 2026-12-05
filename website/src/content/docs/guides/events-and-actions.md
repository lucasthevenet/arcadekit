---
title: "Events and actions"
description: "A message tells the game's rules what the simulation did, and an event tells its views. An action is a request to change the game. Learn how to use all three, and how actions are validated, applied or refused."
---

A **message** tells the game's rules that something happened in the simulation. An **event** tells its views: the frame stage, the input stage, sound and a UI. An **action** is a request to change the game, which its handler validates and then applies or refuses.

## Choose a message or an event

Ask whether a rule of the game reads it. If one does, it is a message. If it is for the views alone, it is an event.

- A message waits in the world until every system of the tick has had its chance to read it. A save, the world's hash, a capture and a rewind hold it, a refused action takes back what its handler read, and a [migration](migrating-saves.md) can rename it or change its payloads.
- An event never enters the world. The frame stage, the input stage and code outside the simulation hear it, and a save, the hash and a capture leave it out, so a tick can emit hundreds of damage numbers and sounds at no cost to them.
- The code of the tick reads messages and never an event. A system of the tick or a handler that asks for an `Event.Reader` throws, and the error says what to do.
- The views hear both: a system of the frame or input stage reads a message as it reads an event.

A name identifies a message or an event within an app, whichever it is. A second, different one with the same name, of either kind, is refused when it is first used.

## Emit and read a message

```ts
import { Component, EntityId, Field, Message, Query, System } from "arcadekit";
import { Schema } from "effect";

const Body = Component.define("physics/Body", { y: Field.f32 });
const Bodies = Query.all(Body);

const Landed = Message.define(
  "physics/Landed",
  Schema.Struct({ entity: EntityId })
);

const Ground = System.tick("physics/Ground", function* () {
  const landed = yield* Message.Emitter(Landed);
  (yield* Query.View(Bodies)).each((body, entity) => {
    if (body.y <= 0) {
      landed.emit({ entity }); // a plain call, fine inside a loop
    }
  });
});

const Dust = System.tick("fx/Dust", function* () {
  for (const { entity } of (yield* Message.Reader(Landed)).read()) {
    // every message this system hasn't seen
  }
});
```

- Every system sees every message exactly once, whatever order systems run in. A system that a condition [switched off](systems.md#run-a-system-only-when-a-condition-holds) hears no message from the ticks it skipped.
- A system reads only what was emitted before it began to run. A system that runs before the emitter therefore sees the message on the next tick, and so does the emitter itself, so the entities its own messages name are spawned by the time it reads them.
- A message is dropped once every system has had a chance to read it.
- A system never waits for a message. It reads what is there and finishes within its tick.

An emitter emits and reads nothing. A system that emits a message and reads it too asks for both handles, `Message.Emitter(Landed)` and `Message.Reader(Landed)`, and they share where it has read to.

## Emit and hear an event

```ts
import { Event, Query, System, Transform2d } from "arcadekit";
import { Schema } from "effect";

const Sparked = Event.define(
  "fx/Sparked",
  Schema.Struct({ x: Schema.Number, y: Schema.Number })
);

const Sparks = System.tick("fx/Sparks", function* () {
  const sparked = yield* Event.Emitter(Sparked);
  (yield* Query.View(Query.all(Transform2d.Position))).each(({ x, y }) => {
    sparked.emit({ x, y });
  });
});

const Draw = System.frame("fx/Draw", function* () {
  for (const { x, y } of (yield* Event.Reader(Sparked)).read()) {
    // a spark at (x, y), drawn once
  }
});
```

- The frame and input stages hear every event once, however many ticks ran between two frames. Sound and a UI follow the game by hearing events there. A UI hears one through its bridge with [`ui.events`](ui.md#hear-the-games-events), a Stream, once each, in the frame after its tick.
- After a session takes the game back to run the same ticks again, each event of those ticks is heard once. After the game goes back and plays on, as an undo does, its events are heard afresh.
- An event that the handler of a refused action emitted is never heard.
- `app.inspect().events` lists the events and messages of the last tick, by name.

## Emit from the simulation alone

Only the simulation emits: a system of the tick, an action handler or a plugin's `setup`. Neither a message nor an event is in a log, so emitting from anywhere else throws. Code outside the simulation issues an [action](#define-and-issue-an-action) whose handler emits it.

A message or an event is a fact, so name it in the past tense, prefixed with its feature, such as `"physics/Landed"`.

The payload's type comes from the schema. Emitting validates nothing, so it stays cheap inside a loop. A save uses a message's schema to store the messages waiting to be read. `Message.encode` and `Message.decode` use it to convert a payload to JSON and back, and each returns an `Exit` that fails with `Message.Invalid`. One with no payload takes only its name, `Message.define("Started")` or `Event.define("Started")`.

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
- **`app.enqueue(Strike, payload)`** queues it for the start of the next tick, where a refusal becomes an `Action.Rejected` message. Use it for real-time input. A payload the schema refuses is refused at once. `enqueue` then fails with `Action.InvalidPayload`, and nothing is queued or logged.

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
- the messages and events it emitted, and the actions it enqueued
- its position in the messages it read and in its change queries, so the next action sees what this one saw

The same applies to a handler that dies from a bug halfway through. A refused action isn't logged, so a replay never runs it. Anything it left behind would therefore make the replay diverge. A bug isn't a refusal, though: a queued action whose handler dies fails the tick, as a system that dies does, and `app.tick` throws once the tick's other actions and systems have run.

A refusal doesn't roll back anything outside the world, such as a module variable the handler changed. A field's value is read-only, so a handler replaces it, and a refusal puts the old value back. A fiber the handler forks ends with the handler. A fiber that would outlive it makes `dispatch` throw, with the handler's changes undone. A refusal also doesn't undo a write forced through a raw column of a component the query [only reads](queries.md#name-what-a-query-writes), which only an app made with `verifyFrames` refuses.

A handler follows a few rules of its own:

- It finishes at once, and doesn't wait.
- It changes which entities exist through `Commands`, and sets a component of one entity through `World.writes`. See [create and change entities](components.md#create-and-change-entities).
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

A queued action that is refused becomes an `Action.Rejected` message, which a rule of the game reads, and an event of `Action.rejected(action)`, which the views hear. The event is that one action's refusals, with its payload and its error typed:

```ts sketch
const Refusals = System.frame("ui/Refusals", function* () {
  for (const { error, from } of (yield* Event.Reader(
    Action.rejected(Strike)
  )).read()) {
    if (error._tag === "NoSuchFighter") {
      /* … */
    }
  }
});
```

Each refusal is `{ payload, error, from }`: the payload the handler received, an error the action's schema takes, and who issued it. A payload that the action's schema doesn't take never reaches the handler, and isn't among them.

`Action.Rejected` is the message of every refusal, whatever the action, which a system of the tick reads. It carries the action's name, its payload in JSON form, the error in JSON form with its `_tag`, and `from`. Its error is a refusal the action declares, `Action.InvalidPayload` for a payload the schema doesn't take, or `Action.Unknown` for an action the game has no handler for.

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

Input that arrives as JSON goes through `app.dispatchByName(name, json)` or `app.enqueueByName(name, json)`. With `dispatchByName`, an unknown name or an invalid payload fails with `Action.Unknown` or `Action.InvalidPayload`. With `enqueueByName`, it becomes an `Action.Rejected` message. Neither crashes the game.

Both accept the issuer as a third argument, for a program that relays actions on someone else's behalf, such as a server for its clients: `app.enqueueByName(name, json, client)`. Don't pass it on an app in a session, where each peer's actions carry that peer's own name.

The JSON form of no payload is `null`: `app.enqueueByName("duel/Pass", null)`. A payload that is no JSON value, such as none at all, is refused where `enqueueByName` is called. It fails with `Action.InvalidPayload`, as `enqueue` does, and nothing is queued, logged or sent to the other peers.

`app.actionLog` holds every action from outside the simulation, in JSON form, with hash checks of the world's hash among them. `Replay.record(app)` gives the log with how long each tick was. `Replay.encode` and `Replay.decode` convert that recording to bytes and back. See [replays](replays.md).

## Read more

- [`Message`](/reference/arcadekit/Message), [`Event`](/reference/arcadekit/Event) and [`Action`](/reference/arcadekit/Action) in the API reference.
- [`examples/duel`](../../../../../examples/duel), a turn-based game built on actions.
