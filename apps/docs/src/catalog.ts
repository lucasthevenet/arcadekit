// Sidebar groups in reading order. Guide filenames supply the URL slugs.
export const sections = {
  "Game loop": [
    "scene", "actions", "input", "game", "composition", "time", "commands"
  ],
  "Simulation": [
    "ecs", "math", "physics2d", "physics3d", "constraints", "navigation", "ai", "level"
  ],
  "Rendering and sound": [
    "renderers", "assets", "sprites", "animation", "timeline", "camera", "lighting", "particles", "audio", "ui", "accessibility", "quality"
  ],
  "Gameplay": [
    "inventory", "abilities", "dialogue", "progression", "turns"
  ],
  "Runtime and storage": [
    "save", "replay", "worker", "plugins", "outbox"
  ],
  "Multiplayer": [
    "multiplayer", "server", "rooms", "replication"
  ],
  "Testing and debugging": [
    "testing", "advanced", "inspector", "profiling", "validation", "tests"
  ]
} as const

export const guides = Object.values(sections).flat()
export const repository = "https://github.com/lucasthevenet/arcadekit"
export const sourceRoot = repository + "/blob/" + (process.env.GITHUB_SHA || "remake/effect-core")
