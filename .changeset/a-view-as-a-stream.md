---
"arcadekit": minor
---

`ui.changes(view)` hands a UI a view as a Stream: its value now, then each new value, for as long as the Stream runs. The view is watched while the Stream runs, and only then. A reader that falls behind the frames gets the latest value, and none of those it missed.

`ui.send(action, payload)` returns an Effect that fails with `Action.InvalidPayload`, in place of an `Exit`. This breaks: what a UI sends is sent when the Effect runs. Yield it in an Effect, `yield* ui.send(Start)`, and run it in a button's `onclick`, `Effect.runSync(ui.send(Start))`.
