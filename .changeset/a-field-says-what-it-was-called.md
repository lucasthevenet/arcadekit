---
"arcadekit": minor
---

A field's definition says what it was called before, and a load renames it with no migration. `Component.define` and `Component.relation`, for its own fields, take `was`: for a field, the name a save may hold it under, or a list of names for a field renamed more than once.

```ts
const Ship = Component.define(
  "game/Ship",
  { shield: Field.f64 },
  { was: { shield: "armor" } }
);
```

- A load renames a field saved under a name of `was`, with its values, after the migrations, then fits it as a field of its new name: widened, or refused, as it would be. A migration's step sees it under the name the save holds.
- A save that holds the field under its new name too keeps that one, and drops the other.
- `App.make` and `Save.load` warn of the rename, and `Save.fit` returns it as `FieldRenamed`, with `component`, `from` and `to`.
- A name of `was` that is a field of the component, or that two fields give, throws where the component is defined. A field `was` names that the component doesn't have doesn't compile.
- No save holds `was`, and the world's hash doesn't read it.
- The refusal of a field removed beside one added of its type and length names `was` first, but for a singleton, whose definition takes none.
- `ComponentDef` has `formerly`, each name of `was` with its field.

**Breaking**

- `Save.Change` has the variant `FieldRenamed`. A game that matches the changes exhaustively, as with `Match.exhaustive` or a `switch` with a `never` check, handles it.
