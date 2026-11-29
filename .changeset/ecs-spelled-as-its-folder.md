---
"arcadekit": minor
---

The storage core's entry is spelled `arcadekit/Ecs`, in the case of the package's other modules, as `arcadekit` already spells `EcsWorld`. Its reference page moved with it, to `/reference/arcadekit/Ecs`, and the old address leads nowhere.

**Breaking**

- `arcadekit/ecs` is `arcadekit/Ecs`: `import { World, CommandBuffer } from "arcadekit/Ecs"`.
