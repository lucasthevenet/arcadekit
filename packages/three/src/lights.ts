import * as T from "three"
import type { Vec3 } from "./Three.js"

interface Light {
  readonly color?: number
  /**
   * How bright it is. To switch a lamp off, set this to 0. Then its map is not drawn again and nothing has to be compiled. A new
   * number of lights, or of lights with a shadow, compiles every lit material once.
   */
  readonly intensity?: number
}

/** How a light throws shadows. With `{}` it does so in the usual way. */
export interface Shadow {
  /**
   * Pixels along each side of its map. More of them show finer things and cost more. Defaults to 1024, and to 512 for a
   * point light, which has six maps. A wide `softness` halves that default until its edge has no grain.
   */
  readonly mapSize?: number
  /**
   * How wide the edge of a shadow is, in units of the world. It is never narrower than one pixel of the map. Defaults to
   * three of them. The edge of a lamp gets wider with the distance, and this is its width at the `reach`.
   */
  readonly softness?: number
  /**
   * How far a surface is held out of its own shadow, as a multiple of what the pixels of the map and the `softness` call
   * for. Defaults to 1. Lower it where something thin or low throws no shadow. Below 0.5 things begin to darken themselves.
   */
  readonly bias?: number
}

/** How a sun throws shadows. */
export interface SunShadow extends Shadow {
  /**
   * How far around the node of the light there are shadows for sure, in units of the world. On the ground they go on a bit
   * further, most of all under a low sun, and end in a hard line. The map covers twice this far, so a small reach shows
   * fine things, and a large one needs a larger `mapSize`.
   */
  readonly reach: number
}

export interface AmbientLight extends Light {}

export interface DirectionalLight extends Light {
  /**
   * The direction in which the sun stands, such as `[1, 3, 2]`. Only the direction counts, and it is that of the world,
   * whatever carries the node.
   */
  readonly from: Vec3
  /**
   * Lets it throw shadows, around its node. They go along when the node does, in whole pixels of the map, so they do not
   * crawl.
   */
  readonly shadow?: SunShadow | undefined
}

/** A lamp stands at a place. */
interface Placed extends Light {
  readonly position?: Vec3
}
/** Without a shadow a lamp may shine without an end. */
type Reaching = {
  /** How far it shines, in units of the world. It fades on the way and is dark there. Without it, it only gets weaker. */
  readonly reach?: number | undefined
  readonly shadow?: undefined
} | {
  readonly reach: number
  /** Lets it throw shadows, as far as it shines. A spot light draws one map for that, and a point light six. */
  readonly shadow?: Shadow | undefined
}

export type PointLight = Placed & Reaching

export type SpotLight = Placed & Reaching & {
  readonly rotation?: Vec3
  /** Unit quaternion in XYZW order. Supply either quaternion or Euler rotation. */
  readonly quaternion?: readonly [x: number, y: number, z: number, w: number]
  /** A point of the world to shine at, as for a camera. Otherwise it shines along -z of its node. */
  readonly lookAt?: Vec3
  /**
   * From the middle of its cone to the edge, in radians, below a quarter turn. Defaults to 0.5, where the cone is about as
   * wide as it is long.
   */
  readonly angle?: number
  /** The share of the cone that fades out towards its edge, from 0 to 1. Defaults to 0.3. */
  readonly penumbra?: number
}

export type Lit =
  | { readonly _tag: "Ambient"; readonly props: AmbientLight }
  | { readonly _tag: "Directional"; readonly props: DirectionalLight }
  | { readonly _tag: "Point"; readonly props: PointLight }
  | { readonly _tag: "Spot"; readonly props: SpotLight }

function positive(name: string, value: number) {
  if (!(value > 0 && value < Infinity)) throw new RangeError(`The ${name} of a light has to be above 0, and this one is ${value}`)
  return value
}
function atLeast0(name: string, value: number) {
  if (!(value >= 0 && value < Infinity)) throw new RangeError(`The ${name} of a shadow cannot be below 0, and this one is ${value}`)
  return value
}

/** How far the map of a sun goes from its middle, towards the sun and away from it, in times its reach. */
const above = 4, below = 2
/** How near to a lamp its map begins, as a share of its reach. */
const near = 1 / 500
/** Three takes 5 samples for an edge. One that reaches over more pixels than this to each side shows grain. */
const smooth = 4

/** For the camera of a shadow, how far things are held back in its map, in pixels along their slope. */
const slopes = new WeakMap<T.Camera, number>()

