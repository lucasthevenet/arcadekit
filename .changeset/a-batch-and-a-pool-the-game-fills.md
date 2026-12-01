---
"@arcadekit/three": minor
---

`Three.batch` and `Three.pool` are handles that the game's own frame systems draw into, for what `Three.instances` and `Three.objects` don't draw: an enemy turned to face the hero, a flash a shader reads, a rig that leans, sparks that are no entities.

- `Three.batch(name, { geometry, material, capacity, color, attributes, prepare })` is one instanced mesh. A frame system yields it, `const out = yield* Enemies`, makes room for a run of rows with `out.add(start, end)`, which returns the offset of row 0, and writes each instance's matrix in `out.matrices`, and its colour in `out.colors` with `color: true`. Several systems can fill one batch. Its first `add` of a frame starts it over, and a batch that nothing adds to in a frame draws nothing.
- `attributes: { flash: 1 }` gives each instance numbers of its own, from 1 to 4 per attribute, in `out.attributes.flash`, which the material's shader reads as an `attribute`. The batch draws with a geometry of its own that holds the look's index and attributes, so they cost nothing more on the GPU. When its room doubles or it is let go, it disposes of that geometry with its own attributes alone.
- `Three.pool(name, { make, free })` keeps one `Object3D` per entity. A frame system yields it, and `pool.claim(start, end, entities)` returns the objects of a run of rows, each made with `make` the first frame it is claimed. `pool.of(entity)` finds an entity's object. An object no system claimed in a frame is removed from the scene and passed to `free`.
- Both take `from` a bundle, with `look` or `make` given its assets, and are then `undefined` to a system while the bundle isn't loaded. Each app has its own mesh and objects. They are the modules `@arcadekit/three/Batch` and `@arcadekit/three/Pool`, and `Three` gives them too, with the types `Batch`, `BundledBatch`, `BatchFrame`, `BatchOptions`, `Attributes`, `Pool`, `BundledPool` and `PoolFrame`.

"Instances and objects" has a section, "Draw what the presets don't", with enemies that face the hero, bob and flash, their elites' crowns in a second batch, sparks kept in a frame system's own arrays, and a rig that leans. The benchmark has two variants more, `batch` and `pool`.

Nothing breaks.
