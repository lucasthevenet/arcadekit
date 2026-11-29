---
"arcadekit": minor
---

`Input.settingsOf(app, Controls).rebind` between ticks has the app read the devices first, as its input stage does, and only then changes the bindings. What the player did until then counts with the bindings it was done under. A settings menu in the page that binds K on its keydown no longer jumps when the player lets go of K before the next sample, and a tap of Space just before the menu binds K is a jump, where it was lost. A reset to `Jump.bindings` and the keys a setting kept, given back with `rebind`, are read the same way. In a stage or a tick, `rebind` changes the bindings as `Input.rebind` does there.

**Breaking**

- `rebind` runs the app's input stage: the game's input systems run, and what they and `Input.plugin` issue is logged and applied at the next tick, as from the input stage before that tick. A replay plays the same, and a session sends it with its next message.
- `rebind` fails with what the app's input stage fails with: `Input.Settings` takes it as a second type parameter, and `Input.settingsOf` gives it from the app. For an app whose systems can't fail, it is `never`, as before.
