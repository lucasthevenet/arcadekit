// Shade in the corners at half size, shafts of light at a quarter, and one pass that lays both over the drawn world.
@group(1) @binding(0) var depths: texture_depth_2d;
@group(1) @binding(1) var motion: texture_2d<f32>;
@group(1) @binding(2) var corners: texture_2d<f32>; // r: open, g: metres
@group(1) @binding(3) var shafts: texture_2d<f32>;  // rgb: light, a: metres

// ---- corners
// Right, up and forward of the lens, in metres.
fn spot(at: vec2i) -> vec3f {
  let p = within(at); let z = metres(textureLoad(depths, p, 0));
  let ndc = (vec2f(p) + .5) * frame.size.zw * vec2f(2., -2.) + vec2f(-1., 1.);
  return vec3f(ndc * vec2f(length(frame.right.xyz), length(frame.up.xyz)) * z, z);
}
fn flatter(a: vec3f, b: vec3f) -> vec3f { return select(b, a, abs(a.z) < abs(b.z)); }

@fragment fn crevice(in: Corner) -> @location(0) vec4f {
  let at = vec2i(in.at.xy) * 2; let here = spot(at);
  if (here.z > 600.) { return vec4f(1., here.z, 0., 0.); }
  // The smaller step on each side stays on the same surface at an outline.
  let x = flatter(spot(at + vec2i(1, 0)) - here, here - spot(at - vec2i(1, 0)));
  let y = flatter(spot(at + vec2i(0, 1)) - here, here - spot(at - vec2i(0, 1)));
  var n = normalize(cross(x, y)); n = select(n, -n, dot(n, here) > 0.);
  let pixel_size = here.z * frame.right.w;
  let reach = min(clamp(.3 + here.z * .05, .3, 5.), pixel_size * frame.size.y * .11);
  let spin = blue(in.at.xy, vec2f(3., 47.)) * 2. * PI; let start = blue(in.at.xy, vec2f(23., 13.));
  var hidden = 0.;
  for (var i = 0; i < 12; i++) {
    let r = (f32(i) + start) / 12.; let a = f32(i) * TURN + spin;
    let away = spot(at + vec2i(vec2f(cos(a), sin(a)) * (1.5 + r * sqrt(r) * reach / pixel_size))) - here;
    let far = length(away) + 1e-4; let fade = max(1. - far * far / (reach * reach), 0.);
    hidden += max(dot(away, n) - .004 - .0025 * here.z, 0.) / far * fade * fade;
  }
  return vec4f(pow(clamp(1. - hidden * .32, 0., 1.), 1.3), here.z, 0., 0.);
}

// ---- shafts
@fragment fn march(in: Corner) -> @location(0) vec4f {
  let far = metres(textureLoad(depths, within(vec2i(in.uv * frame.size.xy)), 0));
  let ray = ray_at(in.uv); let stretch = length(ray); let way = ray / stretch;
  let stop = min(far * stretch, 170.); let start = blue(in.at.xy, vec2f(53., 7.));
  // Under trees the shafts are what one sees first. In open air a few reads are enough.
  let count = i32(mix(8., 20., frame.zenith.w)); let fall = mix(.035, .012, frame.zenith.w);
  let aside = normalize(vec3f(frame.sun.z, 0., -frame.sun.x)); let over = cross(frame.sun.xyz, aside);
  var light = 0.;
  for (var i = 0; i < count; i++) {
    // Steps grow with distance, since near shafts are narrow in the picture.
    let t = (f32(i) + start) / f32(count); let p = frame.eye.xyz + way * stop * t * t;
    let thin = exp(-fall * max(p.y - frame.player.y - 4., 0.));
    // The gaps in a crown that make a beam are finer than the sun map. Let some openings carry more light than others.
    let gaps = noise2(vec2f(dot(p, aside), dot(p, over)) * .38);
    light += 2. * t * thin * exp(-.005 * stop * t * t) * beam(p) * mix(1., 5. * gaps * gaps * gaps, frame.zenith.w);
  }
  let toward = dot(way, frame.sun.xyz);
  let glow = scatter(toward, .8) + .25 * scatter(toward, .3);
  let tint = mix(vec3f(luma(frame.sun_light.rgb)), frame.sun_light.rgb, .9);
  return vec4f(tint * light / f32(count) * stop * .00017 * frame.sun_light.w * glow, far);
}

// ---- both over the picture: what comes out is added, and alpha is how much of the drawn colour stays
fn alike(a: f32, b: f32) -> f32 { return 1. / (.03 + abs(a - b) / max(min(a, b), .01)); }

@fragment fn lay(in: Corner) -> @location(0) vec4f {
  let at = vec2i(in.at.xy); let z = metres(textureLoad(depths, at, 0));
  let soft = textureLoad(motion, at, 0).w;
  var open = 1.;
  if (soft > .004 && z < 600.) {
    // The corners belong to every second pixel. Take some of all four around, those at this depth above all.
    let low = floor(vec2f(at) * .5); let f = .25 + .5 * (vec2f(at) * .5 - low);
    let uv = (low + 1.) / vec2f(textureDimensions(corners));
    let far = textureGather(1, corners, clamped, uv);
    let share = vec4f((1. - f.x) * f.y, f.x * f.y, f.x * (1. - f.y), (1. - f.x) * (1. - f.y));
    let w = share / (.03 + abs(far - z) / min(far, vec4f(z)));
    open = dot(textureGather(0, corners, clamped, uv), w) / dot(w, vec4f(1.));
  }
  let small = vec2f(textureDimensions(shafts));
  let p = in.uv * small - .5; let low = vec2i(floor(p)); let f = p - floor(p);
  var light = vec3f(0.); var weight = 0.;
  for (var i = 0; i < 4; i++) {
    let step = vec2i(i & 1, i >> 1); let s = textureLoad(shafts, clamp(low + step, vec2i(0), vec2i(small) - 1), 0);
    let share = mix(1. - f, f, vec2f(step)); let w = (share.x * share.y + .01) * alike(s.a, z);
    light += s.rgb * w; weight += w;
  }
  return vec4f(light / weight, 1. - soft * (1. - open));
}
