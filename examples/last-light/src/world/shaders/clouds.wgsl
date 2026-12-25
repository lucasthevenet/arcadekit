// The clouds of one evening, painted once at load and seen from the road: a ray through a layer of vapour for every
// point of a map of the sky, and from every step of it a look towards the sun. Follows common.wgsl and the numbers of
// the evening.
@group(1) @binding(0) var grains: texture_3d<f32>; // r: billows, g: crumbs that eat at their edges
@group(1) @binding(1) var endless: sampler;

struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Corner {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Corner(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}

// The ground falls away under a far cloud, so that rows of them sink towards the horizon.
const ROUND = 2.4e6;
fn altitude(p: vec3f) -> f32 { return p.y + dot(p.xz, p.xz) / (2. * ROUND); }
fn reach_of(height: f32, climb: f32) -> f32 {
  let b = climb * ROUND; let c = height * ROUND * 2.;
  return c / (b + sqrt(b * b + c));
}
fn grain(p: vec3f) -> vec2f { return textureSampleLevel(grains, endless, p, 0.).rg; }

const SMOKE = .016; // extinction of thick cloud per metre
// `far` is how far away the eye stands: what is finer than the map can hold stays out of it.
fn vapour(p: vec3f, way: vec3f, far: f32, fine: bool) -> f32 {
  let high = (altitude(p) - BASE) / DEPTH;
  if (high <= 0. || high >= 1.) { return 0.; }
  let sun = normalize(frame.sun.xz);
  // The wind leans on the tops.
  let q = p.xz + sun.yx * vec2f(1., -1.) * high * DEPTH * .35;
  let weather = grain(vec3f(q / (SIZE * 7.), SEED)); let vigour = grain(vec3f(q / (SIZE * 3.1), SEED + .37)).r;
  var cover = mix(AWAY, TOWARD, ramp(-1.2, 1.2, dot(p.xz, sun) / (SIZE * 5.))) + (weather.r - .5) * 1.1;
  // The sun has burnt a hole where it stands.
  cover -= .55 * exp(-dot(way - frame.sun.xyz, way - frame.sun.xyz) * 90.);
  if (cover <= 0.) { return 0.; }
  let top = mix(.25, 1., ramp(.3, .75, vigour + (cover - .5) * .4));
  let body = cover * ramp(0., .12, high) * ramp(top, top * .35, high);
  let billow = mix(grain(p / (SIZE * 1.6) + SEED).r, grain(p * 2.3 / SIZE + SEED).r, .34);
  var thick = billow - 1. + body;
  if (thick <= 0.) { return 0.; }
  if (fine) {
    let crumb = grain(p / 720. + .5).g; let crust = grain(p / 210.).g;
    let eaten = .3 * (1. - crumb) * ramp(4e4, 9e3, far) + .14 * (1. - crust) * ramp(1.2e4, 3e3, far);
    thick -= (1. - ramp(0., .5, thick)) * eaten;
  }
  return clamp(thick * 4.5, 0., 1.);
}

fn thrown(toward: f32, forward: f32) -> f32 {
  let g2 = forward * forward;
  return (1. - g2) / (4. * PI * pow(max(1. + g2 - 2. * forward * toward, 1e-4), 1.5));
}

@fragment fn paint(in: Corner) -> @location(0) vec4f {
  let lift = 1. - in.uv.y; let height = lift * lift * .5 * PI; let turn = (in.uv.x - .5) * 2. * PI;
  let way = vec3f(sin(turn) * cos(height), sin(height), -cos(turn) * cos(height));
  let sun = frame.sun.xyz; let toward = dot(way, sun); let light = pale(frame.sun_light.rgb, .85);
  let shade = pale(frame.zenith.rgb, .7) * 1.25; let below = frame.ground.rgb * .5 + frame.horizon.rgb * .2;

  // Light finds its way through a cloud on many paths. Three terms stand for them, each dimmer, wider and deeper.
  let sharp = mix(thrown(toward, .84), thrown(toward, -.2), .35);
  let wide = mix(thrown(toward, .5), thrown(toward, -.1), .4);
  let phases = vec3f(sharp, .5 * wide, .28 * thrown(toward, .2));

  var color = vec3f(0.); var clear = 1.; var far = 0.;
  var t = reach_of(BASE, way.y); let stop = min(reach_of(BASE + DEPTH, way.y), 9e4);
  for (var i = 0; i < 96 && t < stop && clear > .02; i++) {
    let step = max(DEPTH * .045, t * .012); let p = way * t;
    let thick = vapour(p, way, t, true);
    if (thick > .004) {
      var over = 0.; var long = DEPTH * .05; var at = 0.;
      for (var k = 0; k < 5; k++) {
        at += long; over += long * vapour(p + sun * (at - long * .5), way, t, k < 3); long *= 1.9;
      }
      let deep = over * SMOKE;
      let high = clamp((altitude(p) - BASE) / DEPTH, 0., 1.);
      let direct = dot(phases, exp(-deep * vec3f(1., .32, .09)));
      // The sun lights the rim from behind, the open sky the crown, and the land the belly.
      let around = (mix(below * .5, shade, sqrt(high)) + shade * .25) * mix(1., .55, thick) * .85;
      let gone = exp(-thick * SMOKE * step); let share = clear * (1. - gone);
      color += share * (light * direct * 2.4 + around); far += share * t; clear *= gone;
    }
    t += step * select(1.6, 1., thick > 0.);
  }
  // Behind everything drifts ice, combed by the wind high up.
  let q = way * reach_of(7200., way.y); let comb = vec2f(q.x * .82 + q.z * .57, q.z * .82 - q.x * .57) / 2.6e4;
  let bend = grain(vec3f(comb * .7, SEED + .2)).rg - .5;
  let thread = grain(vec3f(comb * vec2f(.8, 3.) + bend * vec2f(.12, .5), SEED + .6));
  let flock = grain(vec3f(comb * 5. + bend * .4, SEED + .8));
  let ice = ICE * ramp(.42, .95, thread.r * .75 + bend.r * .5 + .25 * flock.g) * mix(.55, 1., flock.r)
    * ramp(.03, .16, way.y);
  let glint = light * (.5 * thrown(toward, .72) + .09) * 1.5 + shade * .5;
  color += clear * glint * ice; clear *= 1. - ice * .7;

  // What is far away sinks into the air in front of it.
  let near = exp(-far / max(1. - clear, 1e-3) / 4.2e4) * ramp(0., .035, way.y);
  return vec4f(color * near, mix(1., clear, near));
}
