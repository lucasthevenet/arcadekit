// The land of Red Cut: walls of red beds, the sand that falls out of them, and mesas of the same rock far away. A line
// before this one gives LIE, how much the beds fall for every metre east and south.

// Light that a wall in the sun throws at the one across, as a share of the sunlight.
const THROWN = vec3f(.12, .08, .055);

// The walls. The mesh knows its beds: s counts them, three numbers for each and one of those for how thick it is, u
// runs along the wall, and bare tells the blocks apart.
fn wall(q: Spot) -> Soil {
  let sand = ramp(.62, .86, q.n.y);
  let count = floor(q.s); let through = q.s - count; let bed = floor(count / 3.); let kind = count - bed * 3.;
  let luck = hash22(vec2f(bed, 7.)); let fate = hash22(vec2f(bed, 31.)); let tone = q.bare * 2. - 1.;
  let along = normalize(vec3f(-q.n.z, 0., q.n.x) + vec3f(1e-4, 0., 0.)); let massive = kind > 1.5;
  let u = q.u - sign(q.u) * 1000.;

  // The mesh is smooth across its corners, broken rock is not: lean toward the flat of each face.
  let level = cross(q.py, q.px); let facet = normalize(level * sign(dot(level, q.n)) + q.n * 1e-9);
  let base = normalize(mix(q.n, facet, .55 * step(.4, dot(facet, q.n)))); let lid = facet.y > .64;

  // Dunes left their sheets aslant within a bed, each its own way.
  let tilt = (luck.x - .5) * select(.08, .5, massive);
  let rise = q.p.y + dot(q.p.xz, LIE) + u * tilt;
  let ax = dot(q.px, along); let ay = dot(q.py, along);
  // A ledge is seen from above, so there the picture lies flat.
  let at = select(vec2f(u + luck.y * 97., rise), q.p.xz, lid);
  let dx = select(vec2f(ax, q.px.y + dot(q.px.xz, LIE) + ax * tilt), q.px.xz, lid);
  let dy = select(vec2f(ay, q.py.y + dot(q.py.xz, LIE) + ay * tilt), q.py.xz, lid);
  let plain = massive || lid;
  let size = select(vec2f(4.7, 2.35), vec2f(5.3, 4.9), plain); let layer = select(STRATA, ROCK, plain);
  let stone = look(layer, at / size, dx / size, dy / size);
  var slope = stone.relief.rg * 2. - 1.; var height = stone.color.a; var albedo = stone.color.rgb; var open = stone.relief.a;
  // Up close the same rock again, smaller and turned.
  let fine = ramp(.013, .004, max(length(dx), length(dy)));
  if (fine > 0.) {
    let near = look(select(ROCK, STRATA, kind > .5 && !massive), at.yx / 1.27, dx.yx / 1.27, dy.yx / 1.27);
    slope += (near.relief.gr * 2. - 1.) * .7 * fine; open *= mix(1., near.relief.a, .7 * fine);
    albedo *= mix(1., .45 + 1.6 * luma(near.color.rgb) / .27 * .5, fine); height += (near.color.a - .5) * .4 * fine;
  }

  // Far away it is the large scars that one sees.
  let scars = look(ROCK, at.yx / 18.7, dx.yx / 18.7, dy.yx / 18.7);
  slope = slope * .9 + (scars.relief.gr * 2. - 1.) * .9; open *= mix(1., scars.relief.a, .6);
  albedo *= .3 + 2.7 * luma(scars.color.rgb); height = height * .75 + scars.color.a * .25;

  // No two beds, blocks or stretches of wall have the same colour.
  let far = vec2f(u, q.p.y * 1.6) / 31.; let cloud = marks(far, vec2f(ax, q.px.y * 1.6) / 31., vec2f(ay, q.py.y * 1.6) / 31.);
  let run = vec2f(3.4, 41.); let drip = marks(vec2f(u, q.p.y) / run, vec2f(ax, q.px.y) / run, vec2f(ay, q.py.y) / run);
  var tint = mix(vec3f(1., .83, .72), vec3f(.98, 1.02, 1.02), luck.y);
  tint = mix(tint, vec3f(.6, .5, .49), step(.6, fate.x) * step(kind, .5));
  tint *= mix(1., 1.35, step(.74, fate.y));
  albedo *= tint * (.5 + .25 * tone) * (.62 + .7 * cloud.a);

  // Within a bed the sand came in lighter and darker layers. They show from as far as the wall does.
  let pixel = max(abs(dx.y), abs(dy.y)); let seam = rise + (cloud.g - .5) * .9;
  let bands = mix(.5, noise2(vec2f(seam * 1.3, bed * 7.3)), ramp(.9, .3, pixel)) * .6
    + mix(.5, noise2(vec2f(seam * 5.1, bed * 3.7)), ramp(.22, .08, pixel)) * .4;
  albedo *= mix(vec3f(.6, .5, .44), vec3f(1.34, 1.38, 1.36), ramp(.22, .78, bands));

  // Rain has drawn dark varnish down the faces that never break, and washed others clean.
  let coat = ramp(.47, .66, drip.b * .55 + cloud.b * .5 + (tone - .5) * .22 - .1 * through) * ramp(.12, .42, height);
  albedo = mix(albedo, vec3f(.07, .052, .046) * (.5 + 1.1 * height), coat * .84);
  let wash = ramp(.6, .8, drip.a * .6 + cloud.g * .45);
  albedo = mix(albedo, DUST * 1.25 * (.5 + height), wash * .35 * (1. - coat));

  let up = vec3f(LIE.x, 1., LIE.y);
  var normal = normalize(base - (along * slope.x + up * slope.y) * mix(1.3, .8, sand));
  let dust = ramp(.66, .9, normal.y + (cloud.r - .5) * .1 + (height - .5) * -.25);
  albedo = mix(albedo, DUST * (.75 + .6 * drip.a), dust * .85); normal = normalize(mix(normal, q.n, dust * .5));
  return Soil(albedo, normal, mix(mix(.92, .74, coat), .96, dust), open * mix(.7, 1., ramp(.0, .35, height)), 0.);
}

