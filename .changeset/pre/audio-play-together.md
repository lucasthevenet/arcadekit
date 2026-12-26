---
"arcadekit": minor
---

`Audio.playTogether` starts several clips on the same sample, such as the layers of adaptive music. It loads and decodes all of them first and yields one voice for each.

All of them start or none does. The call fails with reason `"suspended"` while the device is locked, with the load error when one clip is missing, and with reason `"limit"` when the voice limits have no room for the whole group. It then stops no other voice.

A driver of your own for `Audio.make` now needs `nextStart`, a time on its clock that sounds started right now can still meet. `Channel.start` receives that time as its second argument. In the trace of `Audio.silent`, the `Play` events of a group share the same `at`.