/**
 * Lets a mesh throw shadows from the lights here. Its map holds both sides of the mesh, as three keeps only the far ones,
 * which lets light in at the foot of a ball. What keeps the mesh out of its own shadow is that the card holds a slope back
 * by what it rises within the reach of a sample. That needs no normals, and it does not matter which side the light is on.
 */
export function throws<M extends T.Mesh>(mesh: M): M {
  mesh.onBeforeShadow = (_renderer, _object, _camera, light, _geometry, depth) => {
    const slope = slopes.get(light)
    if (slope === undefined) return
    Object.assign(depth, { side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: slope })
  }
  // All meshes share this material, and one of a game or a light of its own keeps what three does.
  mesh.onAfterShadow = (_renderer, _object, _camera, _light, _geometry, depth) => { depth.polygonOffset = false }
  return mesh
}

/**
 * The camera of a point light. Three compares a sample with how far the lit point is from the light, and not with the
 * surface, so also a flat one has to be held back. Its map holds all things further away, by a share of their distance.
 */
class Bulb extends T.PerspectiveCamera {
  back?: number

  override updateProjectionMatrix() {
    super.updateProjectionMatrix()
    // Depth is a + b / distance, and this is b.
    this.projectionMatrix.elements[14]! /= 1 + (this.back ?? 0)
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert()
  }
}

/** A sun that shines the same way wherever its node is, and whose map moves with the node in whole pixels. */
class Sun extends T.DirectionalLight {
  private readonly z = new T.Vector3(0, 1, 0)
  private reach = 1

  constructor() {
    super()
    // Three puts a new one a unit above its node.
    this.position.set(0, 0, 0)
  }

  set({ from, shadow }: DirectionalLight) {
    const long = Math.hypot(...from), { camera } = this.shadow
    if (!(long > 0 && long < Infinity)) throw new RangeError(`A sun shines from a direction, and this one is ${from.join(", ")}`)
    this.z.set(...from).divideScalar(long)
    // Which way is up on the map. With one along the light there would be none.
    camera.up.set(0, Math.abs(this.z.y) > 0.99 ? 0 : 1, Math.abs(this.z.y) > 0.99 ? 1 : 0)
    if (!shadow) return
    const reach = this.reach = positive("reach", shadow.reach)
    Object.assign(camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0, far: (above + below) * reach })
    camera.updateProjectionMatrix()
  }

  override updateMatrixWorld(force?: boolean) {
    // What it writes below is not where the node is, so that has to be asked each time.
    this.matrixWorldNeedsUpdate = true
    super.updateMatrixWorld(force)
    const { z, reach } = this, x = new T.Vector3().crossVectors(this.shadow.camera.up, z).normalize(), y = new T.Vector3().crossVectors(z, x)
    const node = new T.Vector3().setFromMatrixPosition(this.matrixWorld), middle = new T.Vector3()
    const step = 2 * reach / this.shadow.mapSize.x
    for (const axis of [x, y, z]) middle.addScaledVector(axis, Math.round(node.dot(axis) / step) * step)
    this.target.matrixWorld.setPosition(middle)
    this.matrixWorld.setPosition(middle.addScaledVector(z, above * reach))
  }
}

/** A spot light that shines along -z of its node, or at a point of the world. */
class Spot extends T.SpotLight {
  lookAtPoint: Vec3 | undefined

  override updateMatrixWorld(force?: boolean) {
    super.updateMatrixWorld(force)
    const from = new T.Vector3().setFromMatrixPosition(this.matrixWorld), to = this.target.matrixWorld
    if (this.lookAtPoint) to.setPosition(...this.lookAtPoint)
    if (!this.lookAtPoint || from.distanceToSquared(new T.Vector3().setFromMatrixPosition(to)) === 0) {
      to.setPosition(from.sub(new T.Vector3().setFromMatrixColumn(this.matrixWorld, 2).normalize()))
    }
  }
}

/**
 * Hands the shadow of a light to three. `width` is how much of the world its map shows from one side to the other, where
 * that is most, and `radii` what three calls a radius of one pixel.
 */
