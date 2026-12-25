// The land beside the road and as far as one can see. Follows soil.wgsl.

// Bushes on far slopes. Each is a ball that stands on the ground: the ray to the eye is tried against those around.
struct Bush { n: vec3f, cover: f32, shade: f32 }
fn bushes(p: vec3f, n: vec3f, eye: vec3f, cell: f32, share: f32, ragged: f32) -> Bush {
  var out = Bush(n, 0., 0.); var first = 0.; let home = floor(p.xz / cell);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let id = home + vec2f(f32(x), f32(y)); let h = hash22(id + 17.); let k = hash21(id * 1.7 + 5.);
    if (k > share) { continue; }
    let off = p.xz - (id + .2 + .6 * h) * cell; let r = cell * mix(.16, .42, fract(k * 57.31)) * (.5 + .8 * ragged);
    let q = vec3f(off.x, -(n.x * off.x + n.z * off.y) / max(n.y, .3) - r * .35, off.y);
    let b = dot(q, eye); let d = b * b - dot(q, q) + r * r;
    if (d > 0.) {
      let half = sqrt(d); let t = half - b;
      if (t > first) {
        first = t; out.n = normalize(q + eye * t); out.cover = ramp(.1, .5, half / r + (ragged - .5) * .9);
      }
    }
    let sb = dot(q, frame.sun.xyz); let sd = sb * sb - dot(q, q) + r * r;
    if (sd > 0. && sb < 0.) { out.shade = max(out.shade, clamp(sqrt(sd) / r * 1.6, 0., 1.)); }
  } }
  return out;
}

@fragment fn fs(in: Point) -> Pixel {
  let ray = frame.eye.xyz - in.p; let far = length(ray); let eye = ray / far; let n = normalize(in.n);
  let spot = Spot(in.p, n, dpdx(in.p), dpdy(in.p), in.road.y, in.traits.y, in.traits.z);
  let ground = soil(spot);
  var s = surface(ground.albedo, stalks(ground.normal, ground.grass), ground.rough);
  s.through = ground.albedo * ground.grass * .45; s.open = ground.open * in.traits.x;
  var seen = in.traits.w;
  if (seen > 0.) { seen *= sunshine(in.p, n, in.at.xy); }
  // Beyond the last real tuft the picture of tufts goes on, each with its own shade.
  let dot_size = frame.right.w * far; let aside = abs(in.road.y);
  let thin = ramp(16., 36., aside) * ramp(25., 50., far) * ramp(.9, .25, dot_size) * (.4 + .6 * ground.grass);
  if (thin > 0.) {
    let here = marks(in.p.xz / 9., spot.px.xz / 9., spot.py.xz / 9.).g;
    let sunward = marks((in.p.xz + frame.sun.xz * .35) / 9., spot.px.xz / 9., spot.py.xz / 9.).g;
    let tuft = ramp(.42, .74, here) * thin; let shaded = ramp(.42, .74, sunward) * thin * (1. - tuft);
    s.albedo = mix(s.albedo, vec3f(.38, .29, .155) * (.55 + .75 * here), tuft * .7);
    s.through = mix(s.through, vec3f(.17, .115, .045), tuft); seen *= 1. - .65 * shaded; s.open *= 1. - .3 * shaded;
  }
  let wild = ramp(42., 58., aside) * ramp(130., 220., far);
  if (wild > 0. && n.y > .55) {
    // Thickets fill the hollows where water stays, and thin out on the crests. The old mountains are dark with them.
    let thick = marks(in.p.xz / 173., spot.px.xz / 173., spot.py.xz / 173.);
    let fine = marks(in.p.xz / 7.1, spot.px.xz / 7.1, spot.py.xz / 7.1);
    let grown = ramp(.42, .78, thick.b + (in.traits.y - .2) * .7) * .8 + .5 * ramp(900., 2600., far);
    let share = min(.08 + grown, .9);
    // Twigs stick out of the balls, so that no outline is round.
    let twigs = marks(in.p.xz / 3.7, spot.px.xz / 3.7, spot.py.xz / 3.7).g;
    let p = in.p + (vec3f(twigs, 0., fine.g) - .5) * 1.9;
    var b = bushes(p, n, eye, 4.3, share, fine.g);
    if (far > 140.) { let big = bushes(p, n, eye, 13., share * .55, fine.g); if (big.cover > 0.) { b = big; } }
    // Smaller than a pixel they melt into an even tone.
    let clear = ramp(1.2, .4, dot_size);
    let cover = mix(share * .7, b.cover, clear) * wild;
    let normal = normalize(mix(n + vec3f(0., .4, 0.), b.n, clear) + (vec3f(fine.g, twigs, fine.a) - .5) * 1.8);
    let leaf = mix(vec3f(.05, .052, .02), vec3f(.115, .105, .04), fine.b) * (.45 + 1.1 * twigs);
    seen *= 1. - .75 * b.shade * clear * wild * (1. - cover);
    s.albedo = mix(s.albedo, leaf, cover); s.normal = normalize(mix(s.normal, normal, cover));
    s.through = mix(s.through, leaf * .9, cover);
    s.open *= mix(1., .5 + .5 * clamp(b.n.y, 0., 1.), cover);
  }
  if (aside < 14.) { s.open *= contact(in.p, n); }
  return pixel(light(s, seen, eye), in.p, in.now, in.was, rushing(in.p));
}
