// Each guide is an existing, versioned README section. A topic can link to more than one entry point.
export const sections = {
  "Game loop": [
    ["scene", "A first scene", "core browser"],
    ["actions", "Decisions and facts", "core"],
    ["input", "Input and local multiplayer", "core browser"],
    ["game", "Run a match", "core"],
    ["composition", "Compose scenes", "core browser"],
    ["time", "Schedule actions and split random streams", "core"],
    ["commands", "Commands and subscriptions", "commands"]
  ],
  "Simulation": [
    ["ecs", "Add an entity component system", "ecs"],
    ["math", "Math and spatial queries", "math spatial"],
    ["physics2d", "2D physics and collisions", "physics2d"],
    ["physics3d", "3D physics and collisions", "physics3d"],
    ["constraints", "Joints and character movement", "physics2d physics3d"],
    ["navigation", "Navigation and steering", "navigation"],
    ["ai", "Statecharts and behavior trees", "ai"],
    ["level", "Authored worlds and region streaming", "level"]
  ],
  "Rendering and sound": [
    ["renderers", "Draw with PixiJS, Three.js or vgpu", "pixi three vgpu browser"],
    ["assets", "Load assets", "assets"],
    ["sprites", "Sprites and tilemaps", "browser animation"],
    ["animation", "Clips and animation state", "animation"],
    ["timeline", "Tweens and cutscene timelines", "timeline"],
    ["camera", "Cameras and viewports", "camera"],
    ["lighting", "Three.js lighting and render passes", "three"],
    ["particles", "Particle emitters and trails", "particles"],
    ["audio", "Play sounds", "audio"],
    ["ui", "Add a HUD", "ui"],
    ["accessibility", "Accessibility and localization", "accessibility"],
    ["quality", "Quality and visibility", "quality"]
  ],
  "Gameplay": [
    ["inventory", "Inventory and crafting", "inventory"],
    ["abilities", "Abilities", "abilities"],
    ["dialogue", "Dialogue and quests", "dialogue quests"],
    ["progression", "Progression and leveling", "progression"],
    ["turns", "Turn order and simultaneous decisions", "turns"]
  ],
  "Runtime and storage": [
    ["save", "Save and resume a match", "save"],
    ["replay", "Replay and debug a run", "replay"],
    ["worker", "Worker simulation", "worker"],
    ["plugins", "Plugins and compatibility", "plugins"],
    ["outbox", "Durable results and delivery", "outbox"]
  ],
  "Multiplayer": [
    ["multiplayer", "Multiplayer prediction and rollback", "multiplayer"],
    ["server", "Dedicated servers and transport", "server transport"],
    ["rooms", "Rooms and matchmaking", "rooms"],
    ["replication", "State replication", "replication"]
  ],
  "Testing and debugging": [
    ["testing", "Test a scene", "testing"],
    ["advanced", "Advanced testing", "testing"],
    ["inspector", "Inspect a running game", "inspector"],
    ["profiling", "Inspector and profiling", "inspector"],
    ["validation", "Production validation", ""],
    ["tests", "Run the tests", ""]
  ]
} as const

export const guides = Object.values(sections).flat()
export const repository = "https://github.com/lucasthevenet/arcadekit"
