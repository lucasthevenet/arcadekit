import core from "../../../packages/arcadekit/package.json" with { type: "json" }
import devtools from "../../../packages/devtools/package.json" with { type: "json" }
import gpu from "../../../packages/gpu/package.json" with { type: "json" }
import jolt from "../../../packages/jolt/package.json" with { type: "json" }
import pixi from "../../../packages/pixi/package.json" with { type: "json" }
import rapier from "../../../packages/rapier/package.json" with { type: "json" }
import three from "../../../packages/three/package.json" with { type: "json" }
import vgpu from "../../../packages/vgpu/package.json" with { type: "json" }

interface Manifest {
  name: string
  version: string
  description: string
  exports: Record<string, { types: string }>
}

// The reference index and its sidebar use the same package and module ordering.
export const packageGroups: { label: string; packages: Manifest[] }[] = [
  { label: "Core", packages: [core] },
  { label: "Renderers", packages: [pixi, three, gpu, vgpu] },
  { label: "Physics", packages: [rapier, jolt] },
  { label: "Tools", packages: [devtools] }
]

export const packages = packageGroups.flatMap(group => group.packages)

export function packageSlug(name: string) {
  return "api/" + name.split("/").at(-1)
}

export function packageModules<T extends { specifier: string }>(name: string, modules: T[]) {
  return modules.filter(m => m.specifier === name || m.specifier.startsWith(name + "/"))
}

const labels: Record<string, string> = {
  "2d": "2D", "3d": "3D", ai: "AI", ecs: "ECS", ui: "UI",
  "physics/2d": "Physics 2D", "physics/3d": "Physics 3D"
}

function entryLabel(name: string, specifier: string) {
  if (specifier === name) return name === core.name ? "Core" : "Modules"
  const path = specifier.slice(name.length + 1)
  return labels[path] ?? path[0].toUpperCase() + path.slice(1)
}

// One section per public import path, with the root first and modules in name order.
export function moduleGroups<T extends { specifier: string; name: string }>(name: string, modules: T[]) {
  const entries = packageModules(name, modules).sort((a, b) =>
    a.specifier.localeCompare(b.specifier, "en") || a.name.localeCompare(b.name, "en")
  )
  return Array.from(Map.groupBy(entries, m => m.specifier), ([specifier, items]) => ({
    specifier, label: entryLabel(name, specifier), items
  }))
}
