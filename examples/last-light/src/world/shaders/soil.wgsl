// What the land is made of. The road reads it for its broken edge, so that no seam shows where the two meet.
const STREAKS = 9; const MARKS = 10;

struct Point {
  @builtin(position) at: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) road: vec2f,   // metres along the road and to the right of it
  @location(3) traits: vec4f, // openness, dampness, bare rock, and the sun that far hills leave
  @location(4) now: vec4f,
  @location(5) was: vec4f
}
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) road: vec2f,
  @location(3) traits: vec4f) -> Point {
  let w = vec4f(p, 1.);
  return Point(frame.clip * w, p, n.xyz, road, vec4f(traits.xyz, n.w), frame.steady * w, frame.before * w);
}
@vertex fn shade(@location(0) p: vec3f) -> @builtin(position) vec4f { return frame.clip * vec4f(p, 1.); }

// A place on the ground. px and py are the metres to the next pixel.
struct Spot { p: vec3f, n: vec3f, px: vec3f, py: vec3f, u: f32, damp: f32, bare: f32 }
struct Soil { albedo: vec3f, normal: vec3f, rough: f32, open: f32, grass: f32 }
struct Look { color: vec4f, relief: vec4f }

fn look(layer: i32, uv: vec2f, dx: vec2f, dy: vec2f) -> Look {
  let c = textureSampleGrad(materials, tiled, uv, layer, dx, dy);
  return Look(vec4f(c.rgb * c.rgb, c.a), textureSampleGrad(reliefs, tiled, uv, layer, dx, dy));
}
// Clouds of numbers need no fine filter along the slope, so one level of the picture is enough.
fn level(dx: vec2f, dy: vec2f) -> f32 { return max(0., 10. + .25 * log2(max(dot(dx, dx) * dot(dy, dy), 1e-24))); }
fn marks(uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  return textureSampleLevel(materials, tiled, uv, MARKS, level(dx, dy));
}

// Rock is read on the planes it faces. `lift` collects the slopes as a direction in the world.
struct Face { color: vec4f, lift: vec3f, open: f32 }
fn face(q: Spot, size: f32) -> Face {
  var w = pow(abs(q.n), vec3f(5.)); w = max(w / (w.x + w.y + w.z) - .06, vec3f(0.)); w /= w.x + w.y + w.z;
  let at = q.p / size; let dx = q.px / size; let dy = q.py / size;
  var out = Face(vec4f(0.), vec3f(0.), 0.);
  if (w.x > 0.) {
    let l = look(ROCK, at.zy, dx.zy, dy.zy); let s = l.relief.rg * 2. - 1.; out.color += l.color * w.x;
    out.lift += vec3f(0., s.y, s.x) * w.x; out.open += l.relief.a * w.x;
  }
  if (w.y > 0.) {
    let l = look(ROCK, at.xz, dx.xz, dy.xz); let s = l.relief.rg * 2. - 1.; out.color += l.color * w.y;
    out.lift += vec3f(s.x, 0., s.y) * w.y; out.open += l.relief.a * w.y;
  }
  if (w.z > 0.) {
    let l = look(ROCK, at.xy, dx.xy, dy.xy); let s = l.relief.rg * 2. - 1.; out.color += l.color * w.z;
    out.lift += vec3f(s.x, s.y, 0.) * w.z; out.open += l.relief.a * w.z;
  }
  return out;
}
fn cliffs(q: Spot, cloud: vec4f) -> Soil {
  let near = face(q, 5.3); let wide = face(q, 29.);
  // Beds of harder and softer stone, a little tilted, and dust wherever a ledge can hold it.
  let bed = q.p.y + dot(q.p.xz, vec2f(.13, -.09)) + (cloud.b - .5) * 7.;
  let band = noise2(vec2f(bed * .34, 3.)) * .6 + noise2(vec2f(bed * 1.3, 9.)) * .4;
  let normal = normalize(q.n - near.lift * .75 - wide.lift * .9);
  var albedo = near.color.rgb * (.45 + 1.1 * wide.color.a) * mix(vec3f(.72, .70, .70), vec3f(1.14, 1.05, .93), band);
  let ledge = ramp(.62, .85, normal.y + (near.color.a - .5) * .3);
  albedo = mix(albedo, vec3f(.36, .27, .165), ledge * .75);
  let wet = 1. - ramp(1., 4.5, q.p.y + (cloud.a - .5) * 3.);
  return Soil(albedo * mix(1., .34, wet), normal, mix(.86, .4, wet), near.open * mix(.6, 1., wide.open), 0.);
}

