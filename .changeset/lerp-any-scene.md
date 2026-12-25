---
"arcadekit": minor
---

A renderer view can now blend the scenes it reads, not only its own model. Name the scene in `h.lerp` as you do in `h.get`.

- `h.lerp(Duel, d => d.x)` reads what `Duel` shares. `h.lerp(Boat, key, b => b.x)` reads one member of a collection.
- `h.predicted.lerp(Duel, …)` in the view of a local scene blends what an online session predicts. `h.confirmed.lerp(…)` in a view inside the session blends what is confirmed.
- The result is `undefined` where `get` is.

```ts
// A page that keeps a marker above a car of an online race
const PageView = Canvas.scene(PageLogic).make({
  size: [320, 180],
  view: h => {
    const x = h.predicted.lerp(Race, r => r.x)
    return [
      h.children.race(RaceView),
      x === undefined ? null : h.circle("marker", { x, y: 70, radius: 3, fill: "teal" })
    ]
  }
})
```

A blend starts from what the last tick showed. After a rollback a thing glides once from where the player saw it to where it is. When a session skips a tick it stands still, and a scene that has just been mounted is drawn where it is.

A match that is opened again in the place of an earlier one no longer starts with a blend from the last model of that one.