function shadows(light: T.DirectionalLight | T.SpotLight | T.PointLight, usual: number, radii: number) {
  const { shadow } = light, camera: T.OrthographicCamera | T.PerspectiveCamera = shadow.camera
  let asked: number | undefined
  return (props: Shadow | undefined, width: number) => {
    light.castShadow = props !== undefined
    const softness = props?.softness === undefined ? undefined : atLeast0("softness", props.softness)
    /** How far an edge reaches to each side, in pixels. One pixel of its width comes from the card. */
    const radius = (size: number) => softness === undefined ? 1 : Math.max(0, (softness * size / width - 1) / 2)
    let size = props?.mapSize ?? usual
    if (!Number.isSafeInteger(size) || size < 1) throw new RangeError(`The mapSize of a shadow is a whole number of pixels, and this one is ${size}`)
    if (props?.mapSize === undefined) while (radius(size) > smooth && size > 16) size /= 2
    const wanted = props && size
    if (wanted !== asked) {
      asked = wanted
      shadow.map?.dispose()
      shadow.map = null
      shadow.mapSize.set(size, size)
    }
    if (!props) return
    // Three may have made the map smaller than that, if the card cannot do it.
    const pixels = shadow.mapSize.x
    shadow.radius = radius(pixels) * radii
    // A sample lies up to `radius` pixels aside, and it reads pixels whose middle is up to a diagonal further. The card
    // takes the steeper of the two directions of the map as the slope, which can be a diagonal short.
    const bias = atLeast0("bias", props.bias ?? 1), slope = bias * Math.SQRT2 * (shadow.radius + Math.SQRT2)
    slopes.set(camera, slope)
    // One pixel more for what rounding does to a surface without a slope. The depth of a lamp is not even, so for a lamp that
    // is where it ends.
    const { near, far } = camera
    shadow.bias = -bias * width / pixels * (camera instanceof T.OrthographicCamera ? 1 : near / far) / (far - near)
    if (camera instanceof Bulb) {
      shadow.bias = 0
      camera.back = 2 * slope / pixels
      camera.updateProjectionMatrix()
    }
    // Nothing is seen of the shadow of a light that is off, so its map can wait. The first one is drawn, so that nothing has
    // to be compiled when the light goes on.
    shadow.autoUpdate = light.intensity > 0
    if (!shadow.map) shadow.needsUpdate = true
  }
}

/** A light of three, and what brings it to the props of its node. Where it stands is up to the renderer. */
export function lightOf(kind: Lit["_tag"]): { readonly light: T.Light; readonly update: (node: Lit) => void } {
  const shine = (light: T.Light, { color = 0xffffff, intensity = 1 }: Light) => {
    light.color.setHex(color)
    light.intensity = intensity
  }
  const lamp = (light: T.PointLight | T.SpotLight, { reach, shadow }: PointLight | SpotLight) => {
    // Three takes 0 for a light without an end.
    light.distance = reach === undefined && !shadow ? 0 : positive("reach", reach ?? NaN)
    if (!shadow) return
    const { camera } = light.shadow
    camera.near = light.distance * near
    camera.far = light.distance
    camera.updateProjectionMatrix()
  }
  switch (kind) {
    case "Ambient": {
      const light = new T.AmbientLight()
      return { light, update: node => { if (node._tag === kind) shine(light, node.props) } }
    }
    case "Directional": {
      const light = new Sun(), cast = shadows(light, 1024, 1)
      return { light, update(node) {
        if (node._tag !== kind) return
        shine(light, node.props)
        light.set(node.props)
        cast(node.props.shadow, 2 * (node.props.shadow?.reach ?? 1))
      } }
    }
    case "Point": {
      // Its radius is an angle, and a pixel of a cube is twice that wide.
      const light = new T.PointLight()
      light.shadow.camera = new Bulb(90)
      const cast = shadows(light, 512, 2)
      return { light, update(node) {
        if (node._tag !== kind) return
        shine(light, node.props)
        lamp(light, node.props)
        cast(node.props.shadow, 2 * light.distance)
      } }
    }
    case "Spot": {
      const light = new Spot(), cast = shadows(light, 1024, 1)
      return { light, update(node) {
        if (node._tag !== kind) return
        const { angle = 0.5, penumbra = 0.3, lookAt, shadow } = node.props
        if (!(angle > 0 && angle < Math.PI / 2)) throw new RangeError(`The angle of a spot light is above 0 and below a quarter turn, and this one is ${angle}`)
        if (!(penumbra >= 0 && penumbra <= 1)) throw new RangeError(`The penumbra of a spot light is from 0 to 1, and this one is ${penumbra}`)
        shine(light, node.props)
        lamp(light, node.props)
        Object.assign(light, { angle, penumbra, lookAtPoint: lookAt })
        cast(shadow, 2 * light.distance * Math.tan(angle))
      } }
    }
    default: {
      const never: never = kind
      throw new TypeError(`Unknown light ${String(never)}`)
    }
  }
}
