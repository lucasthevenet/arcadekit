---
"arcadekit": minor
---

`Plugin.define(name, { plugins })` defines a plugin by its contract, its name and the plugins it depends on, before it is made. The plugin's pieces are written against the definition, each in its own file if need be, and its `make` finishes the plugin:

```ts
export const Fireworks = Plugin.define("fireworks/Fireworks", {
  plugins: [Timer.plugin],
});
export const Spark = Fireworks.component("fireworks/Spark", { x: Field.f32 });
export const Burst = Fireworks.tick("fireworks/Burst", function* () {
  (yield* Commands.spawns(Spark, Timer.Lifetime)).spawn(
    Spark.of({ x: 0 }),
    Timer.lifetime(0.5)
  );
});
export const FireworksLive = Fireworks.make({ systems: [Burst] });
```

- `component` defines a component that only the plugin acts on. A game that spawns or adds a spark and leaves `FireworksLive` out doesn't compile, with no `Plugin.KeptBy` annotation and no second binding that names the plugin again.
- `tick` is `System.tick` and `handler` is `Action.handler`, checked against the definition. A system or a handler made from it, and the `setup` that `make` is given, may spawn and add what the plugin keeps and what the plugins in `plugins` keep, at any depth. One that spawns or adds a component that another plugin keeps doesn't compile: the error is at its body, and names the plugin to list, `"arcadekit/Timer"`.
- `make` takes the systems, the handlers, the layer and the setup, and no `plugins`: `Plugin.define(name, { plugins }).make(rest)` is `Plugin.make(name, { plugins, ...rest })`. A system made with `System.tick` and listed there isn't checked.
- A name typed `string` doesn't compile.

`Plugin.KeptBy` still marks a tag, a relation, or a component defined elsewhere. `Plugin.DefineOptions` and `Plugin.MakeOptions` name what `Plugin.define` and a definition's `make` take, `Plugin.Options` what `Plugin.make` takes, and `Plugin.Made` the plugin it makes. `Action.HandlerBody` names the body that `Action.handler` takes.

Nothing breaks: `Plugin.make`, `Plugin.KeptBy` and `Action.handler` are as they were.
