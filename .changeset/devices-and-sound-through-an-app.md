---
"arcadekit": minor
---

A game reads the devices and plays its sound through an app. `Input.listen` and `Sound.open`, which listened to the devices and opened the speaker for a program outside an app, are gone: `App.make` listens to the devices of `Input.Source`, and `Sound.plugin` opens `Sound.Output`, each in the app's own scope. The page's devices read, and its sound played, after they were let go say that the app was closed.

**Breaking**

- `yield* Input.listen` and `yield* Sound.open` no longer compile. Make an app with `Input.plugin` and read the devices in its systems, or with `Sound.plugin` and play from its systems.
