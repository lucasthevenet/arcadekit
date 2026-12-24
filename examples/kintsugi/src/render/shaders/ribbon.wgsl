#include "overlay.wgsl"
struct Point {
  at: vec4f,   // xyz, metres from the tail
  look: vec4f, // age in seconds, half the width, ribbon, 1 for gold
  tail: vec4f, // metres of the whole ribbon, seed
}
struct How { view: vec4f } // 1 for the mirror image, 1 for the pass that only adds light
@group(0) @binding(4) var<uniform> how: How;
@group(0) @binding(5) var<storage, read> points: array<Point>;

struct V {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) across: f32,
  @location(2) along: f32,
  @location(3) age: f32,
  @location(4) @interpolate(flat) look: vec4f, // seed, gold, metres of the whole ribbon, half the width
  @location(5) @interpolate(flat) share: f32,
}

fn side(i: u32, eye: vec3f) -> vec3f {
  let n = arrayLength(&points); let own = points[i].look.z;
  var a = i; var b = i;
  if (i > 0u && points[i - 1u].look.z == own) { a = i - 1u; }
  if (i + 1u < n && points[i + 1u].look.z == own) { b = i + 1u; }
  let along = points[b].at.xyz - points[a].at.xyz;
  let wide = cross(along, points[i].at.xyz - eye); let l = length(wide);
  return select(vec3f(0.0, 1.0, 0.0), wide / max(l, 1e-6), l > 1e-6);
}

@vertex
fn vs_main(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> V {
  var o: V; o.clip = NOWHERE;
  let here = points[instance]; let next = points[instance + 1u];
  if (here.look.z != next.look.z || here.look.y <= 0.0) { return o; }
  let c = corner(vertex) * 0.5 + 0.5; let under = how.view.x; let eye = eyeFor(under);
  let i = instance + u32(c.x); let pt = points[i];
  var world = pt.at.xyz + side(i, eye) * pt.look.y * (c.y * 2.0 - 1.0);
  world.y = max(world.y, 0.003);
  if (under > 0.5) { world = reflected(world); }
  o.clip = project(world); o.world = world; o.across = c.y * 2.0 - 1.0; o.along = pt.at.w; o.age = pt.look.x;
  o.look = vec4f(pt.tail.y, pt.look.w, pt.tail.x, pt.look.y);
  o.share = select(1.0, mirrorShare(pt.at.xyz), under > 0.5);
  return o;
}

@fragment
fn fs_main(v: V) -> @location(0) vec4f {
  let open = uncovered(v.world, 0.10, how.view.x);
  if (open <= 0.0) { discard; }
  let seed = v.look.x; let gold = v.look.y; let whole = max(v.look.z, 0.01);
  let run = v.along / whole; // 0 at the tail, 1 at the limb
  // Every hair of the brush runs dry at its own moment. Wet in the middle, split at the edges and at the tail.
  let hair = noise2(vec2f(v.across * 15.0 + seed * 31.0, v.along * 1.3 + seed)) * 0.6 + noise2(vec2f(v.across * 46.0 - seed * 17.0, v.along * 2.6)) * 0.4;
  let paper = noise2(vec2f(v.along * 34.0, v.across * 9.0 + seed * 5.0));
  let edge = abs(v.across + (noise2(vec2f(v.along * 6.0, seed * 7.0)) - 0.5) * 0.35);
  let dry = sat(1.25 - run * 1.25) * 0.75 + smoothstep(0.35, 1.0, edge) * 0.62 + v.age * 4.6 + smoothstep(0.93, 1.0, run) * 0.35;
  let ink = smoothstep(dry - 0.16, dry + 0.10, hair * 0.95 + paper * 0.22 + 0.24) * (1.0 - smoothstep(0.90, 1.0, edge));
  let fade = 1.0 - smoothstep(0.16, 0.34, v.age);
  let fresh = exp(-v.age * 16.0) * smoothstep(0.2, 1.0, run);
  var light = vec3f(0.0); var hide = 0.0;
  if (gold > 0.5) {
    // Gold leaf: a deep body, a hot tip, and flecks that catch the light.
    let fleck = smoothstep(0.80, 0.92, noise2(vec2f(v.along * 60.0, v.across * 14.0 + seed * 11.0)));
    light = (mix(vec3f(1.7, 0.55, 0.055), vec3f(9.5, 4.1, 0.75), fresh * fresh) * (0.25 + 1.1 * hair * hair) + vec3f(8.0, 4.4, 1.3) * fleck * hair) * ink * fade;
    hide = 0.6 * ink * fade;
  } else {
    // Sumi is never quite black: it is thin at the rim, where the sky shows through it.
    hide = ink * fade * mix(0.95, 0.72, edge);
    let sheen = skySeen(vec3f(0.0, 0.35, -0.94)) * 0.05 + scene.sunColor.rgb * 0.035;
    light = (vec3f(0.008, 0.008, 0.011) + sheen * smoothstep(0.55, 0.8, hair) + sheen * 5.0 * smoothstep(0.62, 0.9, edge)) * hide;
    light += (vec3f(0.6, 0.75, 1.0) * 1.6 + scene.sunColor.rgb * 0.25) * fresh * ink * smoothstep(0.55, 0.95, edge) * fade;
  }
  var c = vec4f(light, hide) * v.share;
  if (how.view.x > 0.5) { c *= smoothstep(0.2, 0.6, noise2(vec2f(v.world.x * 5.0, v.world.y * 30.0 + scene.clock.x * 2.4))); }
  return c * open;
}
