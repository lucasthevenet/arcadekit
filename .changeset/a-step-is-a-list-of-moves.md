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
    Migrate.to(Move, { payload: (old) => ({ ...(old as Move0), run: false }) }),
    Migrate.rename(Phase, { playing: "play" }), // its scope tag with it
    Migrate.drop("game/Crane"),
  ]),
];
```

A step makes its renames of definitions first, then its renames of fields and of states' values, then its other moves, each kind in the order it lists them. A move whose subject the save doesn't hold does nothing, as a save holds no component that no entity had, no event with none waiting and no action with none queued. A move throws, naming what it was asked for, on a rename onto a name the save holds already, on a field a `map` or a rename names that the save's component doesn't have, and on a field `insert` adds that it has already, and the load fails with `"migration failed"`. A load refused for a name a save holds, or for a field it can't fit alone, names the move that fits it.

**Breaking**

- `Migrate.Contents` is gone, and `Migrate.step` takes a list of moves, not a function. `Migrate.step(from, (save) => { ... })` is `Migrate.step(from, [ ... ])`, and what a step did by hand to `save.world` it does in `Migrate.edit((world) => { ... })`, given the same `SnapshotContents`. A tool that edited a snapshot with `new Migrate.Contents(readSnapshot(bytes))` edits what `readSnapshot` returns, with `readSnapshot` and `writeSnapshot` of `arcadekit/Ecs`.
- A `Migrate.Migration` holds its `moves`, of the type `Migrate.Move`, where it held a function, `migrate`.
- A method that named something the save didn't hold threw. The move that replaces it does nothing.
- A rename onto a name the save holds already throws for every kind, as `renameComponent` did. `renameAction` put the actions among those of the name, `renameEvent` left two entries of one name in the events waiting, and `renameStateValue` renamed where the state was or was going whatever it held.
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
