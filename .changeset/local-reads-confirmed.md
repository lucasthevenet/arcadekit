---
"arcadekit": minor
---

A local scene now reads what an online session has confirmed, which is also what it hears. A score, a winner or a menu that hangs on one is never taken back.

- `$.get`, `$.all`, `h.get` and `h.all` of a local scene read the newest confirmed commit. `$.predicted` and `h.predicted` hold the same reads of what the player sees.
- A view inside the session still draws the prediction. `h.confirmed.model`, `h.confirmed.get` and `h.confirmed.all` are what is confirmed beside it.
- A local scene that a view of an online session adds with `h.place` starts and stops with what the session has confirmed, and gets its props from there. A winner that was predicted and then taken back used to start its fanfare.

```ts
// A HUD beside an online race
const HudView = Browser.scene(HudLogic).make({
  view: h => h.div(
    h.p(`Lap ${h.get(Race)?.lap ?? 1}`),
    h.p(`${h.predicted.get(Race)?.speed ?? 0} km/h`)
  )
})
```

Use `predicted` where a local scene has to keep up with the picture, such as a camera that follows a car or a rule that decides what a press means. A `Session.local` predicts nothing, so offline games play as before.
