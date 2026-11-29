---
"arcadekit": minor
---

An app with handlers is no longer an `App.App<E>`, whose handlers are none. Through that type, `dispatchByName` said it failed with `Action.Unknown | Action.InvalidPayload` alone, while the game's handlers still refused with their own errors, so a `catchTags` of those two tags compiled and let a refusal through. An `App.App<E, HU>` is an `App.App` of its own handlers and of no others.

**Breaking**

- Code that wrote `App.App` or `App.App<E>` for an app with handlers no longer compiles. Where it dispatches the game's actions, write the app's own type: `Effect.Success<ReturnType<typeof makeGame>>`, or `App.App<E, typeof move | typeof jump>` for an app made with those handlers and plugins that have none. Where it doesn't, write `App.Any<E>`, which every app is.
