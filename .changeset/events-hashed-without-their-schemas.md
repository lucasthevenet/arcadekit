---
"arcadekit": minor
---

The hash covers the events waiting to be read by folding each payload, field by field, in place of encoding each through its schema. An app with a hash check every tick paid a schema walk and a JSON write for every event a tick emitted: 256 waiting events of four fields cost 116 µs at a hash check, and cost 18 µs now (`hashWaiting`). A tick of a full horde's 600 events and the frame that draws them cost 350 µs with a hash check every tick, and cost 71 µs now (`hitsHashed`), where the same tick and frame with no hash check cost 34 µs (`hits`).

A payload's fields are folded with its keys sorted, so that one a game emitted and the same one loaded from a save fold alike: a schema writes a struct's fields in its own order, whatever order the game wrote them in, a field a game left undefined it reads back as null, and -0 it writes as 0. A payload that holds what plain data doesn't, such as a Date or a Map, has no fold of its own, and is covered by its schema's JSON form as every payload was before.

**Breaking**

- `world.hash()` of an app differs from what an earlier release computed whenever an event waits to be read, so a recording made with an earlier release no longer replays past its first hash check taken with one waiting. A world with no waiting events hashes as before, and a save holds what it held.
