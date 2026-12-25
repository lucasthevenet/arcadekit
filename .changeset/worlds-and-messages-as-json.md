---
"arcadekit": patch
---

The components and resources of an ECS world, and the messages of the authority, reach a checkpoint, a client and a replay with the values they had.

- A `bigint` in a world could not be saved, and a `bigint` in a `Message.authority` stopped the host. Both work now.
- `Infinity` and `NaN` in a world were saved as `null`, so the checkpoint was refused or resumed with another value.
- A client and a replay ignored a `Message.authority` with a field that its schema writes in another form, such as `Schema.NumberFromString`. The host had heard it, so the two went on with different games. `Infinity`, `NaN` and a required `undefined` had the same effect.

`Policy.submit` encodes the message, and the host now reads it from that JSON as every client does. A message with no JSON form in its schema throws in `Policy.submit` and in `session.submit`. `Policy.Submission` has the JSON as `body`.

The checkpoint, replay and wire formats keep their numbers. What JSON could already hold is written and read as before.
