---
"arcadekit": patch
---

A hosted match and a recording keep the props of their scene. Both wrote them as plain JSON, so a value that JSON does not hold as it is broke them:

- A host whose props had a `bigint` could not serve a client, and its recording could not be encoded.
- `Infinity` arrived as `null`. The client refused the match and the replay failed, or, where the schema also takes `null`, they ran with other props than the host.

`SessionHost` now encodes the props with the schema of the scene, and `SessionHost.join` decodes them. `recording.props` is that JSON too, and `Replay.run` decodes it.
