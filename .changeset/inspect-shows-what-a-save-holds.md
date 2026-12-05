---
"arcadekit": minor
---

`app.inspect().stores` shows a copy of what a save holds of each store, and so does `world.contents().stores`, so a write to it changes nothing of the game. Under `Action.INTAKE` are the actions queued for the next tick, and `rests: true` while the game asks for no tick. Under `Event.STORE` are the events waiting to be read, for each event that has any waiting, with how many of them each system and handler has read. The doc of each constant gives its shape. What change queries have yet to visit is there too, under `"arcadekit/changes"`, a name with no constant. A payload that no save can hold, such as one its schema refuses, shows as `null`. Saving the game fails while it is held, as before. A snapshot and the hash hold what they held, byte for byte.

**Breaking**

- `inspect().stores[Event.STORE]` is a list of `{ name, waiting, read }`, where it held the waiting payloads by event name. Before, `stores[Event.STORE]["game/Hit"]`; now, `stores[Event.STORE].find(({ name }) => name === "game/Hit")?.waiting`.
- An action queued with no issuer has no `from` in `inspect().stores[Action.INTAKE].queued`, where it had `from: null`.
- A game at rest lists `Action.INTAKE` with nothing queued, as `{ queued: [], rests: true }`, where it left it out.
- An action queued while the game asks for no tick has `rests: true` beside `queued`.
- `stores` lists `"arcadekit/changes"` once a change query of the tick has looked, with nothing to visit too, where it never listed it.
- A payload whose JSON form is not plain data, such as a function, shows as `null`, where it showed as itself.
- A payload shows as JSON writes it, where one of `Schema.Any` showed as itself: a `Date` as its text, `NaN` as `null`, and a field that holds `undefined` or a function left out.
- `world.contents().stores` changes the same way.
