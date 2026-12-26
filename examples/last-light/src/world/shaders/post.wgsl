// What every pass over the finished picture shares. Follows common.wgsl and sun.wgsl.
const FAR = 6e4; // the sky, and the largest number that the picture of a pass can hold
fn far_at(uv: vec2f) -> f32 { return min(view.away(uv), FAR); }

// Between the first pass and the last, colours are kept in a range where one bright pixel cannot outweigh its neighbours.
fn squash(c: vec3f) -> vec3f { return c / (1. + luma(c) * .5); }
fn unsquash(c: vec3f) -> vec3f { return c / max(1. - luma(c) * .5, 1e-3); }

fn uv_at(at: vec2i) -> vec2f { return (clamp(vec2f(at), vec2f(0.), view.size - 1.) + .5) / view.size; }
fn within(at: vec2i) -> vec2u { return vec2u(clamp(at, vec2i(0), vec2i(view.size) - 1)); }
// Where the sun stands on the picture. z is above 0 when it stands before the lens.
fn sun_at() -> vec3f {
  let q = view.project(frame.eye + frame.sun * 1e4);
  return vec3f(q.xy, dot(view.point(vec2f(.5)) - frame.eye, frame.sun));
}

// How much of a thing's own motion the shutter may blur. Near the rider the picture stays readable, further out it
// streaks as on film. He himself stays sharp.
fn blur_of(uv: vec2f, whose: u32) -> f32 {
  switch whose {
    case PLAYER: { return 0.; }
    case RIVAL: { return frame.rival_way.w; }
    case THING: { return 1.; }
    default: { return mix(.3, 1., ramp(1.2, 7., distance(view.point(uv), frame.player.xyz))); }
  }
}

// A tile is about 24 pixels wide, or whatever makes them fill the picture.
fn side_of_tile() -> vec2f { return view.size / max(round(view.size / 24.), vec2f(1.)); }
