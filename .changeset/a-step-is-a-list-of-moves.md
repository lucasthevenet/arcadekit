---
"arcadekit": minor
---

A step of a migration is a list of moves. `Migrate.rename`, `Migrate.to`, `Migrate.drop` and `Migrate.edit` make them, each naming what the game has now by its definition and what the save holds by the name it had:

```ts
const migrations = [
  Migrate.step(1, [
    Migrate.rename(Health, "game/Hp"),
    Migrate.rename(Health, { points: "hp" }), // a field's name now, and the name it had
    Migrate.to(Health, {
      insert: { max: 10 },
      map: { armor: (armor: number) => armor * 2 },
    }),
    Migrate.rename(Struck, "game/Hit"),
    Migrate.to(Walk, { payload: (old) => ({ ...(old as Walk0), run: false }) }),
    Migrate.rename(Phase, { playing: "play" }), // its scope tag with it
    Migrate.drop("game/Crane"),
  ]),
];
```

A step follows these rules:

- Name everything by today's definitions, in every step. For each move but a drop, a load works out what the definition, field or state's value was called in the version the step migrates to, by undoing the renames of the steps that run after it, a plugin's and the game's alike. So a rename renames to that version's name, and a `to` in an early step finds a definition that a later step renames. `Migrate.migrate` to a version before the last step gives a save with the names of that version.
- `Migrate.drop` takes a name as the save holds it when the step starts. Drops run before the step's renames, so a step can drop a name and rename something else onto it.
- The renames of definitions happen together, and so do the renames of fields and of states' values, so two can swap names. The step's `to` and `edit` moves come last, in the order it lists them.
- A step renames each definition, field or value from one name, and each old name to one of them. A step that does otherwise refuses every save it runs on.
- A move whose subject the save doesn't hold does nothing, as a save holds no component that no entity had, no event with none waiting and no action with none queued. A rename or a `map` of a field the save's component doesn't have does nothing too.
- A move throws on a rename onto a name the save holds that no drop or rename of the same step frees, and on a field `insert` adds that the save's component has already, and the load fails with `"migration failed"`. A message about the save's shape, such as a name it holds already, names each definition and field as the save holds it just after the step, which may be a name that only a later step's rename writes. A message about a value names them by their names now.
- A load refused for a component a save holds, or for a field it can't fit alone, names the move that fits it.

**Breaking**

- `Migrate.Contents` is gone, and `Migrate.step` takes a list of moves, not a function. `Migrate.step(from, (save) => { ... })` is `Migrate.step(from, [ ... ])`, and what a step did by hand to `save.world` it does in `Migrate.edit((world) => { ... })`, given the same `SnapshotContents`. A tool that changed a snapshot with the methods of `new Migrate.Contents(readSnapshot(bytes))` makes the same moves with `Migrate.migrate({ version: 0, world: bytes }, 1, [Migrate.step(0, moves)])`. One that edited `contents.world` by hand edits what `readSnapshot` of `arcadekit/Ecs` returns, and writes it back with `writeSnapshot`.
- A `Migrate.Migration` holds its `moves`, of the type `Migrate.Move`, where it held a function, `migrate`.
- A method that named a component, an event, an action or a state the save didn't hold threw. The move that replaces it does nothing, and so do `Migrate.drop(Def, "field")`, a rename of a field and a `map` of one, for a field the save's component doesn't have.
- A step makes its drops, then its renames, then its `to` and `edit` moves, where the methods of a step ran in the order written. A method found a definition under its name now, and a move finds it under its name in the version the step migrates to, which a later step's rename gives.
- A rename onto a name the save holds that no drop or rename of the same step frees throws for every kind, as `renameComponent` did. `renameAction` put the actions among those of the name, `renameEvent` left two entries of one name in the events waiting, and `renameStateValue` renamed where the state was, or was going, even when the state was already at the new value or going to it.
- Each method of `Migrate.Contents` is a move:

| Method | Move |
| --- | --- |
| `save.renameComponent("old", Def)` | `Migrate.rename(Def, "old")` |
| `save.removeComponent("old")` | `Migrate.drop("old")` |
| `save.renameField(Def, "old", "field")` | `Migrate.rename(Def, { field: "old" })` |
| `save.addField(Def, "field", value)` | `Migrate.to(Def, { insert: { field: value } })` |
| `save.removeField(Def, "old")` | `Migrate.drop(Def, "old")` |
| `save.mapField(Def, "field", map)` | `Migrate.to(Def, { map: { field: map } })` |
| `save.renameEvent("old", Event)` | `Migrate.rename(Event, "old")` |
| `save.removeEvent("old")` | `Migrate.drop("old")` |
| `save.renameAction("old", Action)` | `Migrate.rename(Action, "old")` |
| `save.removeAction("old")` | `Migrate.drop("old")` |
| `save.mapPayloads(Event or Action, map)` | `Migrate.to(Event or Action, { payload: map })` |
| `save.renameState("old", State)` | `Migrate.rename(State, "old")` |
| `save.renameStateValue(State, "old", "value")` | `Migrate.rename(State, { value: "old" })` |