fn soil(q: Spot) -> Soil {
  let m = q.p.xz; let steep = 1. - q.n.y;
  let cloud = marks(m / 61., q.px.xz / 61., q.py.xz / 61.);
  let spots = marks(m.yx / 11.3, q.px.zx / 11.3, q.py.zx / 11.3);
  let out = abs(q.u) - 3.7;
  let rock = ramp(.30, .44, steep + (spots.b - .5) * .2 + (cloud.a - .5) * .2 + q.bare);
  if (rock > .98) { return cliffs(q, cloud); }
  let shoulder = 1. - ramp(.5, 2.1, out + (spots.g - .5) * 1.9);
  let worn = max(ramp(.58, .78, cloud.b * .55 + spots.a * .45), ramp(.13, .29, steep + (spots.a - .5) * .26));
  // Whatever stands higher shows where two of them mix, as stones do that stick out of the dust.
  var total = 0.; var made = Soil(vec3f(0.), vec3f(0.), 0., 0., 0.); var lift = vec3f(0.);
  let share = array<f32, 3>((1. - shoulder) * (1. - worn), (1. - shoulder) * worn, shoulder);
  let kind = array<i32, 3>(THATCH, EARTH, GRAVEL); let size = array<f32, 3>(2.4, 3.1, 1.6);
  for (var i = 0; i < 3; i++) {
    if (share[i] < .03) { continue; }
    let l = look(kind[i], m / size[i], q.px.xz / size[i], q.py.xz / size[i]);
    let w = pow(share[i], 1.6) * (.12 + l.color.a * l.color.a * 1.6); let s = l.relief.rg * 2. - 1.;
    total += w; made.albedo += l.color.rgb * w; lift += vec3f(s.x, 0., s.y) * w; made.rough += l.relief.b * w;
    made.open += l.relief.a * w;
    if (i == 0) { made.grass = w; }
  }
  made.albedo /= total; made.rough /= total; made.open /= total; made.grass /= total; lift /= total;
  // Broad changes of colour hide that the pictures repeat.
  let straw = mix(vec3f(.48, .44, .39), vec3f(.94, .80, .63), clamp(cloud.b * .7 + spots.b * .5 - .1, 0., 1.))
    * (.66 + .68 * spots.g);
  made.albedo *= mix(vec3f(.64, .60, .57) * (.62 + .76 * spots.b), straw, made.grass);
  made.albedo = mix(made.albedo, made.albedo * vec3f(.55, .68, .46), ramp(.4, .85, q.damp + (cloud.a - .5) * .6) * .85);
  // Lumps as large as a tussock, and stones that rain has washed out of the slope.
  let dot_size = length(q.px) + length(q.py);
  if (out > 1. && dot_size < 1.6) {
    let turned = vec2f(m.x * .8 - m.y * .6, m.x * .6 + m.y * .8);
    let tx = vec2f(q.px.x * .8 - q.px.z * .6, q.px.x * .6 + q.px.z * .8);
    let ty = vec2f(q.py.x * .8 - q.py.z * .6, q.py.x * .6 + q.py.z * .8);
    let lump = look(EARTH, turned / 17., tx / 17., ty / 17.); let slope = lump.relief.rg * 2. - 1.;
    lift += vec3f(slope.x * .8 + slope.y * .6, 0., slope.y * .8 - slope.x * .6) * .9;
    made.albedo *= .5 + .85 * lump.color.a; made.open *= .45 + .55 * lump.relief.a;
    let strewn = ramp(.40, .72, steep * 1.2 + cloud.a * .5 + (spots.b - .5) * .7) * ramp(1.5, 4., out);
    if (strewn > 0.) {
      let l = look(GRAVEL, turned / 3.7, tx / 3.7, ty / 3.7); let k = ramp(.36, .5, l.color.a) * strewn;
      let s = l.relief.rg * 2. - 1.;
      made.albedo = mix(made.albedo, l.color.rgb * vec3f(.72, .66, .58), k); made.rough = mix(made.rough, .85, k);
      made.grass *= 1. - k;
      lift = mix(lift, vec3f(s.x * .8 + s.y * .6, 0., s.y * .8 - s.x * .6) * 1.3, k);
      made.open *= mix(1., l.relief.a, strewn * .7);
    }
  }
  made.normal = normalize(q.n - lift * .8);
  if (rock > .02) {
    let stone = cliffs(q, cloud); let k = ramp(.3, .7, rock + (stone.open - .7) * .5);
    made = Soil(mix(made.albedo, stone.albedo, k), normalize(mix(made.normal, stone.normal, k)),
      mix(made.rough, stone.rough, k), mix(made.open, stone.open, k), made.grass * (1. - k));
  }
  return made;
}
// Stalks stand up and catch the evening light that the ground below them hardly sees.
fn stalks(n: vec3f, grass: f32) -> vec3f { return normalize(n + vec3f(frame.sun.x, .1, frame.sun.z) * grass * .34); }
// Near the rider the picture stays readable, further out it streaks as on film.
fn rushing(p: vec3f) -> f32 { return mix(.3, 1., ramp(1.2, 7., distance(p, frame.player.xyz))); }
