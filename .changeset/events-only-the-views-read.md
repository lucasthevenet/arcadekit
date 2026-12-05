---
"arcadekit": minor
---

An event can be defined as one that only code outside the simulation reads: `Event.define("fx/Damaged", schema, { readers: "outside" })`. The frame stage, the input stage, `Sound.on`, a UI's `ui.events` and outside code hear it as they hear any event, and the world never holds it, so a game that emits hundreds a tick for its views pays nothing for them in the world's hash, a save or a captured moment. The code of the tick doesn't read such an event. A read there throws and says where to read it, and the emitter that `Event.Emitter` gives for it has no `read`.

Nothing breaks. `Event.Event<P>` still names any event of payload `P`, and `Event.Event<P, "outside">` names one of these.
