---
"arcadekit": minor
---

A component, a relation, a tag or a singleton gives the names it had before with `Migrate.was`, as a field does, and a load renames it before any step runs, so a step names it as the game does and the rename needs no migration. Each of them pipes, as a query and a system do:

```ts
const Ship = Component.define("game/Ship", { shield: Field.f64 }).pipe(
  Migrate.was("game/Vessel")
);
const ChildOf = Component.relation("scene/ChildOf", {
  onTargetDespawn: "despawn",
}).pipe(Migrate.was("scene/Parent"));
const Stunned = Component.tag("game/Stunned").pipe(Migrate.was("game/Dazed"));
const Level = Singleton.define(
  "game/Level",
  { floor: Field.u8 },
  { floor: 0 }
).pipe(Migrate.was("game/Stage"));
```

- `Migrate.was(...names)` piped to a component, a relation, a tag or a singleton returns the one given, with those names beside any it had. A query that took it before holds it still.
- Before each step, the kit's, each plugin's and the game's, and in the fit when no step ran, a load renames each component and singleton the save holds under such a name, with its data and what its change queries had yet to visit. Its fields are then renamed by their own `Migrate.was`, so a component and a field renamed together both load.
- `Migrate.migrate` renames the same way before each step it runs.
- `App.make` and `Save.load` warn of the rename, and `Save.fit` returns it as `ComponentRenamed`, with `from` and `to`.
- A save that holds a component under two names that load as one, its name and a former one or two former ones, is refused with `"component changed"`, until a step removes one with `removeComponent`.
- A step's `renameComponent` from a name `Migrate.was` gives fails, and says that `Migrate.was` renamed it already.
- A former name that is another component's name, or that two components give, throws where a world meets both.
- No save holds the former names, and the world's hash doesn't read them.
- The refusal of a component this program doesn't define names `Migrate.was` for a rename and `removeComponent` for a removal.
- `ComponentDef` has `was`, the names `Migrate.was` gives, and `pipe`.

**Breaking**

- `Save.Change` has the variant `ComponentRenamed`. A game that matches the changes exhaustively, as with `Match.exhaustive` or a `switch` with a `never` check, handles it.
