---
"arcadekit": minor
---

`Session.make` takes `alike`, a string the game computes for its data: a hash of its content, or the id of its build. A session's first message says it, as `Message.Made`'s `alike`, and peers given another `alike` stop with `Drift.Unlike` before either runs a tick it is sure of, with `"alike"` in `differ`. Data the world doesn't hold, such as a `Resource` or a level loaded from a file, was never compared, so peers on two builds of the game's data played on and drifted apart. Peers that give no `alike` are alike in it.

**Breaking**

- A message's bytes change with its layout: a peer and a relay of an earlier arcadekit refuse a message of this one with `Message.Invalid`, `"not a message"`, and this one refuses theirs.
