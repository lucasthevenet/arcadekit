---
"arcadekit": minor
---

A message names the hash checks it carries `hashChecks`, as `Action.HashCheck` does, where it named them `checkpoints`. Its bytes change with the name: a peer and a relay refuse a message in the earlier layout with `Message.Invalid`, `"not a message"`.

**Breaking**

- `checkpoints` of a `Message.Message` is `hashChecks`.
