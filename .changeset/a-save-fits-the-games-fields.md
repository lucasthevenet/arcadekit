---
"arcadekit": minor
---

A save loads after the game added, removed, reordered or widened a component's fields, with no migration and no new version. After the game's migrations, the load matches each component's fields to the game's by name. A field the save doesn't hold takes what a component given bare holds, a field the game no longer has is dropped with its values, the fields take the game's order, and a number field whose new type holds every value of its old one, such as an `f32` that is now an `f64`, is widened. `App.make` and `Save.load` log a warning that lists what the load changed. A save that needs no change loads as it was written. A `Transform3d.Position` or `Transform2d.Position` saved in 32-bit floats now loads with no migration.

The load still refuses with `"component changed"` a field of a type that may not hold its old values, a `Field.array` of another length, a field removed beside one added of the same type and length, which may be a rename, and a component stored another way. For a field, the message names the migration that converts it: `mapField`, or `renameField` for a rename. It listed the component's fields as saved and as the game has them.

Nothing breaks. Each save that loaded before loads as it did.
