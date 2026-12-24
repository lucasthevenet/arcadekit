struct Material {
  albedo: vec3f,
  rough: f32,
  metal: f32,
  coat: f32,   // a clear glaze over everything
  thin: f32,   // light bleeding through, for porcelain and paper
  glow: vec3f,
}
const INERT = Material(vec3f(0.5), 0.6, 0.0, 0.0, 0.0, vec3f(0.0));

/** What a painter gets to decide the material of a point on a piece. */
struct Spot {
  p: vec3f,      // in the piece, in metres, as the sculptor saw it
  kind: u32,     // PELVIS, BELLY and so on
  n: vec3f,      // normal in the piece
  gold: f32,     // 0..1, inside the region the sculptor marked
  accent: f32,
  ink: f32,
  glow: f32,
  inkDistance: f32, // metres to the edge of the painted region, negative inside
}
