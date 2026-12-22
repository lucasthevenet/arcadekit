---
"arcadekit": minor
---

Add `Actions`: named actions with their default bindings per seat, the frame they are sampled into, and a sampler that finds press edges as devices report them.

`Actions.actions("sail", { steer: Actions.axis([...]), boost: Actions.button([...]) })` declares a feature's controls next to the feature and gives each one an id such as `sail.boost`, which is the frame, recording and binding key. Sources are `Actions.key`, `Actions.pad`, `Actions.keys`, `Actions.padAxis` and `Actions.pointer`, and `Actions.bind` pairs an action with sources of the matching kind.

`Actions.sampler({ actions, seat, bindings })` is an `Input.Devices` receiver that turns one seat's ordered observations into one raw frame per host tick: a tap shorter than a tick is `{ held: false, pressed: true }`, several taps in one tick are one press, a `repeat` button presses again after 20 ticks and then every 6, axes are quantized to their `steps` and the strongest source wins. On the tick a physical button goes down, the actions it drives form one press group in the frame. `Actions.Frame` is the codec, `Actions.predict` is the frame used for rollback when one has not arrived, and `TestDevices.seats` drives the samplers of one or more seats with virtual hardware.

These names are additive: `Input.layout`, profiles and the multiplayer wire are unchanged, and sessions keep using them. A later release folds `Actions` into `Input`.
