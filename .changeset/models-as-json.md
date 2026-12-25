---
"arcadekit": patch
---

A checkpoint keeps every value that the schema of a scene has a JSON form for, in its model and in the messages of its timers.

- A `bigint` in a model used to throw as soon as the session was saved, hosted, recorded or fingerprinted, and when a client corrected a tick. All of these work now.
- `Infinity` and `NaN` were saved as `null`. The checkpoint was refused when it was read, or, where the schema also takes `null`, the game went on with another value.

Checkpoints stay at format 5. What JSON could already hold is saved and read exactly as before, so existing checkpoints load as they did.

Saving now fails where it would have to save another value:

- A value that has no JSON form in its schema, such as `Infinity` under `Schema.Unknown`.
- A value that would be read as another one, such as `3n` under `Schema.Union([Schema.BigInt, Schema.String])`. In JSON it looks like the text `"3"`.
