// The trunks, the boughs and the ferns of the forest. Follows solid.wgsl. SPRAYS is the layer with the pictures
// of green, and CLOUDS the one with clouds of numbers.

// Under old trees most of the sky is hidden, more of it the lower one stands.
fn under(high: f32) -> f32 { return mix(.7, 1., ramp(4., 30., high)); }

@fragment fn trunk(in: Point) -> Pixel {
  let eye = normalize(frame.eye.xyz - in.p); let n = normalize(in.n); let sun = frame.sun.xyz;
  let side = normalize(cross(vec3f(0., 1., 0.), n) + vec3f(1e-4, 0., 0.)); let up = cross(n, side);
  // The bark goes around a trunk six times, however thick it is, so that thick trees have coarse bark.
  let turn = vec2f(atan2(in.own.z, in.own.x) / (2. * PI) * 6., in.own.y / 4.2);
  let around = vec2f(-in.own.z, in.own.x) * 6. / (2. * PI * max(dot(in.own.xz, in.own.xz), 1e-4));
  let px = dpdx(in.own); let py = dpdy(in.own);
  let dx = vec2f(dot(around, px.xz), px.y / 4.2); let dy = vec2f(dot(around, py.xz), py.y / 4.2);
  let bark = textureSampleGrad(materials, tiled, turn, BARK, dx, dy);
  let relief = textureSampleGrad(reliefs, tiled, turn, BARK, dx, dy);
  let clouds = textureSampleLevel(materials, tiled, vec2f(in.p.x + in.p.z, in.p.y * .4) / 7.3, CLOUDS, 3.);

  let high = in.own.y; let ridge = bark.a;
  var albedo = bark.rgb * bark.rgb * in.color * 2.;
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
  s.open = in.traits.z * relief.a * relief.a * under(high);
  // Light from the side stays on the ropes and leaves the furrows dark.
  let facing = dot(n, sun); let deep = .75 * (1. - clamp(facing * 1.25, 0., 1.));
  var seen = ramp(-.2, .05, facing) * mix(1., ramp(deep - .2, deep + .16, ridge), .8) * mix(1., in.traits.z, .5);
  // Loose fibres on the outline of a trunk light up where the sun stands behind it.
  let rim = 1. - abs(dot(n, eye)); s.through = vec3f(.55, .30, .13) * rim * rim * mix(.4, 1., ridge);
  if (seen > .002) { seen *= sunshine(in.p + n * .08, n, in.at.xy); }
  return pixel(light(s, seen, eye), in.p, in.now, in.was, 1.);
}

fn cover_of(high: f32) -> f32 { return clamp(high * 1.7 - .12, 0., 1.); }
@fragment fn green(in: Point, @builtin(front_facing) front: bool) -> Pixel {
  let slope = slopes(in); let leaf = in.kind == 4u;
  let paint = textureSampleGrad(materials, tiled, in.uv, SPRAYS, slope.uv_x, slope.uv_y);
  let close = distance(in.p, frame.eye.xyz) < .35 + .8 * blue(in.at.xy, vec2f(31., 13.));
  let gone = leaf
    && (cover_of(paint.a) <= blue(in.at.xy, vec2f(3., 47.)) || stays(in.p) <= blue(in.at.xy, vec2f(43., 17.)));
  if (close || gone || faded(in.lamp, in.at.xy)) { discard; return Pixel(vec4f(0.), vec4f(0.)); }
  if (!leaf) { return finish(in, front, slope, Leaf(1., 0., .5)); }
  let eye = normalize(frame.eye.xyz - in.p); let n = normalize(in.n); let open = in.traits.z;
  let relief = textureSampleGrad(reliefs, tiled, in.uv, SPRAYS, slope.uv_x, slope.uv_y);
  let side = normalize(cross(vec3f(0., 1., 0.), n) + vec3f(1e-4, 0., 0.)); let up = cross(n, side);
  let albedo = paint.rgb * paint.rgb * in.color * 2.;
  var s = surface(albedo, lean(n, side, up, (relief.rg * 2. - 1.) * .55), .7); s.f0 = .008;
  s.open = open * mix(.6, 1., relief.a) * under(in.own.y + 3.);
  s.through = s.albedo * vec3f(1., 1.15, .28) * (.35 + .85 * open);
  // Light trickles through a bough, so its shade is asked for a little nearer to the sun.
  // What is left of it behind the whole crown is little: the side away from the sun is dark but for its rim.
  let seen = sunshine(in.p + frame.sun.xyz * (.12 + .5 * open), n, in.at.xy) * crowned(n, min(in.traits.x, .99));
  return pixel(light(s, seen, eye), in.p, in.now, in.was, 1.);
}
@fragment fn cut_green(in: Card) {
  let high = textureSample(materials, tiled, in.uv, SPRAYS).a;
  if (kind_of(in.traits) == 4u && high < .3) { discard; }
}

// Needles that the wind has swept onto the edge of the road, the fewer the further in. uv.x runs from there outwards.
@fragment fn strewn(in: Point) -> Pixel {
  let at = in.p.xz / 1.9; let dx = dpdx(in.p.xz) / 1.9; let dy = dpdy(in.p.xz) / 1.9;
  let litter = textureSampleGrad(materials, tiled, at, LITTER, dx, dy);
  let heap = textureSampleLevel(materials, tiled, in.p.zx / 5.3, CLOUDS, 2.);
  // Where the pattern is too fine to see, its share of the ground counts and not its shape.
  let fine = ramp(.012, .004, max(length(dx), length(dy)));
  let amount = in.uv.x * 1.3 - .24 + (heap.b - .5) * .8 + (heap.g - .5) * .35;
  let cover = clamp((litter.a - .92 + amount) * mix(2.2, 9., fine) + .3 * (1. - fine), 0., 1.) * ramp(0., .16, in.uv.x);
  if (cover <= blue(in.at.xy, vec2f(3., 47.))) { discard; return Pixel(vec4f(0.), vec4f(0.)); }
  let relief = textureSampleGrad(reliefs, tiled, at, LITTER, dx, dy); let slope = relief.rg * 2. - 1.;
  let red = litter.rgb * litter.rgb * vec3f(1.8, 1.45, 1.1) * (.6 + .7 * heap.a);
  var s = surface(red, normalize(in.n - vec3f(slope.x, 0., slope.y) * .8), .95); s.open = relief.a * .72;
  let eye = normalize(frame.eye.xyz - in.p);
  let rush = mix(.3, 1., ramp(1.2, 7., distance(in.p, frame.player.xyz)));
  s.open *= contact(in.p, in.n);
  return pixel(light(s, sunshine(in.p, in.n, in.at.xy), eye), in.p, in.now, in.was, rush);
}
