import type { Three } from "@arcadekit/three"
import * as T from "three"

const span = 8
const tip = 6
const samples = 32

// A closed display circuit above the mesas, clear of the tower clusters.
// Its first waypoint is the low pass just after the starting signal.
const circuit = new T.CatmullRomCurve3(
  [
    new T.Vector3(-68, 112, -400),
    new T.Vector3(155, 116, -480),
    new T.Vector3(392, 196, -350),
    new T.Vector3(790, 150, -425),
    new T.Vector3(1000, 133, -80),
    new T.Vector3(972, 158, 310),
    new T.Vector3(608, 147, 442),
    new T.Vector3(280, 140, 406),
    new T.Vector3(-150, 136, 372),
    new T.Vector3(-410, 163, 90),
    new T.Vector3(-370, 200, -240),
    new T.Vector3(-280, 226, -475)
  ],
  true
)
const lap = circuit.getLength()

// A sharp delta silhouette, canted fins and a pair of hot exhausts.
// The underside faces the camera for most of the flypast.
function interceptor() {
  const points: number[] = [],
    colors: number[] = []
  const navy = 0x0b1528,
    pearl = 0xeee6cf,
    gold = 0xffb333
  function face(paint: number, ...corners: T.Vector3Tuple[]) {
    const color = new T.Color(paint)
    if (paint === 0x68faff) color.multiplyScalar(4)
    for (let i = 2; i < corners.length; i++) {
      for (const p of [corners[0]!, corners[i - 1]!, corners[i]!]) {
        points.push(...p)
        colors.push(color.r, color.g, color.b, 1)
      }
    }
  }
  const nose: T.Vector3Tuple = [0, 0, -11]
  for (const s of [-1, 1]) {
    const wing: T.Vector3Tuple = [s * span, 0, tip]
    const tail: T.Vector3Tuple = [1.6 * s, -0.2, 6.8]
    const root: T.Vector3Tuple = [s * 1.5, 0, -2]
    face(pearl, nose, root, [0, 1.3, -1])
    face(navy, nose, root, [0, -1, -1])
    face(0x1e475c, [0, 1, -6], [0, 2, -2], root, nose)
    face(navy, root, [0, 1.3, -1], [0, 1.1, 7], tail)
    face(navy, root, [0, -1, -1], [0, -1, 7], tail)
    const edge: T.Vector3Tuple = [s * 1.4, -0.3, -3]
    face(navy, edge, wing, [s * span, 0, 7.6], tail, [s, 0, 5])
    face(pearl, [s, 0, -6], wing, edge)
    face(gold, [s * 4, -0.15, 1], [s * 6, -0.15, 4.2], [s * 5, -0.15, 4.5])
    face(pearl, [s * 1.3, 0, 1.8], [s * 2.6, 3.7, 5.8], [s * 2.8, 3.7, 7.4], tail)
    face(0x68faff, [s * 1.5, -0.45, 6.9], [0, 0, 9.8], [s * 1.4, 0.65, 6.9], [s * 0.2, 0, 6.9])
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3))
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 4))
  return geometry
}

// Each trail is a ribbon with a warm centre and soft edges. Alpha and
// topology are constant, only the samples of the flight path move.
function vapor() {
  const geometry = new T.BufferGeometry()
  const colors: number[] = [],
    indices: number[] = []
  for (let i = 0; i <= samples; i++) {
    const age = i / samples
    for (let wing = 0; wing < 6; wing++) {
      const a = colors.length / 4
      const fade = (1 - age) ** 1.6
      colors.push(1.5, 1, 0.65, 0, 2.5, 2.4, 2.3, fade, 1.5, 1, 0.65, 0)
      if (i) for (const b of [a, a + 1]) indices.push(b - 18, b, b + 1, b + 1, b - 17, b - 18)
    }
  }
  geometry.setIndex(indices)
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 4))
  const positions = new T.Float32BufferAttribute((colors.length / 4) * 3, 3)
  geometry.setAttribute("position", positions.setUsage(T.DynamicDrawUsage))
  geometry.boundingSphere = new T.Sphere(new T.Vector3(350, 150, 0), 1050)
  return { geometry, positions }
}

export function flyover() {
  const hull = interceptor(),
    trails = vapor()
  // High above the canyon the air is clear. Fade the flight out gently
  // before it reaches the painted horizon instead of using ground fog.
  const paint = new T.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    side: T.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec4 ink;
      void main() {
        vec4 point = vec4(position, 1.);
        #ifdef USE_INSTANCING
          point = instanceMatrix * point;
        #endif
        vec4 view = modelViewMatrix * point;
        ink = vec4(color.rgb, color.a * (1. - smoothstep(410., 940., length(view.xyz))));
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 ink;
      void main() {
        if (ink.a <= 0.) discard;
        gl_FragColor = ink;
        #include <colorspace_fragment>
      }`
  })
  paint.forceSinglePass = true
  const haze = paint.clone()
  haze.forceSinglePass = true
  haze.depthWrite = false

  const up = new T.Vector3(0, 1, 0)
  const centre = new T.Vector3(),
    direction = new T.Vector3(),
    tipPosition = new T.Vector3()
  const pose = new T.Matrix4(),
    roll = new T.Matrix4()
  const formation = [new T.Matrix4(), new T.Matrix4(), new T.Matrix4()]

  // Reconstruct each earlier pose by distance, so the vapour stays on the
  // wingtips during a bank, even after a pause or a change in frame rate.
  function sample(distance: number) {
    const phase = T.MathUtils.euclideanModulo(distance, lap) / lap
    circuit.getPointAt(phase, centre)
    circuit.getTangentAt(phase, direction)
    const bank = 0.58 + 0.35 * Math.cos(phase * 8 * Math.PI)
    pose.lookAt(centre, direction.add(centre), up).multiply(roll.makeRotationZ(-bank)).setPosition(centre)
  }
  function draw(h: Three.Painting, time: number): Three.Node[] {
    let vertex = 0
    for (let i = 0; i <= samples; i++) {
      const d = (time - 0.8) * 118 - i * 6
      const width = 0.87 + (2.8 * i) / samples
      for (let j = 0; j < 3; j++) {
        if (j < 2) sample(d - (j === 0 ? 0 : 28))
        const offset = j === 0 ? 0 : j === 1 ? -21 : 21
        if (!i) formation[j]!.makeTranslation(offset, 0, 0).premultiply(pose)
        for (const side of [-1, 1]) {
          tipPosition.set(offset + side * span, 0, tip).applyMatrix4(pose)
          for (let row = -1; row <= 1; row++) {
            trails.positions.setXYZ(vertex++, tipPosition.x, tipPosition.y + width * row, tipPosition.z)
          }
        }
      }
    }
    trails.positions.needsUpdate = true
    return [
      h.instances("display-jets", hull, paint, 3, (matrix, i) => matrix.copy(formation[i]!)),
      h.mesh("contrails", trails.geometry, haze)
    ]
  }
  return {
    draw,
    dispose() {
      for (const resource of [hull, trails.geometry, paint, haze]) resource.dispose()
    }
  }
}
