/**
 * The playable examples. An ID names the package in examples/<id>, the page at /play/<id>/
 * and the 1200 by 600 cover in public/covers/<id>.jpg. Each guide is a label and a slug.
 */
export const games = [
  {
    id: "afterglow",
    name: "Afterglow",
    text: "An anti-gravity racer above a sea of clouds, drawn with Three.js. The race is one deterministic simulation with an ECS world, so the same scene flies the demo behind the title, holds still for a pause and goes back in time when you rewind. Its models, shaders and sounds are all made by code.",
    guides: [["Entities and systems", "ecs"], ["Three.js views", "renderers"], ["Compose scenes", "composition"]]
  }
] as const
