---
"arcadekit": minor
---

`Save.fit(game, save)` reads a save as `App.make(game, { save })` and `Save.load` do, and makes no app. It returns, as an `Exit`, the save brought up to the game's version and fitted to its components and events, with the list of what the load changed, or the `Save.LoadRefused` the load fails with. A load still only logs what it changed. The three read a save in one place, so they agree on every save.

Each change is a `Save.Change`, which a game tells apart by its `_tag`: `FieldAdded`, `FieldDropped`, `FieldWidened`, `FieldsReordered`, `EventDropped` and `PayloadsDropped`, naming the component, the field or the event as the game defines it. A save that needs no change fits as the very save given, with no change.

A test keeps a game's old saves loading: it holds the bytes of a save of each build that changed what the game saves, and checks that each fits with the changes it states. The guides on saving and on migrating saves show how.

Nothing breaks. Each save that loaded before loads as it did.
