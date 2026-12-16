# arcadekit

## 1.0.0-alpha.2

### Patch Changes

- 31fe58b: Ship an Arcadekit skill for coding agents with the core package. Read `node_modules/arcadekit/skills/arcadekit/SKILL.md` for task-specific guides on modeling, testing, rendering and extending a game.
- 293f554: Match the inspector to the documentation with a lavender accent, the Arcadekit pixel logo and bundled fonts that work offline. Choose a screen corner from a 2×2 picker using the mouse, touch or arrow keys.
  
  Fix missed clicks when switching Profile views or toggling collisions while the game is running.

## 1.0.0-alpha.1

### Major Changes

- 54ba905: Rebuild Arcadekit on Effect 4 with typed scenes, deterministic simulation and replay. Canvas ships with `arcadekit`. Install the matching version of `@arcadekit/pixi`, `@arcadekit/three` or `@arcadekit/vgpu` to use another renderer. Games using the 0.7 API need to migrate. Start with the [Gem Run tutorial](https://arcadekit.dev/start/).
- 4401044: Move the Rapier solvers to `@arcadekit/rapier`. Import `Rapier2D` from `@arcadekit/rapier/2d` or `Rapier3D` from `@arcadekit/rapier/3d`. Install the matching `@dimforge/rapier2d-compat@0.21.0` or `@dimforge/rapier3d-compat@0.21.0` peer.
  
  Update body, shape, joint and engine service imports to use `arcadekit/physics/2d` or `arcadekit/physics/3d`.
  
  Import `freeze` from `arcadekit/Utils` to recursively freeze scene data in place.
