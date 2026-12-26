// The trunks, the boughs and the ferns of the forest. Follows solid.wgsl. SPRAYS is the layer with the pictures
// of green.

// Under old trees most of the sky is hidden, more of it the lower one stands.
fn canopy(high: f32) -> f32 { return mix(.7, 1., ramp(4., 30., high)); }

fn trunk(in: Point) -> vec3f {
  let eye = normalize(frame.eye - in.p); let n = normalize(in.n); let sun = frame.sun;
  let side = normalize(cross(vec3f(0., 1., 0.), n) + vec3f(1e-4, 0., 0.)); let up = cross(n, side);
  // The bark goes around a trunk six times, however thick it is, so that thick trees have coarse bark.
  let turn = vec2f(atan2(in.own.z, in.own.x) / (2. * PI) * 6., in.own.y / 4.2);
  let around = vec2f(-in.own.z, in.own.x) * 6. / (2. * PI * max(dot(in.own.xz, in.own.xz), 1e-4));
  let px = dpdx(in.own); let py = dpdy(in.own);
  let dx = vec2f(dot(around, px.xz), px.y / 4.2); let dy = vec2f(dot(around, py.xz), py.y / 4.2);
  let l = look(BARK, turn, dx, dy); let bark = l.color; let relief = l.relief; let tx = dpdx(in.p); let ty = dpdy(in.p);
  let clouds = cloudy(vec2f(in.p.x + in.p.z, in.p.y * .4) / 7.3, vec2f(tx.x + tx.z, tx.y * .4) / 7.3, vec2f(ty.x + ty.z, ty.y * .4) / 7.3, 3.);

  let high = in.own.y; let ridge = bark.a;
  var albedo = bark.rgb * in.paint.rgb * 2.;
  // Old bark goes grey where rain reaches it, and green on the side that the sun never sees.
  albedo = mix(albedo, vec3f(luma(albedo)) * vec3f(1.12, 1., .9), .3 * ramp(.45, .8, clouds.b) * ridge);
  let shy = ramp(.25, -.6, dot(n.xz, normalize(sun.xz)));
  let damp = clouds.a * .7 + shy * .2 + .35 * exp(-max(high, 0.) * .7) + .25 * n.y;
  let moss = ramp(.62, .95, damp) * ramp(.25, .8, ridge);
  albedo = mix(albedo, vec3f(.052, .068, .018) * (.6 + .8 * ridge), moss * .55);
  // Needles stay lying on the roots.
  albedo = mix(albedo, vec3f(.115, .06, .032) * (.5 + bark.a), ramp(.45, .75, n.y));

  let slope = (relief.rg * 2. - 1.) * vec2f(1.25, .55);
  var s = surface(albedo, lean(n, side, up, slope), relief.b); s.f0 = .03;
  s.open = in.traits.z * relief.a * relief.a * canopy(high);
  // Light from the side stays on the ropes and leaves the furrows dark.
  let facing = dot(n, sun); let deep = .75 * (1. - clamp(facing * 1.25, 0., 1.));
  var seen = ramp(-.2, .05, facing) * mix(1., ramp(deep - .2, deep + .16, ridge), .8) * mix(1., in.traits.z, .5);
  // Loose fibres on the outline of a trunk light up where the sun stands behind it.
  let rim = 1. - abs(dot(n, eye)); s.through = vec3f(.55, .30, .13) * rim * rim * mix(.4, 1., ridge);
  if (seen > .002) { seen *= sunshine(in.p + n * .08, n, at_pixel); }
  return pixel(light(s, seen, eye), in.p, THING);
}

fn cover_of(high: f32) -> f32 { return clamp(high * 1.7 - .12, 0., 1.); }
fn green(in: Point) -> vec3f {
  let slope = slopes(in); let leaf = in.kind == 4u;
  let spray = look(SPRAYS, in.uv, slope.uv_x, slope.uv_y); let paint = spray.color; let relief = spray.relief;
  let close = distance(in.p, frame.eye) < .35 + .8 * blue(at_pixel, vec2f(31., 13.));
  let gone = leaf
    && (cover_of(paint.a) <= blue(at_pixel, vec2f(3., 47.)) || stays(in.p) <= blue(at_pixel, vec2f(43., 17.)));
  if (close || gone || faded(in.lamp, at_pixel)) { discard; return vec3f(0.); }
  if (!leaf) { return finish(in, slope, Leaf(1., 0., .5)); }
  let eye = normalize(frame.eye - in.p); let n = normalize(in.n); let open = in.traits.z;
  let side = normalize(cross(vec3f(0., 1., 0.), n) + vec3f(1e-4, 0., 0.)); let up = cross(n, side);
  let albedo = paint.rgb * in.paint.rgb * 2.;
  var s = surface(albedo, lean(n, side, up, (relief.rg * 2. - 1.) * .55), .7); s.f0 = .008;
  s.open = open * mix(.6, 1., relief.a) * canopy(in.own.y + 3.);
  s.through = s.albedo * vec3f(1., 1.15, .28) * (.35 + .85 * open);
  // Light trickles through a bough, so its shade is asked for a little nearer to the sun.
  // What is left of it behind the whole crown is little: the side away from the sun is dark but for its rim.
  let seen = sunshine(in.p + frame.sun * (.12 + .5 * open), n, at_pixel) * crowned(n, min(in.traits.x, .99));
  return pixel(light(s, seen, eye), in.p, THING);
}

// Needles that the wind has swept onto the edge of the road, the fewer the further in. uv.x runs from there outwards.
fn strewn(in: Point) -> vec3f {
  let at = in.p.xz / 1.9; let dx = dpdx(in.p.xz) / 1.9; let dy = dpdy(in.p.xz) / 1.9;
  let bed = look(LITTER, at, dx, dy); let litter = bed.color;
  let heap = cloudy(in.p.zx / 5.3, dpdx(in.p.zx) / 5.3, dpdy(in.p.zx) / 5.3, 2.);
  // Where the pattern is too fine to see, its share of the ground counts and not its shape.
  let fine = ramp(.012, .004, max(length(dx), length(dy)));
  let amount = in.uv.x * 1.3 - .24 + (heap.b - .5) * .8 + (heap.g - .5) * .35;
  let cover = clamp((litter.a - .92 + amount) * mix(2.2, 9., fine) + .3 * (1. - fine), 0., 1.) * ramp(0., .16, in.uv.x);
  if (cover <= blue(at_pixel, vec2f(3., 47.))) { discard; return vec3f(0.); }
  let relief = bed.relief; let slope = relief.rg * 2. - 1.;
  let red = litter.rgb * vec3f(1.8, 1.45, 1.1) * (.6 + .7 * heap.a);
  var s = surface(red, normalize(in.n - vec3f(slope.x, 0., slope.y) * .8), .95); s.open = relief.a * .72;
  let eye = normalize(frame.eye - in.p);
  s.open *= contact(in.p, in.n);
  return pixel(light(s, sunshine(in.p, in.n, at_pixel), eye), in.p, LAND);
}
