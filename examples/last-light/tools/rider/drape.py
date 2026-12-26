"""Hang the clothes on the body in one pose with Blender's cloth solver."""
import time

import bpy
import numpy as np
from mathutils import Vector
from scipy.sparse import coo_matrix, diags
from scipy.spatial import cKDTree

from turns import after, blend, turned, undo

WIND = 3.0

PARENTS = {
    "waist": "pelvis", "ribs": "waist", "chest": "ribs", "neck": "chest", "head": "neck",
    "collar": "chest", "upper": "collar", "shoulder": "collar", "fore": "upper", "elbow": "upper",
    "hand": "fore", "wrist": "fore", "fingers": "hand",
    "thigh": "pelvis", "hip": "pelvis", "shin": "thigh", "knee": "thigh", "foot": "shin", "toes": "foot",
}


def parent_of(name):
    if name in PARENTS:
        return PARENTS[name]
    limb, side = name[:-1], name[-1]
    if side in "LR" and limb in PARENTS:
        up = PARENTS[limb]
        return up if up in ("pelvis", "chest") else up + side
    return None


def between(bones, rest, turns, places, share):
    """A pose on the way from rest: every joint has turned by a share of what it will."""
    index = {name: i for i, name in enumerate(bones)}
    out_turns, out_places = np.tile([0.0, 0, 0, 1], (len(bones), 1)), rest.copy()
    order = sorted((n for n in bones if parent_of(n) or n == "pelvis"), key=lambda n: depth(n))
    for name in order:
        i, up = index[name], parent_of(name)
        if up is None:
            out_turns[i] = blend([0, 0, 0, 1], turns[i], share)
            out_places[i] = rest[i] * (1 - share) + places[i] * share
            continue
        j = index[up]
        own = after(undo(turns[j]), turns[i])
        out_turns[i] = after(out_turns[j], blend([0, 0, 0, 1], own, share))
        out_places[i] = out_places[j] + turned(out_turns[j], rest[i] - rest[j])
    return out_turns, out_places


def depth(name):
    up = parent_of(name)
    return 0 if up is None else 1 + depth(up)


def ring_matrix(count, faces):
    """Each point as the mean of its neighbours."""
    a = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    a = np.concatenate([a, a[:, ::-1]])
    near = coo_matrix((np.ones(len(a)), (a[:, 0], a[:, 1])), shape=(count, count)).tocsr()
    near.data[:] = 1
    return diags(1 / np.maximum(np.asarray(near.sum(axis=1)).ravel(), 1)) @ near


def wear(cloth, body, body_shares, rounds, seam=None):
    """
    Cloth goes with the flesh below it, and hands over from bone to bone more softly than flesh does. `seam` tells how
    near a point is to one that two limbs pull apart, where more cloth shares the pull.
    """
    points, faces = cloth
    _, near = cKDTree(body).query(points, k=4)
    shares = body_shares[near].mean(axis=1)
    ring = ring_matrix(len(points), faces)
    for _ in range(rounds):
        shares = 0.5 * shares + 0.5 * (ring @ shares)
    if seam is not None:
        for _ in range(60):
            shares = shares + 0.5 * seam[:, None] * (ring @ shares - shares)
    return four(shares)


def four(shares):
    """Keep the four greatest shares, in steps of 1/255 as the picture reads them."""
    order = np.argsort(-shares, axis=1)[:, :4]
    top = np.take_along_axis(shares, order, 1)
    whole = np.round(top / top.sum(axis=1, keepdims=True) * 255)
    whole[:, 0] += 255 - whole.sum(axis=1)
    out = np.zeros_like(shares)
    np.put_along_axis(out, order, whole / 255, 1)
    return out


class Stage:
    """A small Blender scene whose things follow lists of places."""

    def __init__(self, frames):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.scene = bpy.context.scene
        self.scene.frame_start, self.scene.frame_end = 1, frames
        self.scene.render.fps = 60
        self.frames = frames

    def thing(self, name, points, faces, path):
        """`path` is a list of (frame, points). The thing moves straight from one to the next."""
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(blender(points).tolist(), [], [[int(i) for i in f if i >= 0] for f in faces])
        thing = bpy.data.objects.new(name, mesh)
        self.scene.collection.objects.link(thing)
        if path:
            thing.shape_key_add(name="Basis")
            for k, (frame, at) in enumerate(path):
                key = thing.shape_key_add(name=f"k{k}", from_mix=False)
                key.data.foreach_set("co", blender(at).ravel())
                for f, value in ((path[k - 1][0] if k else frame, 0), (frame, 1),
                                 (path[k + 1][0] if k + 1 < len(path) else frame, 0)):
                    if f != frame or value == 1:
                        key.value = value
                        key.keyframe_insert("value", frame=f)
            action = mesh.shape_keys.animation_data.action
            for curve in curves(action):
                for point in curve.keyframe_points:
                    point.interpolation = "LINEAR"
        return thing

    def solid(self, thing, thick, friction):
        thing.modifiers.new("solid", "COLLISION")
        thing.collision.thickness_outer = thick
        thing.collision.thickness_inner = 0.02
        thing.collision.cloth_friction = friction
        thing.collision.damping = 0.6
        thing.collision.use_culling = True

    def cloth(self, thing, pins, long=None, **fabric):
        group = thing.vertex_groups.new(name="pins")
        for i in np.nonzero(pins > 0)[0]:
            group.add([int(i)], float(pins[i]), "REPLACE")
        step = thing.modifiers.new("cloth", "CLOTH")
        own, touch = step.settings, step.collision_settings
        own.vertex_group_mass = "pins"
        for name, value in fabric.items():
            setattr(touch if hasattr(touch, name) else own, name, value)
        if long is not None:
            key = thing.shape_key_add(name="long", from_mix=False)
            key.data.foreach_set("co", blender(long).ravel())
            key.value = 0
            own.rest_shape_key = key
        step.point_cache.frame_start, step.point_cache.frame_end = 1, self.frames
        return step

    def wind(self, way, speed):
        """Air that streams past everything. The solver knows no metres a second, so the push is tuned by eye."""
        field = bpy.data.objects.new("wind", None)
        self.scene.collection.objects.link(field)
        field.rotation_euler = Vector((way[0], -way[2], way[1])).to_track_quat("Z", "Y").to_euler()
        with bpy.context.temp_override(object=field, active_object=field, selected_objects=[field]):
            bpy.ops.object.forcefield_toggle()
        field.field.type = "WIND"
        field.field.strength = WIND * (speed / 20) ** 2
        field.field.flow = 0
        field.field.noise = 0

    def run(self, things, watch):
        """Play the scene. Gives the places of each thing, averaged over the frames in `watch`."""
        seen = [[] for _ in things]
        start = time.time()
        for frame in range(1, self.frames + 1):
            self.scene.frame_set(frame)
            if frame % 10 == 0:
                print(f"frame {frame}, {time.time() - start:.0f} s", flush=True)
            if frame not in watch:
                continue
            graph = bpy.context.evaluated_depsgraph_get()
            for thing, all_ in zip(things, seen):
                done = thing.evaluated_get(graph).data
                at = np.empty(len(done.vertices) * 3)
                done.vertices.foreach_get("co", at)
                all_.append(human(at.reshape(-1, 3)))
        return [np.array(all_) for all_ in seen]


def curves(action):
    if hasattr(action, "fcurves"):
        return list(action.fcurves)
    return [c for layer in action.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves]


def blender(p):
    """Blender's Z looks up."""
    p = np.asarray(p, float)
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)


def human(p):
    return np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1)