// The same beds where no mesh describes them: banks beside the road, and the terraces of the mesas.
fn beds(q: Spot, cloud: vec4f) -> Soil {
  let near = face(q, ROCK, 5.1); let wide = face(q, ROCK, 37.);
  let bed = q.p.y + dot(q.p.xz, LIE * .5) + (cloud.b - .5) * 4.;
  let band = noise2(vec2f(bed * .55, 3.)) * .6 + noise2(vec2f(bed * 2.3, 9.)) * .4;
  let normal = normalize(q.n - near.lift * .8 - wide.lift * .9);
  let ledge = ramp(.66, .88, normal.y + (near.color.a - .5) * .3);
  let albedo = near.color.rgb * mix(vec3f(.42, .34, .3), vec3f(.95, .97, .98), band) * (.55 + .9 * wide.color.a);
  return Soil(mix(albedo, DUST, ledge * .8), normal, .88, near.open * mix(.6, 1., wide.open), 0.);
}

// The red rock is what the road cut open. Out in the country the sun has bleached everything.
fn bleached(albedo: vec3f, u: f32) -> vec3f { return albedo * mix(vec3f(1.), vec3f(1.12, 1.36, 1.6), ramp(16., 80., abs(u))); }

fn soil(q: Spot) -> Soil {
  if (q.bare > .4) { return wall(q); }
  let m = q.p.xz; let steep = 1. - q.n.y;
  let cloud = marks(m / 61., q.px.xz / 61., q.py.xz / 61.);
  let spots = marks(m.yx / 11.3, q.px.zx / 11.3, q.py.zx / 11.3);
  let rock = ramp(.24, .38, steep + (spots.b - .5) * .16);
  if (rock > .98) { var stone = beds(q, cloud); stone.albedo = bleached(stone.albedo, q.u); return stone; }
  let stones = ramp(.35, .75, cloud.a * .6 + spots.a * .5 + steep);
  let sand = look(EARTH, m / 3.1, q.px.xz / 3.1, q.py.xz / 3.1);
  let grit = look(GRAVEL, m / 2.1, q.px.xz / 2.1, q.py.xz / 2.1);
  let k = ramp(.3, .6, stones * (.5 + grit.color.a) - .1);
  var slope = mix(sand.relief.rg, grit.relief.rg, k) * 2. - 1.;
  var shade = mix(luma(sand.color.rgb), luma(grit.color.rgb), k); var open = mix(sand.relief.a, grit.relief.a, k);
  // The heaps at the foot of the walls are broken rock, and sand has only filled the gaps.
  let heap = ramp(.035, .11, steep + (spots.a - .5) * .07) * ramp(16., 11., abs(q.u));
  if (heap > 0.) {
    let rubble = look(GRAVEL, m.yx / 6.1, q.px.zx / 6.1, q.py.zx / 6.1); let there = heap * ramp(.16, .3, rubble.color.a);
    shade = mix(shade, luma(rubble.color.rgb) * 1.15, there); slope = mix(slope, (rubble.relief.gr * 2. - 1.) * 1.7, there);
    open = mix(open * mix(1., .75, heap), rubble.relief.a, there);
  }
  var made = Soil(DUST * (.25 + 3.4 * shade) * (.75 + .5 * spots.b), normalize(q.n - vec3f(slope.x, 0., slope.y) * .8),
    mix(sand.relief.b, grit.relief.b, k), open, 0.);
  if (rock > .02) {
    let stone = beds(q, cloud); let share = ramp(.3, .7, rock + (stone.open - .7) * .5);
    made = Soil(mix(made.albedo, stone.albedo, share), normalize(mix(made.normal, stone.normal, share)),
      mix(made.rough, stone.rough, share), mix(made.open, stone.open, share), 0.);
  }
  made.albedo = bleached(made.albedo * mix(vec3f(1.), vec3f(1.12, .92, .82), heap), q.u);
  return made;
}

