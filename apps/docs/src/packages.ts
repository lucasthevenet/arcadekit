import core from "../../../packages/arcadekit/package.json" with { type: "json" }
import pixi from "../../../packages/pixi/package.json" with { type: "json" }
import three from "../../../packages/three/package.json" with { type: "json" }
import vgpu from "../../../packages/vgpu/package.json" with { type: "json" }

export interface Manifest {
  name: string
  version: string
  description: string
  exports: Record<string, { types: string }>
}

// The reference index and its sidebar use the same package and module ordering.
export const packageGroups: { label: string; packages: Manifest[] }[] = [
  { label: "Core", packages: [core] },
  { label: "Renderers", packages: [pixi, three, vgpu] }
]

export const packages = packageGroups.flatMap(group => group.packages)

export function packageSlug(name: string) {
  return "api/" + name.split("/").at(-1)
}

const coreTopics = {
  "Game loop": ["core", "commands"],
  "Simulation": ["ecs", "math", "spatial", "ai", "level", "navigation"],
  "Physics": ["physics2d", "physics3d"],
  "Rendering and sound": ["browser", "assets", "animation", "camera", "timeline", "particles", "audio", "ui", "accessibility", "quality"],
  "Gameplay": ["abilities", "dialogue", "inventory", "progression", "quests", "turns"],
  "Runtime and storage": ["plugins", "worker", "outbox", "save", "replay"],
  "Multiplayer": ["multiplayer", "replication", "rooms", "server", "transport"],
  "Testing and debugging": ["inspector", "testing"]
}

export function packageModules<T extends { specifier: string }>(name: string, modules: T[]) {
  return modules.filter(m => m.specifier === name || m.specifier.startsWith(name + "/"))
}

export function moduleGroups<T extends { specifier: string; topic: string }>(name: string, modules: T[]) {
  const entries = packageModules(name, modules)
  if (name !== core.name) return [{ label: "Modules", items: entries }]

  const byTopic = Map.groupBy(entries, m => m.topic)
  const groups = Object.entries(coreTopics).map(([label, topics]) => {
    const items = topics.flatMap(topic => byTopic.get(topic) ?? [])
    for (const topic of topics) byTopic.delete(topic)
    return { label, items }
  }).filter(group => group.items.length)
  if (byTopic.size) groups.push({ label: "Other", items: Array.from(byTopic.values()).flat() })
  return groups
}
