// The land of Old Grove: a deep bed of red needles, black earth where it wore thin, and moss and sorrel in the hollows.
fn soil(q: Spot) -> Soil {
  let m = q.p.xz; let steep = 1. - q.n.y; let side = abs(q.u);
  let cloud = marks(m / 43., q.px.xz / 43., q.py.xz / 43.);
  let spots = marks(m.yx / 9.7, q.px.zx / 9.7, q.py.zx / 9.7);
  let litter = look(LITTER, m / 1.9, q.px.xz / 1.9, q.py.xz / 1.9);
  let earth = look(EARTH, m / 3.1, q.px.xz / 3.1, q.py.xz / 3.1);
  let worn = ramp(.42, .72, steep * 1.2 + (spots.a - .5) * .7 + (litter.color.a - .5) * -.5);
  let slope = mix(litter.relief.rg, earth.relief.rg * .8 + .1, worn) * 2. - 1.;

  // Fresh needles are bright, old ones brown.
  let bed = litter.color.rgb * mix(vec3f(1.1, 1., .9), vec3f(1.85, 1.48, 1.12), cloud.b) * (.6 + .8 * spots.b);
  var albedo = mix(bed, earth.color.rgb * vec3f(.34, .25, .19), worn);
  // Moss and sorrel keep off the road and love a hollow.
  let wet = cloud.a * .55 + spots.b * .35 + q.damp * .35 + (litter.color.a - .5) * .3;
  let green = ramp(.60, .78, wet) * (1. - worn) * ramp(.8, 2.6, side - 3.7);
  let moss = mix(vec3f(.030, .046, .012), vec3f(.085, .115, .028), litter.color.a) * (.7 + .6 * spots.a);
  albedo = mix(albedo, moss, green * .85);
  // Crowns and trunks hide most of the sky from the floor, and the road opens a strip of it.
  let shut = mix(.9, .62, ramp(4., 12., side));
  return Soil(albedo, normalize(q.n - vec3f(slope.x, 0., slope.y) * .95), mix(litter.relief.b, earth.relief.b, worn),
    mix(litter.relief.a, earth.relief.a, worn) * shut, 0.);
}

// From afar the forest is all crowns.
fn distant(q: Spot, eye: vec3f, far: f32, grass: f32, s: ptr<function, Surface>, seen: ptr<function, f32>) {
  let there = ramp(80., 115., abs(q.u)) * ramp(50., 90., far);
  if (there <= 0.) { return; }
  let fine = marks(q.p.xz / 7.1, q.px.xz / 7.1, q.py.xz / 7.1); let clear = ramp(1.2, .4, frame.right.w * far);
  let b = bushes(q.p, q.n, eye, 9., .95, fine.g); let cover = mix(.95, max(b.cover, .8), clear) * there;
  // Between the crowns one looks down into the dark, never onto the ground.
  let leaf = mix(vec3f(.012, .019, .008), vec3f(.05, .066, .022), fine.b * mix(1., b.cover, clear));
  *seen *= 1. - .8 * b.shade * clear * there * (1. - b.cover);
  (*s).albedo = mix((*s).albedo, leaf, cover); (*s).normal = normalize(mix((*s).normal, b.n, b.cover * clear * there));
  (*s).through = mix((*s).through, leaf, cover * .6);
}
