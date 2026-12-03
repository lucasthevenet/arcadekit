---
"arcadekit": minor
---

An event, an action or a state gives the names it had before with `Migrate.was`, as a component and a field do, and the rename needs no migration. Each of them pipes, as a query and a system do:

```ts
const Struck = Event.define(
  "game/Struck",
  Schema.Struct({ by: Schema.Int })
).pipe(Migrate.was("game/Hit"));
const Steer = Action.define("game/Steer", {
  payload: Schema.Struct({ dx: Schema.Int }),
}).pipe(Migrate.was("game/Move"));
const Phase = State.define("game/Phase", ["menu", "playing"]).pipe(
  Migrate.was("game/Mode")
);
```

- `Migrate.was(...names)` piped to an event, an action or a state returns the one given, with those names beside any it had, in its `was`. A system or a handler that took it before holds it still.
- Before each step, the kit's, each plugin's and the game's, and in the fit, a load renames what the save holds under such a name: an event's payloads waiting to be read, with where each system had read to; an action's queued entries, each in its place in the queue; a state, with its value and the tag of the entities scoped to each value the save holds. A step then maps their payloads with `mapPayloads`, and renames a state's value with `renameStateValue`, by the definition as it is now. `Migrate.migrate` renames the same way.
- `App.make` and `Save.load` warn of each rename, and `Save.fit` returns them as `StateRenamed`, `EventRenamed` and `ActionRenamed`, with `from` and `to`.
- A save that holds a state under two names that load as one is refused with `"component changed"`, and one that holds events waiting under two such names with `"store changed"`, until a step removes one. Actions queued under two such names load, each in its place, as `renameAction` leaves them.
- A step's `renameEvent`, `renameAction` or `renameState` from a name `Migrate.was` gives fails, and says that `Migrate.was` renamed it already.
- A definition's own name throws where it is piped. A former name that is another event's or action's name, or that two of a kind give, throws where an app meets both: an event where it is emitted or read, an action among the handlers. A state's former name that is another state's, singleton's or component's name, or one another gives, throws where a world holds both.
- No save holds the former names, and neither the world's hash nor a session's hash of the game reads them.
- `renameState` renames the tag of every value the save holds, which `renameStateValue` then renames where the state no longer has the value, and a save that holds the tags alone. It renamed only the tags of the values the state has now.
- `renameStateValue` renames the tag of a value in a save that holds the tags alone, the save of a game that never looked at the state. It threw for a save that holds no state.
- `renameEvent` throws when the save already holds events of the new name waiting. It left two entries of one name, which loaded with each reader's place wrong.
- The refusal of a store this world doesn't have no longer suggests `renameEvent` and `renameAction`.

**Breaking**

- `Save.Change` has the variants `StateRenamed`, `EventRenamed` and `ActionRenamed`. A game that matches the changes exhaustively, as with `Match.exhaustive` or a `switch` with a `never` check, handles them.
- `Action.Action` and `Action.Any` gain `was` and `pipe`, and `Event.Event` and `State.State` gain `was` and `pipe`, so an object literal typed as an action no longer compiles.
