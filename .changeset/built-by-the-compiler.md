---
"arcadekit": minor
"@arcadekit/three": minor
---

The packages are built by the TypeScript compiler, one file of `dist/` for each source file, and nothing is bundled. A module that an entry gathers is that module. `import { Transform3d } from "arcadekit"` is the module `arcadekit/Transform3d`, at run time and in its type, so it can be passed as `transform` to `Three.instances` and `Three.objects`. The same holds for each module of `arcadekit`, `arcadekit/Net`, `arcadekit/Browser` and `@arcadekit/three`.

What breaks:

- Each module no longer exports a copy of its own namespace, such as `Transform3d_exports` in JavaScript and `Transform3d_d_exports` in its declarations. A game that named one names the module instead.
- The built files of `arcadekit/ecs`, `arcadekit/Net` and `arcadekit/Browser` are `dist/ecs/index.js`, `dist/Net/index.js` and `dist/Browser/index.js`. A game that imports the entries by name is not affected.
