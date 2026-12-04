---
"arcadekit": minor
---

`app.inspect().stores` shows what a save holds of each store, and so does `world.contents().stores`. Under `Action.INTAKE` are the actions queued for the next tick, as `{ queued }`, each `{ name, payload, from? }` with its payload in its JSON form, and `rests: true` when the game is at rest. Under `Event.STORE` are the events waiting to be read, as one `{ name, waiting, read }` for each event that has any waiting, with how many of them each system and handler has read. What change queries have yet to visit is there too, under `"arcadekit/changes"`. A payload that no save can hold, such as one its schema refuses, shows as `null`, and saving the game fails while it is held, as before. A snapshot and the hash hold what they held, byte for byte.

**Breaking**

- `inspect().stores[Event.STORE]` is a list of `{ name, waiting, read }`, where it held the waiting payloads by event name. Before, `stores[Event.STORE]["game/Hit"]`; now, `stores[Event.STORE].find(({ name }) => name === "game/Hit")?.waiting`.
- An action queued with no issuer has no `from` in `inspect().stores[Action.INTAKE].queued`, where it had `from: null`.
- A game at rest lists `Action.INTAKE` with nothing queued, as `{ queued: [], rests: true }`, where it left it out.
