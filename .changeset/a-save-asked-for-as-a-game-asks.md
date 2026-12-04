---
"arcadekit": patch
---

The doc comments of `Save.Asked` and `Save.slot` emit the event as a game does, `(yield* Event.Emitter(Save.Asked)).emit(...)`, where they wrote `Save.Event.Emitter(Asked)`, which `Save` doesn't export and which threw when followed. The doc comment of `Save.autosave` says that `Save.Status` returns a slot's status, where it said a `yield*` of `Save.slot(name)` did. Nothing breaks.
