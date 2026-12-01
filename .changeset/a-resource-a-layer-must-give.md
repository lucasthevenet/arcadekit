---
"arcadekit": minor
---

`Resource.required<A>()(key)` makes a resource with no default, such as content loaded before the app starts. A system, a handler or a setup that reads it requires it, and so does `App.make`, so an app that no `Resource.layer` gives it doesn't compile, where a stand-in default used to die at run time:

```ts
const Content = Resource.required<GameContent>()("game/Content");
const app = App.make(Game).pipe(
  Effect.provide(Resource.layer(Content, loaded))
);
```

`Resource.layer` takes either kind, and its layer provides what the resource requires. Nothing breaks.
