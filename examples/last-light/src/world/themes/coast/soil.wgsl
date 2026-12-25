// The land of Cape Road: tired grass on dark, crumbling earth, and beds of brown stone where the slope breaks off.
const LOAM = vec3f(.34, .315, .29); // turns the shared earth into the dark soil of this land

fn cliffs(q: Spot, cloud: vec4f) -> Soil {
  let near = face(q, ROCK, 5.3); let wide = face(q, ROCK, 29.);
  // Beds of harder and softer stone, a little tilted, and dust wherever a ledge can hold it.
  let bed = q.p.y + dot(q.p.xz, vec2f(.13, -.09)) + (cloud.b - .5) * 7.;
  let band = noise2(vec2f(bed * .34, 3.)) * .6 + noise2(vec2f(bed * 1.3, 9.)) * .4;
  let normal = normalize(q.n - near.lift * .75 - wide.lift * .9);
  var albedo = near.color.rgb * (.4 + wide.color.a) * mix(vec3f(.62, .56, .52), vec3f(1.0, .87, .72), band);
  let ledge = ramp(.74, .95, normal.y + (near.color.a - .5) * .5);
  albedo = mix(albedo, vec3f(.13, .092, .056), ledge * .7);
  let wet = 1. - ramp(1., 4.5, q.p.y + (cloud.a - .5) * 3.);
  return Soil(albedo * mix(1., .34, wet), normal, mix(.86, .4, wet), near.open * mix(.6, 1., wide.open), 0.);
}

fn soil(q: Spot) -> Soil {
  let m = q.p.xz; let steep = 1. - q.n.y;
  let cloud = marks(m / 61., q.px.xz / 61., q.py.xz / 61.);
  let spots = marks(m.yx / 11.3, q.px.zx / 11.3, q.py.zx / 11.3);
  let out = abs(q.u) - 3.7; let slope = ramp(1.8, 5., out);
  let rock = ramp(.25, .37, steep + (spots.b - .5) * .26 + (cloud.a - .5) * .22 + q.bare * slope);
  if (rock > .98) { return cliffs(q, cloud); }
  let shoulder = 1. - ramp(.5, 2.1, out + (spots.g - .5) * 1.9);
  // Grass holds the ground in patches. Between them the soil lies open, more of it the steeper the slope.
  let worn = ramp(.44, .60, spots.g * .5 + cloud.b * .3 + spots.a * .25 + steep * .5 - .02);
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
  let straw = mix(vec3f(.36, .33, .29), vec3f(.74, .64, .52), clamp(cloud.b * .7 + spots.b * .5 - .1, 0., 1.))
    * (.5 + .75 * spots.g);
  let bare = LOAM * mix(vec3f(.62, .58, .56), vec3f(1.45, 1.36, 1.24), clamp(cloud.a * .6 + spots.b * .7 - .15, 0., 1.));
  made.albedo *= mix(mix(bare, vec3f(.62, .57, .52), shoulder), straw, made.grass);
  made.albedo *= mix(vec3f(1.), vec3f(.55, .66, .46), ramp(.4, .85, q.damp + (cloud.a - .5) * .6) * .85);
  // Lumps as large as a tussock, and stones that rain has washed out of the slope.
  let dot_size = length(q.px) + length(q.py);
  if (out > 1. && dot_size < 1.6) {
    let turned = vec2f(m.x * .8 - m.y * .6, m.x * .6 + m.y * .8);
    let tx = vec2f(q.px.x * .8 - q.px.z * .6, q.px.x * .6 + q.px.z * .8);
    let ty = vec2f(q.py.x * .8 - q.py.z * .6, q.py.x * .6 + q.py.z * .8);
    let lump = look(EARTH, turned / 17., tx / 17., ty / 17.); let tilt = lump.relief.rg * 2. - 1.;
    lift += vec3f(tilt.x * .8 + tilt.y * .6, 0., tilt.y * .8 - tilt.x * .6) * 1.1;
    made.albedo *= .4 + lump.color.a; made.open *= .4 + .6 * lump.relief.a;

    // The slope creeps downhill in steps, and each breaks off at a dark edge of fresh soil.
    let height = q.p.y * .6 + (spots.b - .5) * 1.5 + (cloud.a - .5) * 4.; let step_at = fract(height);
    let scar = ramp(.0, .05, step_at) * ramp(.30, .14, step_at) * ramp(.03, .12, steep) * slope
      * ramp(.42, .56, cloud.b * .6 + spots.a * .4) * ramp(.7, .25, dot_size);
    lift -= vec3f(q.n.x, 0., q.n.z) * scar * 2.2; made.grass *= 1. - scar;
    made.albedo = mix(made.albedo, vec3f(.062, .042, .026) * (.6 + lump.color.a), scar * .85);

    let strewn = ramp(.26, .52, steep * 1.1 + cloud.a * .5 + (spots.b - .5) * .9) * ramp(1.5, 4., out);
    if (strewn > 0.) {
      // Coarse rubble in some places and small stones in others, and none where one takes over from the other.
      let coarse = cloud.b > .52; let grain = select(3.7, 8.7, coarse);
      let l = look(GRAVEL, turned / grain, tx / grain, ty / grain);
      let k = ramp(.36, .5, l.color.a) * strewn * ramp(.0, .05, abs(cloud.b - .52)); let s = l.relief.rg * 2. - 1.;
      made.albedo = mix(made.albedo, l.color.rgb * vec3f(.44, .385, .33), k); made.rough = mix(made.rough, .85, k);
      made.grass *= 1. - k;
      lift = mix(lift, vec3f(s.x * .8 + s.y * .6, 0., s.y * .8 - s.x * .6) * 1.4, k);
      made.open *= mix(1., l.relief.a, strewn * .8);
    }
  }
  made.normal = normalize(q.n - lift * 1.15);
  if (rock > .02) {
    let stone = cliffs(q, cloud); let k = ramp(.3, .7, rock + (stone.open - .7) * .5);
    made = Soil(mix(made.albedo, stone.albedo, k), normalize(mix(made.normal, stone.normal, k)),
      mix(made.rough, stone.rough, k), mix(made.open, stone.open, k), made.grass * (1. - k));
  }
  return made;
}

