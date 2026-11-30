---
"@arcadekit/three": minor
---

`Three.objects` and `Three.objectsFrom` take an `update`, which is called each frame with every object, its entity, and the entity's components that a new option, `reads`, names: `reads: [Lean], update: (hero, entity, lean) => { hero.rotation.z = lean.angle }`. It is called after the objects are placed, turned and sized, and only for the entities the kind draws that have every component of `reads`. It allocates nothing per entity, and a kind without it costs what it did. Nothing breaks.
