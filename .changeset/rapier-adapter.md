---
"arcadekit": major
"@arcadekit/rapier": major
---

Move the Rapier solvers to `@arcadekit/rapier`. Import `Rapier2D` from `@arcadekit/rapier/2d` or `Rapier3D` from `@arcadekit/rapier/3d`. Install the matching `@dimforge/rapier2d-compat@0.21.0` or `@dimforge/rapier3d-compat@0.21.0` peer. Keep body, shape, joint and engine service imports in `arcadekit/physics2d` or `arcadekit/physics3d`.

Import `freeze` from `arcadekit/Utils` to recursively freeze scene data in place.