fn distant(q: Spot, eye: vec3f, far: f32, grass: f32, s: ptr<function, Surface>, seen: ptr<function, f32>) {
  if (q.bare > .4) {
    // The far wall stands in the sun and warms the shade of this one. damp holds how much of it a point sees.
    let across = normalize(vec3f(-frame.sun.x, .15, -frame.sun.z));
    let warm = THROWN * frame.sun_light.rgb / PI * q.damp * (.3 + 1.1 * max(dot((*s).normal, across), 0.));
    *seen *= ramp(-.03, .1, dot(q.n, frame.sun.xyz));
    (*s).through = (*s).albedo * warm * 2. / max(ambient((*s).normal), vec3f(.02)) * (1. - *seen);
    return;
  }
  // Low scrub on the benches above, and beyond the last bush that was planted.
  let there = ramp(42., 58., abs(q.u)) * ramp(60., 120., far);
  if (there <= 0. || q.n.y < .75) { return; }
  let fine = marks(q.p.xz / 7.1, q.px.xz / 7.1, q.py.xz / 7.1); let clear = ramp(1.2, .4, frame.right.w * far);
  let share = .22; let b = bushes(q.p, q.n, eye, 5.1, share, fine.g); let cover = mix(share * .4, b.cover, clear) * there;
  let leaf = mix(vec3f(.075, .068, .035), vec3f(.15, .13, .07), fine.b);
  *seen *= 1. - .75 * b.shade * clear * there * (1. - cover);
  (*s).albedo = mix((*s).albedo, leaf, cover); (*s).normal = normalize(mix((*s).normal, b.n, cover * clear));
  (*s).through = mix((*s).through, leaf * .6, cover);
}
