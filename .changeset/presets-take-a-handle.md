---
"@arcadekit/three": minor
---

`Three.instances` and `Three.objects` are presets that take a handle: a batch or a pool, which holds what a kind is drawn with, and the options of who is drawn and where. A game's own frame systems fill the same handles, as "Instances and objects" shows.

```ts
const Rocks = Three.batch("game/Rocks", { geometry, material });
const DrawRocks = Three.instances(Rocks, {
  of: Rock,
  transform: Transform3d,
  smooth: true,
});
```

- `Three.instances(batch, { of, without, transform, smooth, snap, color, name })` fills a batch from each entity's transform, and its colour with `color: Color.Rgb`, whose batch is made with `color: true`. `Three.objects(pool, { of, without, transform, smooth, snap, name })` claims a pool's objects and places each at its entity's transform.
- A preset's system is named after its handle, unless `name` gives another: give one when two presets fill one handle. `Three.KindOptions` has `name`.
- A preset of a handle built `from` a bundle draws while the bundle is loaded, and its system requires `Assets.Store`, as `Three.instancesFrom`'s and `Three.objectsFrom`'s did. `Three.HandleNeeds<H>` is what a handle requires, which a preset's system requires beside `Three.Needs`.
- `Three.Look` is `@arcadekit/three/Batch`'s, and `Three` gives it as before.

## Breaking

`Three.instancesFrom` and `Three.objectsFrom` are gone, and the four kinds are written so:

```ts
// Before
const Rocks = Three.instances("game/Rocks", {
  of: Rock,
  transform: Transform3d,
  geometry,
  material,
  capacity: 4096,
  smooth: true,
});
const Painted = Three.instances("game/Painted", {
  of: Rock,
  transform: Transform3d,
  geometry,
  material,
  color: Color.Rgb,
});
const Trees = Three.instancesFrom("game/Trees", {
  of: Tree,
  transform: Transform3d,
  from: Forest,
  look: ({ bark }) => trunk(bark),
});
const Ships = Three.objects("game/Ships", {
  of: Ship,
  transform: Transform3d,
  make: () => new Mesh(hull, paint),
  free,
});
const Oaks = Three.objectsFrom("game/Oaks", {
  of: Oak,
  transform: Transform3d,
  from: Forest,
  make: (_, { oak }) => oak.scene.clone(),
});

// After
const Rocks = Three.instances(
  Three.batch("game/Rocks", { geometry, material, capacity: 4096 }),
  { of: Rock, transform: Transform3d, smooth: true }
);
const Painted = Three.instances(
  Three.batch("game/Painted", { geometry, material, color: true }),
  { of: Rock, transform: Transform3d, color: Color.Rgb }
);
const Trees = Three.instances(
  Three.batch("game/Trees", { from: Forest, look: ({ bark }) => trunk(bark) }),
  { of: Tree, transform: Transform3d }
);
const Ships = Three.objects(
  Three.pool("game/Ships", { make: () => new Mesh(hull, paint), free }),
  { of: Ship, transform: Transform3d }
);
const Oaks = Three.objects(
  Three.pool("game/Oaks", {
    from: Forest,
    make: (_, { oak }) => oak.scene.clone(),
  }),
  { of: Oak, transform: Transform3d }
);
```

- `geometry`, `material`, `look`, `capacity`, `prepare` and `free` of a look are options of `Three.batch`. `make` and `free` of an object are options of `Three.pool`. `from` goes with them. `of`, `without`, `transform`, `smooth`, `snap` and `color` stay with the preset.
- `Three.InstancesShared`, `InstancesOptions`, `InstancesFromOptions`, `ObjectsShared`, `ObjectsOptions` and `ObjectsFromOptions` are gone. A helper that made kinds types its options with `Three.KindOptions`, `Three.TransformOf` and `Three.BatchOptions`.
- A preset with `color: Color.Rgb` fails its first frame with an error that says so when its batch has no `color: true`.
- `node tooling/codemod/three-handles.ts <file>...` rewrites the four calls of a game's files into these shapes, .ts files, markdown's ts blocks and doc comments' examples, and lists what it leaves for a hand.
