// What a sculptor returns for a point in a piece. Every field is a signed distance in metres, negative inside.
struct Sculpt {
  d: f32,      // the surface
  gold: f32,   // where the surface is gold leaf
  accent: f32, // where it is the fighter's second material
  ink: f32,    // where the brush pattern is painted
  glow: f32,   // where it shines, such as the eyes
}
fn clay(d: f32) -> Sculpt { return Sculpt(d, 1.0, 1.0, 1.0, 1.0); }

// The pieces of a fighter. `rig/parts.ts` has the same order. Right-side pieces are mirror images, so sculpt the left
// side, where +x points away from the body. Limbs hang from their joint at the origin towards -y. +z is forward.
const PELVIS = 0u;
const BELLY = 1u;
const CHEST = 2u;
const NECK = 3u;
const HEAD = 4u;
const CREST = 5u;
const SHOULDER = 6u;
const UPPER_ARM = 7u;
const FOREARM = 8u;
const FIST = 9u;
const PALM = 10u;
const THIGH = 11u;
const SHIN = 12u;
const FOOT = 13u;
const SKIRT_FRONT = 14u;
const SKIRT_SIDE = 15u;
