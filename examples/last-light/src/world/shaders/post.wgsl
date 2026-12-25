// What every pass over the finished picture shares. Follows common.wgsl, sun.wgsl and air.wgsl.
struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn full(@builtin(vertex_index) i: u32) -> Corner {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Corner(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}

// Between the first pass and the last, colours are kept in a range where one bright pixel cannot outweigh its neighbours.
fn squash(c: vec3f) -> vec3f { return c / (1. + luma(c) * .5); }
fn unsquash(c: vec3f) -> vec3f { return c / max(1. - luma(c) * .5, 1e-3); }

// How far this picture was shifted to see between the pixels, in uv. A thing at uv was drawn at uv + wobble().
fn wobble() -> vec2f {
  let c = frame.clip; let s = frame.steady;
  let w = vec3f(c[0].w, c[1].w, c[2].w);
  let x = vec3f(c[0].x - s[0].x, c[1].x - s[1].x, c[2].x - s[2].x);
  let y = vec3f(c[0].y - s[0].y, c[1].y - s[1].y, c[2].y - s[2].y);
  return vec2f(dot(x, w), -dot(y, w)) * .5;
}
fn within(at: vec2i) -> vec2i { return clamp(at, vec2i(0), vec2i(frame.size.xy) - 1); }
fn ray_at(uv: vec2f) -> vec3f {
  return frame.forward.xyz + (uv.x * 2. - 1.) * frame.right.xyz + (1. - uv.y * 2.) * frame.up.xyz;
}
