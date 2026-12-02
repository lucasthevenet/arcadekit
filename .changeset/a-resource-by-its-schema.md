---
"arcadekit": minor
---

A resource is declared by its key and the schema of its value, as a setting and an event are. `Resource.withDefault` gives it a value to fall back on, and a resource without one is a resource a layer must give: a system, a handler or a setup that reads it requires it, and so does `App.make`, so an app that no layer gives it doesn't compile, where a stand-in default used to die at run time.

```ts
const Gravity = Resource.make("game/Gravity", Schema.Number).pipe(
  Resource.withDefault(-9.81)
);

const Content = Resource.make("game/Content", GameContent);
const app = App.make(Game).pipe(
  Effect.provide(Resource.decode(Content, JSON.parse(text)))
);
```

Each key is a literal the compiler reads, so two resources with no default are two requirements: giving one leaves the other to give. `Resource.layer(resource, value)` gives either kind its value, typed by the schema and decoded never. `Resource.decode(resource, input)` gives one the value its schema decodes from untyped input, such as the JSON a game loaded, and fails the layer with `Schema.SchemaError` when the schema rejects it. A resource's value is frozen and read-only all the way down, as before, and no save, hash or rewind holds it.

**Breaking**: `Resource.make(key, value)` is `Resource.make(key, schema)` and the default moves to `Resource.withDefault`:

```ts sketch
// before
const Gravity = Resource.make("game/Gravity", -9.81);
// now
const Gravity = Resource.make("game/Gravity", Schema.Number).pipe(
  Resource.withDefault(-9.81)
);
```

`Resource.withDefault(Gravity, -9.81)`, the same combinator's other form, types the default from the schema, which a default with a function in it needs. `Resource.make` no longer takes the type of its value as a type argument: the schema gives it.
