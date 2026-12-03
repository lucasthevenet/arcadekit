---
"arcadekit": minor
---

A field gives the names it had before with `Migrate.was`, and a load renames it before any step runs, so a step names the field as the game does and the rename needs no migration. Every field pipes, as a query and a system do, and `Migrate.was` is piped to it:

```ts
const Ship = Component.define("game/Ship", {
  shield: Field.f64.pipe(Migrate.was("armor")),
});
```

- `Migrate.was(...names)` takes one name at least, and gives the field it is piped to those names beside any it had. It works in `Component.define`, a relation's `fields` and `Singleton.define`.
- Before each step, the kit's, each plugin's and the game's, a load renames each field the save holds under such a name, with its values. A field of a component that a step renames is renamed after that step. The load then fits the field as a field of its new name: widened, or refused, as it would be.
- `Migrate.migrate` renames the same way before each step it runs, by the program's definitions, so that a step sees the names it sees in a load.
- A save that holds the field under its new name too keeps that one, and drops the other. Of two of its former names in one save, the load keeps the first in the save's order of fields.
- `App.make` and `Save.load` warn of the rename, and `Save.fit` returns it as `FieldRenamed`, with `component`, `from` and `to`, once, with what the load fitted.
- A step's `renameField` of a field from a name `Migrate.was` gives it fails, and says that `Migrate.was` renamed it before the steps ran.
- A former name that is a field of the component, or that two fields give, throws where the component or singleton is defined.
- No save holds the former names, and the world's hash doesn't read them.
- The refusal of a field removed beside one added of its type and length names `Migrate.was` for a rename and `removeField` for a removal.
- `FieldDef` has `was`, the names `Migrate.was` gives, and `pipe`, and `ComponentDef` has `formerly`, each former name with the field it names now. A field's `pipe` is on its prototype, so its own properties are its data alone, and a spread of a field copies no `pipe`.

**Breaking**

- `Save.Change` has the variant `FieldRenamed`. A game that matches the changes exhaustively, as with `Match.exhaustive` or a `switch` with a `never` check, handles it.
- `FieldDef` has `pipe`, so an object literal such as `{ kind: "u8" }` no longer compiles as a field. Make a field with `Field`.
