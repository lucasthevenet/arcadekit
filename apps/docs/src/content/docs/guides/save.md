---
title: "Save and resume a match"
topics: [save]
---

A checkpoint stores a match as a JSON string. It contains the tick, the seed, the players, every node with its states and timers, the random numbers and each [world](/guides/ecs/). Pass it back as `resume` to go on from the next tick.

A state that holds something JSON cannot, such as a `bigint` or a class, needs a schema: `Node.state(0n, { schema: Schema.BigInt })`. The props of a node in a [group](/guides/nodes/#add-and-remove-nodes-while-the-game-runs) are saved too, and take a schema with `props`. Saving throws when there is no JSON form for a value.

The page around a match is not in the checkpoint. Store any data it needs beside it. Here a node of the page saves the [race](/guides/testing/) every ten seconds, and starts from the saved checkpoint on the next launch.

```ts
import { Effect, Option, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { Save } from "arcadekit/save"

const Run = Save.define("run", { version: 1, schema: Schema.String })

class Game extends Node.Service<Game>()("Game", {
  make: Effect.fn(function*({ saved }: {
    readonly saved: { readonly value: string; readonly revision: number } | undefined
  }) {
    const revision = yield* Node.state(saved?.revision ?? 0), problem = yield* Node.state("")
    const match = yield* Session.add("Match", RaceGame, {
      at: Session.here(saved && { resume: saved.value }), props: { runId: "practice" }
    })
    const write = Effect.fn("Game.write")(function*(value: string) {
      yield* revision.set(yield* Run.write({ slot: "one", value, expectedRevision: yield* revision.get }))
    }, Effect.catch(error => problem.set(error._tag)))

    yield* Node.every("10 seconds", Effect.gen(function*() {
      const checkpoint = yield* match.checkpoint
      if (Option.isSome(checkpoint)) yield* Node.fork(write(checkpoint.value))
    }))
    return { match, problem: problem.get }
  })
}) {}
```

`match.checkpoint` is the last confirmed tick, or nothing while the match is not open. `Node.fork` writes beside the page, so a slow disk never holds up the game.

Read the save before the page starts, and give it to the root node as a prop. `Scoreboard` is your HTML of the race, and `PadKeys` your [table of keys](/guides/input/#say-which-keys-do-it).

```ts
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { IndexedDB } from "arcadekit/save"

const GameView = Browser.node(Game, (h, { match }) => h.main(h.session(match, Scoreboard)))

export const start = (element: Element) => Effect.gen(function*() {
  const saved = Option.getOrUndefined(yield* Run.read("one"))
  return yield* Browser.run(GameView, element, { props: { saved } }).pipe(Effect.provide(Input.layer(PadKeys)))
}).pipe(Effect.scoped, Effect.provide(IndexedDB.layer("race-run")))
```

A match without a page has the same two ends. Open it with `const session = yield* Session.run(RaceGame)`. `session.checkpoint()` returns the string, and `Session.run(RaceGame, { resume })` starts from it.

- `resume` is read once, when the match opens. To load another save, free the node that holds the match and spawn another.
- The seed, the players and the tick come from the checkpoint. Every node is made again and then gets its saved states and timers.
- The props of the game are in the checkpoint too, and `make` gets those again. The ones you pass beside `resume` do not change the match. A game with required props still needs them there, because the types ask for them with or without a checkpoint.
- Input that waits for the next tick and a policy that still waits for its answer are not in a checkpoint. Let them finish before you save if you need them.
- A checkpoint this game cannot go on from is refused whole. The match stays closed, and `match.link` has the status `"refused"`, with the reason `"checkpoint"`. Without a page, `Session.run` fails with `InvalidCheckpoint`.
- A checkpoint belongs to one `version` of the game, and another one refuses it. Raise it when the rules change, so that no match goes on by other rules than it began with.
- A checkpoint belongs to one build. Another state, another name or another child makes older ones unreadable. Store progress that must outlive a release as described below, and only load checkpoints you trust.

This is checkpoint format 10. Earlier saves need the version of ArcadeKit that made them.

## Store progress across releases

Use `Save.define` for settings, unlocks and personal bests. Each has a schema of its own, and a migration when that schema changes.

```ts
import { Effect, Option, Schema } from "effect"
import { IndexedDB, Save } from "arcadekit/save"

const ProfileV1 = Schema.Struct({ best: Schema.Int })
const Profile = Save.define("profile", {
  version: 2,
  schema: Schema.Struct({ best: Schema.Int, sound: Schema.Boolean }),
  migrations: [Save.migrate(1, 2, ProfileV1, old => ({ ...old, sound: true }))]
})

const record = (ticks: number) => Effect.gen(function*() {
  const slot = "local"
  const saved = Option.getOrUndefined(yield* Profile.read(slot))
  return yield* Profile.write({
    slot, expectedRevision: saved?.revision ?? 0,
    value: { best: Math.min(saved?.value.best ?? ticks, ticks), sound: saved?.value.sound ?? true }
  })
})

const stored = record(76).pipe(Effect.provide(IndexedDB.layer("race-profile")))
```

`IndexedDB.layer(database)` owns a connection to a dedicated browser database. Use `Save.memory` for a headless store. Provide it around the whole program to share records across scopes. To write another backend, provide `Save.Store` with `read` and an atomic `compareAndSet`.

- **Version** describes the schema. Reads return an Effect `Option` with `value`, `storedVersion` and `revision`. Migrations are synchronous and receive decoded values, and each result is checked against the next schema. Reading leaves storage unchanged. Writing the migrated value upgrades the stored version.
- **Revision** counts successful writes for a name and slot. Use `expectedRevision: 0` to create one. For updates, supply the revision you read. A write returns the new revision. A stale writer gets `Save.Conflict` and can read the slot again before it merges. A newer stored schema returns `Save.NewerVersion` and blocks downgrades.
- **Recovery** uses `Profile.readPrevious(slot)`. Each successful write keeps one prior revision. `Save.CorruptSave` reports unreadable data or a failed migration. `Save.InvalidValue` reports an invalid write. A full database reports `Save.QuotaExceeded`. Other backend failures use `Save.StorageError`. A failed transaction preserves both revisions.

Run `pnpm run test:save` in Chromium to check concurrent writers, quota exhaustion and connection cleanup. `pnpm run test:cross-browser` also checks recovery after page reloads across all five targets.
