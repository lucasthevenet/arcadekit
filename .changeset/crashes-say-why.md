---
"arcadekit": minor
---

A match or a page that crashes now says why.

- When a rule or a policy fails, the room refuses every link as `closed`, so pages learn of it instead of showing a match that stands still. `Room.pace` logs the cause.
- `Browser.run`, `Browser.attach` and `Browser.drive` log a rule or a view that throws. The page used to go blank with nothing in the console. An asset that does not load is still a typed error for the page to handle.
