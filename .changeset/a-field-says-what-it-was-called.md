---
"arcadekit": minor
---

A field says what it was called before, and a load renames it with no migration. `Field.was(field, ...names)` is the field given, which a save may also hold under each of `names`. It works in `Component.define`, a relation's `fields` and `Singleton.define`.

```ts
const Ship = Component.define("game/Ship", {
  shield: Field.was(Field.f64, "armor"),
});
```

- A load renames a field saved under one of its former names, with its values, after the migrations, then fits it as a field of its new name: widened, or refused, as it would be. A migration's step sees it under the name the save holds.
- A save that holds the field under its new name too keeps that one, and drops the other. Of two of its former names in one save, the load keeps the first in the save's order of fields.
- `App.make` and `Save.load` warn of the rename, and `Save.fit` returns it as `FieldRenamed`, with `component`, `from` and `to`.
- A former name that is a field of the component, or that two fields give, throws where the component or singleton is defined.
- No save holds the former names, and the world's hash doesn't read them.
- The refusal of a field removed beside one added of its type and length names `Field.was` first.
- `FieldDef` has `was`, the names `Field.was` gives, and `ComponentDef` has `formerly`, each of them with the field it names now.

**Breaking**

- `Save.Change` has the variant `FieldRenamed`. A game that matches the changes exhaustively, as with `Match.exhaustive` or a `switch` with a `never` check, handles it.
