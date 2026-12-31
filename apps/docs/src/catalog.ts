export const areas = {
  onboarding: { label: "Onboarding", href: "/onboarding/", icon: "flag" },
  guides: { label: "Guides", href: "/guides/", icon: "island" },
  reference: { label: "Reference", href: "/api/", icon: "blocks" }
} as const

export function areaFor(path: string) {
  // Keep existing links to the first game working.
  if (path === "/start/") return areas.onboarding
  return Object.values(areas).find(area => path.startsWith(area.href))
}

// Guide groups in reading order. Guide filenames supply the URL slugs.
export const sections = {
  "Game loop": [
    "first-node", "nodes", "messages", "input", "game", "page", "time", "time-scale", "modes"
  ],
  "Simulation": [
    "ecs", "math", "physics2d", "physics3d", "constraints", "navigation", "ai", "level", "land"
  ],
  "Rendering and sound": [
    "renderers", "gpu", "assets", "sprites", "animation", "timeline", "camera", "lighting", "particles", "audio", "controls", "ui", "accessibility", "quality"
  ],
  "Gameplay": [
    "inventory", "abilities", "dialogue", "progression", "turns"
  ],
  "Runtime and storage": [
    "save", "replay", "worker", "outbox"
  ],
  "Multiplayer": [
    "multiplayer", "server", "rooms", "hidden-information"
  ],
  "Testing and debugging": [
    "testing", "advanced", "inspector", "agents", "profiling", "validation", "tests"
  ],
  "Upgrading": [
    "migration"
  ]
} as const

export const guides = Object.values(sections).flat()
export const domain = "arcadekit.dev"
export const repository = "https://github.com/lucasthevenet/arcadekit"
export const sourceRoot = repository + "/blob/" + (process.env.GITHUB_SHA || "main")