fn distant(q: Spot, eye: vec3f, far: f32, grass: f32, s: ptr<function, Surface>, seen: ptr<function, f32>) {
  let dot_size = frame.right.w * far; let aside = abs(q.u);
  let hills = ramp(260., 700., far); var hollow = .5;
  if (hills > 0.) {
    // Gullies too small for the drawn land, as the slope of a cloud of heights. Evening light brings them out.
    let hop = .011; let at = q.p.xz / 430.; let dx = q.px.xz / 430.; let dy = q.py.xz / 430.;
    hollow = marks(at, dx, dy).b;
    let rise = vec2f(marks(at + vec2f(hop, 0.), dx, dy).b, marks(at + vec2f(0., hop), dx, dy).b) - hollow;
    let normal = normalize(q.n - vec3f(rise.x, 0., rise.y) * 7.);
    (*s).normal = normalize(mix((*s).normal, normal, hills * .85));
    (*s).albedo = mix((*s).albedo, vec3f(.128, .097, .062) * (.6 + .8 * hollow), hills * .75);
    (*s).through *= 1. - hills; (*s).open *= mix(1., .55 + .45 * ramp(.25, .6, hollow), hills);
  }
  // Beyond the last real tuft the picture of tufts goes on, each with its own shade.
  let thin = max(ramp(68., 92., aside) * ramp(40., 80., far), ramp(85., 128., far)) * ramp(.9, .25, dot_size)
    * (.35 + .65 * grass) * ramp(.3, .15, 1. - q.n.y);
  if (thin > 0.) {
    let here = marks(q.p.xz / 9., q.px.xz / 9., q.py.xz / 9.).g;
    let sunward = marks((q.p.xz + frame.sun.xz * .35) / 9., q.px.xz / 9., q.py.xz / 9.).g;
    let tuft = ramp(.46, .74, here) * thin; let shaded = ramp(.42, .7, sunward) * thin * (1. - tuft);
    (*s).albedo = mix((*s).albedo, vec3f(.34, .28, .19) * (.5 + .75 * here), tuft * .75);
    (*s).through = mix((*s).through, vec3f(.13, .098, .056), tuft);
    *seen *= 1. - .75 * shaded; (*s).open *= 1. - .4 * shaded;
  }
  let wild = max(ramp(108., 130., aside) * ramp(70., 150., far), ramp(390., 470., far));
  if (wild > 0. && q.n.y > .55) {
    // Thickets fill the hollows where water stays, and thin out on the crests. The old mountains are dark with them.
    let thick = marks(q.p.xz / 173., q.px.xz / 173., q.py.xz / 173.);
    let fine = marks(q.p.xz / 7.1, q.px.xz / 7.1, q.py.xz / 7.1);
    let grown = ramp(.34, .66, thick.b * .75 + (1. - hollow) * .35 + (q.damp - .2) * .7) * .85
      + .4 * ramp(900., 2600., far);
    let share = min(.2 + grown, .92);
    // Twigs stick out of the balls, so that no outline is round.
    let twigs = marks(q.p.xz / 3.7, q.px.xz / 3.7, q.py.xz / 3.7).g;
    let p = q.p + (vec3f(twigs, 0., fine.g) - .5) * 1.9;
    var b = bushes(p, q.n, eye, 4.3, share, fine.g);
    if (far > 140.) { let big = bushes(p, q.n, eye, 13., share * .55, fine.g); if (big.cover > 0.) { b = big; } }
    // Smaller than a pixel they melt into an even tone.
    let clear = ramp(1.6, .5, dot_size);
    let cover = mix(share * .8, b.cover, clear) * wild;
    let ball = normalize(mix(q.n + vec3f(0., .4, 0.), b.n, clear) + (vec3f(fine.g, twigs, fine.a) - .5) * 1.8);
    let leaf = mix(vec3f(.03, .03, .014), vec3f(.075, .068, .032), fine.b) * (.45 + 1.1 * twigs);
    *seen *= 1. - .8 * mix(share * .5, b.shade, clear) * wild * (1. - cover);
    (*s).normal = normalize(mix((*s).normal, mix((*s).normal, ball, clear), cover));
    (*s).albedo = mix((*s).albedo, leaf, cover);
    (*s).through = mix((*s).through, leaf * .9, cover);
    (*s).open *= mix(1., .4 + .5 * clamp(b.n.y, 0., 1.), cover);
  }
}
