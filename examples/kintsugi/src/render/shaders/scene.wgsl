// Everything the CPU sends for one frame. `scene-buffer.ts` writes the same layout.
// vgpu reflects this struct, and it needs the array lengths written out as numbers.
const CORDS = 192u;

struct Camera {
  eye: vec4f,     // xyz, tan(fov / 2)
  right: vec4f,   // xyz, aspect
  up: vec4f,      // xyz, jitter x in pixels
  forward: vec4f, // xyz, jitter y in pixels
}

// A box around several parts, so most rays skip a whole fighter with one test.
struct Group {
  lo: vec4f, // xyz, first part
  hi: vec4f, // xyz, part count
}

// A rigid piece of sculpture. The rows of `inv` take a world point into the piece, where its brick was baked.
// A fighter who turns around is mirrored, so these matrices may contain a reflection. Distances survive that.
struct Part {
  inv0: vec4f,
  inv1: vec4f,
  inv2: vec4f,
  was0: vec4f, // Rows from the piece to where it stood on the last frame, for motion vectors.
  was1: vec4f,
  was2: vec4f,
  size: vec4f, // half extents, brick slot
  look: vec4f, // centre of the brick in the piece, look (0 Sagi, 1 Tetsu, 2 and up are props)
  state: vec4f, // heat, kind of piece, first wound, wound count
}

// A crack in the glaze. It opens dark, burns with the strike, and turns to gold once mended.
struct Wound {
  at: vec4f,   // in the piece, radius
  look: vec4f, // gold 0..1, heat 0..1, seed, hole 0..1
}

struct Light {
  at: vec4f,    // xyz, radius
  color: vec4f, // rgb, reserved
}

struct Cord {
  a: vec4f,    // xyz, radius
  b: vec4f,    // xyz, radius
  drift: vec4f, // displacement since the last frame, material
}

struct Scene {
  camera: Camera,
  before: Camera,
  size: vec4f,     // render width, height, then one over each
  clock: vec4f,    // seconds, step, frame, quality
  sun: vec4f,      // direction towards the light, softness
  sunColor: vec4f, // rgb, disc radius in radians
  ambient: vec4f,  // rgb multiplier for the sky, exposure
  fog: vec4f,      // rgb, density
  weather: vec4f,  // rain, wind, lightning, mist
  stage: vec4f,    // stage index, number of the bolt, arena half width, water level
  counts: vec4f,   // groups, lights, cords of each fighter
  cordBox: array<vec4f, 2>,
  groups: array<Group, 6>,
  parts: array<Part, 64>,
  lights: array<Light, 12>,
  cords: array<Cord, 192>,
  wounds: array<Wound, 48>,
}
