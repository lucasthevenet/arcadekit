"""Shoes, gloves, helmet and everything else on the rider that is not cloth. Our own shapes, around the resting body."""
import bpy
import numpy as np
from scipy.interpolate import splev, splprep
from scipy.spatial import cKDTree

from cut import largest
from mesh import Surface, clip, join, normals, skin, smoothstep
from turns import unit


def grid(rows, closed=False):
    """A sheet of points as rows x columns. It faces the way of rows x columns."""
    rows = np.asarray(rows, float)
    height, width = rows.shape[:2]
    index = np.arange(height * width).reshape(height, width)
    if closed:
        index = np.concatenate([index, index[:, :1]], 1)
    a, b, c, d = index[:-1, :-1], index[1:, :-1], index[1:, 1:], index[:-1, 1:]
    faces = np.concatenate([np.stack([a, b, d], -1).reshape(-1, 3), np.stack([d, b, c], -1).reshape(-1, 3)])
    return rows.reshape(-1, 3), faces


def together(*pieces):
    points, faces, first = [], [], 0
    for v, f in pieces:
        points.append(v)
        faces.append(f + first)
        first += len(v)
    return np.concatenate(points), np.concatenate(faces)


# ---- a flat skate shoe around the right foot
# Stations from the heel to the toe: z, the inner and the outer edge of the sole.
LAST = np.array([
    [0.0865, 0.112, 0.112], [0.084, 0.0965, 0.1265], [0.076, 0.0835, 0.139], [0.06, 0.0755, 0.147],
    [0.03, 0.0715, 0.1505], [-0.01, 0.0705, 0.1535], [-0.05, 0.068, 0.1605], [-0.09, 0.0635, 0.168],
    [-0.13, 0.0605, 0.1725], [-0.165, 0.0635, 0.1695], [-0.192, 0.0735, 0.1595], [-0.209, 0.0885, 0.1445],
    [-0.2165, 0.1, 0.133], [-0.2195, 0.1165, 0.1165],
])
SOLE_TOP = 0.031


def plan():
    """The outline of the sole seen from above, as a closed line."""
    loop = np.concatenate([LAST[:, [2, 0]], LAST[::-1][1:-1][:, [1, 0]]])
    loop = np.concatenate([loop, loop[:1]])
    line, _ = splprep(loop.T, s=2e-6, per=1)
    return np.array(splev(np.linspace(0, 1, 121)[:-1], line)).T


def plan_distance(line):
    dense = np.concatenate([line + (np.roll(line, -1, 0) - line) * t for t in np.linspace(0, 1, 8)[:-1]])
    way = np.roll(dense, -5, 0) - np.roll(dense, 5, 0)
    out = unit(np.stack([way[:, 1], -way[:, 0]], 1))
    if (out * (dense - dense.mean(0))).sum() < 0:
        out = -out
    tree = cKDTree(dense)

    def field(p):
        far, near = tree.query(p)
        return np.where(((p - dense[near]) * out[near]).sum(1) < 0, -far, far)

    return field


def shoe(foot):
    """`foot` is the distance to the naked foot. Gives the sole and the upper as one skin, and tongue and laces."""
    edge = plan_distance(plan())

    def upper(p):
        x, y, z = p.T
        side = edge(np.stack([x, z], 1))
        # A round toe box, then the foot itself under padded cloth.
        roof = np.interp(z, [-0.225, -0.205, -0.17, -0.12, -0.08, -0.04, 0.0], [0.04, 0.056, 0.067, 0.077, 0.094, 0.115, 0.15])
        box = np.maximum(side + 0.003 + 0.55 * np.maximum(0, y - 0.03) ** 1.25 * 3.2, (y - roof) * 0.8)
        box = np.where(box > -0.02, box, -0.02) + 0.004
        ankle = foot(p) - 0.008
        return join(np.maximum(box, side + 0.002), np.maximum(ankle, side + 0.002 - 0.35 * np.maximum(0, y - 0.034)), 0.012)

    def opening(p):
        # Low under the ankles, higher at the heel and at the tongue.
        y, z = p[:, 1], p[:, 2]
        top = np.interp(z, [-0.075, -0.045, -0.01, 0.03, 0.06, 0.09], [0.15, 0.112, 0.094, 0.0925, 0.101, 0.106])
        return y - top

    def sole(p):
        x, y, z = p.T
        side = edge(np.stack([x, z], 1)) - 0.0015
        spring = 0.006 * smoothstep(-0.13, -0.215, z) + 0.002 * smoothstep(0.05, 0.085, z)
        high = np.abs(y - (SOLE_TOP + spring) / 2 - 0.0008) - (SOLE_TOP - spring) / 2 + 0.0008
        q = np.stack([side + 0.004, high + 0.004], 1)
        return np.minimum(q.max(1), 0) + np.linalg.norm(np.maximum(q, 0), axis=1) - 0.004

    def body(p):
        # The welt: a fine groove between the rubber and the cloth.
        return np.minimum(np.maximum(upper(p), 0.02 - p[:, 1]), sole(p))

    low, high = [0.045, -0.006, -0.235], [0.185, 0.17, 0.1]
    v, f = skin(body, low, high, 0.0042)
    v, f = clip(v, f, -opening(v))
    v, f = largest(v, f)
    v = settle(v, body, 3)
    ground = Surface(v, f)
    return (v, f), laces(ground), tongue(foot)


def settle(v, field, rounds, step=1e-3):
    """Pull points onto the zero line of a field."""
    for _ in range(rounds):
        d = field(v)
        slope = np.stack([field(v + axis * step) - field(v - axis * step) for axis in np.eye(3)], 1) / (2 * step)
        size = np.maximum((slope**2).sum(1), 0.25)
        v = v - (np.clip(d, -0.002, 0.002) / size)[:, None] * slope
    return v


def tongue(foot):
    rows = []
    for t in np.linspace(0, 1, 9):
        z = -0.118 + 0.074 * t
        row = []
        for a in np.linspace(-1, 1, 9):
            x = 0.114 + a * (0.021 + 0.006 * t)
            ys = np.linspace(0.2, 0.04, 200)
            q = np.stack([np.full(200, x), ys, np.full(200, z)], 1)
            hit = np.argmax(foot(q) < 0.0085 + 0.002 * (1 - a * a))
            y0 = ys[hit]
            row.append([x, y0, z])
        rows.append(row)
    rows = np.array(rows)
    # Its end stands up in front of the shin.
    for up, back in ((0.014, 0.004), (0.026, 0.009)):
        rows = np.concatenate([rows, rows[8:9] + [0, up, back]])
    return grid(rows)


def laces(ground):
    pieces = []
    for i in range(6):
        z = -0.112 + 0.0135 * i
        half = 0.0215 + 0.0012 * i
        x = np.linspace(-half, half, 9)
        tip = 0.0035 if i % 2 else -0.0035
        start = np.stack([0.114 + x, np.full(9, 0.16), z + tip * x / half], 1)
        down = np.linspace(0, 0.13, 131)
        line = []
        for p in start:
            way = p + down[:, None] * [0, -1, 0.15]
            near, _ = ground.nearest(way)
            far = np.linalg.norm(near - way, axis=1)
            line.append(way[np.argmax(far < 0.0022)] if (far < 0.0022).any() else way[np.argmin(far)])
        line = np.array(line)
        line[1:-1] = (line[:-2] + 2 * line[1:-1] + line[2:]) / 4 + [0, 0.0012, 0]
        line[[0, -1]] -= [0, 0.002, 0]
        pieces.append(cord(line, 0.0036, 0.0016))
    return together(*pieces)


def cord(line, wide, thick, sides=6, up=(0, 1, 0)):
    """A flat cord along a line of points."""
    way = unit(np.gradient(line, axis=0))
    across = unit(np.cross(way, np.asarray(up, float)))
    top = np.cross(across, way)
    turn = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    rows = [[p + a * np.cos(t) * wide + b * np.sin(t) * thick for t in turn] for p, a, b in zip(line, across, top)]
    v, f = grid(rows, closed=True)
    out = normals(v, f)
    middle = np.repeat(line, sides, axis=0)
    return (v, f) if ((v - middle) * out).sum() > 0 else (v, f[:, ::-1])


def thin(points, faces, count):
    """Fewer triangles for the same shape, by Blender's quadric collapse."""
    mesh = bpy.data.meshes.new("thin")
    mesh.from_pydata(points.tolist(), [], faces.tolist())
    thing = bpy.data.objects.new("thin", mesh)
    bpy.context.scene.collection.objects.link(thing)
    step = thing.modifiers.new("thin", "DECIMATE")
    step.ratio = min(1, count / len(faces))
    step.use_collapse_triangulate = True
    done = thing.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    v = np.empty(len(done.vertices) * 3)
    done.vertices.foreach_get("co", v)
    f = np.array([list(p.vertices) for p in done.polygons])
    bpy.data.objects.remove(thing)
    return v.reshape(-1, 3), f


# ---- small helpers for hard things
def crease(points, faces, degrees=42):
    """Give each side of a sharp edge its own points, so that every point has one smooth normal."""
    a, b, c = (points[faces[:, i]] for i in range(3))
    facing = unit(np.cross(b - a, c - a) + 1e-15)
    limit = np.cos(np.radians(degrees))
    fan = [[] for _ in points]
    for i, face in enumerate(faces):
        for k, v in enumerate(face):
            fan[v].append((i, k))
    out, made = [], faces.copy()
    for v, corners in enumerate(fan):
        groups = []
        for i, k in corners:
            for group in groups:
                if any(facing[i] @ facing[j] > limit and set(faces[i]) & set(faces[j]) - {v} for j, _ in group):
                    group.append((i, k))
                    break
            else:
                groups.append([(i, k)])
        # Two groups that only the last faces join are one.
        k = 0
        while k < len(groups):
            touching = next((h for h in range(k) if any(
                facing[i] @ facing[j] > limit and set(faces[i]) & set(faces[j]) - {v}
                for i, _ in groups[h] for j, _ in groups[k])), None)
            if touching is None:
                k += 1
            else:
                groups[touching] += groups.pop(k)
                k = 0
        for group in groups:
            for i, corner in group:
                made[i, corner] = len(out)
            out.append(points[v])
    return np.array(out), made


def lathe(profile, center, axis, sides):
    """Turn [radius, along] around an axis."""
    axis = unit(axis)
    first = unit(np.cross(axis, [0.3, 1, 0.2]))
    second = np.cross(axis, first)
    turn = np.linspace(0, 2 * np.pi, sides, endpoint=False)
    rows = [[center + axis * h + (first * np.cos(t) + second * np.sin(t)) * r for t in turn] for r, h in profile]
    v, f = grid(rows, closed=True)
    middle = np.repeat([center + axis * h for _, h in profile], sides, axis=0)
    score = ((v - middle) * normals(v, f)).sum()
    return (v, f) if score > 0 else (v, f[:, ::-1])


def flipped(piece):
    v, f = piece
    return v * [-1, 1, 1], f[:, ::-1]


# ---- the head
HEAD = np.array([0, 1.704, -0.054])
SHELL = np.array([0.107, 0.127, 0.131])


def shell_at(turn, height, grow=0.0):
    """A point of the helmet: `turn` from the front to the right in radians, `height` in metres above the road."""
    up = (height - HEAD[1]) / (SHELL[1] + grow)
    wide = np.where(up > 0, np.sqrt(np.maximum(0, 1 - np.abs(np.minimum(up, 1)) ** 2.15)), 1 - 0.16 * (up / 0.8) ** 2)
    s, c = np.sin(turn), np.cos(turn)
    # A little squarer than an ellipse, and longest behind the crown.
    round_ = (np.abs(s) ** 2.25 + np.abs(c) ** 2.25) ** (-1 / 2.25)
    x = (SHELL[0] + grow) * wide * round_ * s
    z = -(SHELL[2] + grow) * wide * round_ * c
    return np.stack([x, np.broadcast_to(height, x.shape), HEAD[2] + z], -1)


def rim_height(turn):
    """The lower edge: over the brows, down in front of the ears and level around the neck."""
    a = np.abs(turn)
    return 1.745 - 0.113 * smoothstep(0.66, 1.44, a) - 0.012 * smoothstep(1.9, 3.1, a)


def helmet():
    turns = np.linspace(-np.pi, np.pi, 56, endpoint=False)
    edge = rim_height(turns)
    rows = []
    for t in np.linspace(0.045, 1, 15):
        # Even steps along the curve of the shell, whatever its length.
        low = np.arcsin(np.clip((edge - HEAD[1]) / 0.16, -1, 1))
        rise = np.pi / 2 - t * (np.pi / 2 - low)
        height = np.where(rise > 0, HEAD[1] + SHELL[1] * np.sin(np.maximum(rise, 0)) ** (2 / 2.15),
                          HEAD[1] + 0.16 * np.sin(np.minimum(rise, 0)))
        height = np.where(t == 1, edge, height)
        rows.append(shell_at(turns, height))
    rim = [(0.0035, -0.003), (0.004, -0.0075), (0.0, -0.0105), (-0.007, -0.0095)]
    lining = [shell_at(turns, edge + drop, grow) for grow, drop in rim]
    # Pads fill the room beside the cheeks, and are thin over the brow and at the back.
    pad = 1 + 1.3 * smoothstep(0.5, 1.1, np.abs(turns)) * (1 - smoothstep(1.9, 2.5, np.abs(turns)))
    for grow, drop in ((-0.0095, -0.006), (-0.0125, 0.002), (-0.0125, 0.03)):
        inner = shell_at(turns, edge + drop)
        inner[:, [0, 2]] += (shell_at(turns, edge + drop, grow) - inner)[:, [0, 2]] * pad[:, None]
        lining.append(inner)
    v, f = grid(np.array(rows + lining), closed=True)
    top = len(v)
    crown = np.array([[i, (i + 1) % 56, top] for i in range(56)])
    v = np.concatenate([v, [[0, HEAD[1] + SHELL[1], HEAD[2]]]])
    f = np.concatenate([f, crown])
    if ((v - HEAD) * normals(v, f))[:300].sum() < 0:
        f = f[:, ::-1]
    return v, f


def glasses():
    """Sunglasses that wrap around the face: one lens with a notch for the nose, and two arms that end in the helmet."""
    turns = np.linspace(-1.36, 1.36, 45)
    s, c = np.sin(turns), np.cos(turns)
    x, z = 0.081 * np.sign(s) * np.abs(s) ** 0.8, -0.06 - 0.104 * c**0.8
    out = unit(np.stack([s / 0.081, np.zeros_like(s), -c / 0.104], 1))
    side = smoothstep(0.045, 0.08, np.abs(x))
    top = 1.709 - 0.004 * side
    low = 1.663 + 0.029 * np.exp(-((x / 0.0125) ** 2)) + 0.026 * side
    rows = []
    for t in np.linspace(0, 1, 9):
        y = top * (1 - t) + low * t
        # The lens leans in towards the cheeks and is round from top to bottom.
        rows.append(np.stack([x, y, z + 0.16 * (1.709 - y)], 1) + out * 0.0025 * np.sin(np.pi * t))
    front = np.array(rows)
    lens = grid(np.concatenate([front, front[::-1] - out * 0.002, front[:1]]))
    arms = []
    for end in (0, -1):
        side = np.sign(x[end])
        line = np.array([[x[end], 1.698, z[end] - 0.004], [0.0835 * side, 1.698, -0.07], [0.086 * side, 1.7, -0.045],
                         [0.087 * side, 1.702, -0.015]])
        arms.append(cord(line, 0.0052, 0.0016, up=(1, 0, 0)))
    return together(outward(lens, HEAD), *arms)


def outward(piece, center):
    v, f = piece
    return (v, f) if ((v - center) * normals(v, f)).sum() > 0 else (v, f[:, ::-1])


def straps(head):
    """Webbing from the helmet to a buckle under the jaw, close to the skin."""
    def along(points, count):
        line, _ = splprep(np.array(points).T, s=0, k=min(3, len(points) - 1))
        p = np.array(splev(np.linspace(0, 1, count), line)).T
        near, face = head.nearest(p)
        a, b, c = head.corners[face, 0], head.corners[face, 1], head.corners[face, 2]
        out = unit(np.cross(b - a, c - a))
        return near + out * 0.0008, out

    pieces = []
    joint = [0.066, 1.596, -0.077]
    for points, count in (([[0.09, 1.7, -0.12], [0.078, 1.65, -0.1], joint], 9),
                          ([[0.085, 1.64, -0.02], [0.075, 1.612, -0.05], joint], 7),
                          ([joint, [0.045, 1.572, -0.1], [0.02, 1.565, -0.125], [0, 1.564, -0.13]], 9)):
        line, out = along(points, count)
        way = unit(np.gradient(line, axis=0))
        across = unit(np.cross(way, out))
        rows = [[p - a * 0.0085, p - a * 0.0085 + n * 0.0016, p + a * 0.0085 + n * 0.0016, p + a * 0.0085]
                for p, a, n in zip(line, across, out)]
        v, f = grid(rows)
        score = (normals(v, f) * np.repeat(out, 4, axis=0)).sum()
        pieces.append((v, f if score > 0 else f[:, ::-1]))
    one = together(*pieces)
    return together(one, flipped(one))


# ---- hands
def puck(wrist, along, palm):
    """A disc of hard plastic on the heel of the hand, to slide on."""
    center = wrist + along * 0.056 + palm * 0.0235
    r = 0.034
    profile = [(r * 0.96, 0), (r, 0.002), (r, 0.0085), (r * 0.94, 0.0115), (r * 0.5, 0.0125), (0.0004, 0.0128)]
    return lathe(profile, center, palm, 26)


# ---- the board. It points along -Z and stands on the road at y = 0.
DECK, AXLE, TRACK, WHEEL = 0.112, 0.335, 0.108, 0.036
HALF = 0.485


def edge_of(z):
    t = np.minimum(1, np.abs(z) / HALF)
    return 0.121 * (1 - 0.1 * np.maximum(0, t - 0.35)) * np.sqrt(np.maximum(0, 1 - t**3.6))


def dish(x, z):
    """The deck cups the feet: its rails stand a little higher than its middle, and its ends lift."""
    return 0.007 * (x / 0.12) ** 2 + 0.03 * np.maximum(0, (np.abs(z) - 0.36) / 0.125) ** 2


def plank():
    z = HALF * np.sin(np.linspace(-1, 1, 33) * np.pi / 2) * 0.9996
    k = np.array([-1, -0.85, -0.5, 0, 0.5, 0.85, 1])
    face = lambda drop, inset: np.array([
        [[(edge_of(q) - inset) * s, DECK + dish(edge_of(q) * s, q) - drop, q * (1 - inset * 1.5)] for s in k] for q in z])
    ring = np.concatenate([np.stack([edge_of(z), z], 1), np.stack([-edge_of(z), z], 1)[::-1][1:-1]])
    rows = []
    for drop, inset in ((0, 0.0012), (0.0012, 0), (0.0062, -0.0006), (0.0118, 0), (0.013, 0.0012)):
        rows.append([[np.sign(x) * (abs(x) - min(inset, abs(x))), DECK + dish(x, q) - drop, q * (1 - inset * 1.5)] for x, q in ring])
    grip = grid(face(0, 0.0012))
    grip = grip if normals(*grip)[:, 1].sum() > 0 else (grip[0], grip[1][:, ::-1])
    under = grid(face(0.013, 0.0012))
    under = under if normals(*under)[:, 1].sum() < 0 else (under[0], under[1][:, ::-1])
    rail = outward(grid(rows, closed=True), np.array([0, DECK, 0]))
    bolts = [lathe([(0.0042, 0), (0.004, 0.0008), (0.0003, 0.0011)], np.array([x, DECK + 0.0002, end * AXLE + q]), [0, 1, 0], 8)
             for end in (-1, 1) for x in (-0.0205, 0.0205) for q in (-0.029, 0.029)]
    return grip, together(under, rail), together(*bolts)


def box(low, high, round_=0.003):
    low, high = np.array(low), np.array(high)
    x = [low[0], low[0] + round_, high[0] - round_, high[0]]
    z = [low[2], low[2] + round_, high[2] - round_, high[2]]
    ring = [(x[1], z[0]), (x[2], z[0]), (x[3], z[1]), (x[3], z[2]), (x[2], z[3]), (x[1], z[3]), (x[0], z[2]), (x[0], z[1])]
    center = (low + high) / 2
    rows = []
    for y, s in ((low[1], 0.0), (low[1], 0.94), (low[1] + round_, 1), (high[1] - round_, 1), (high[1], 0.94), (high[1], 0.0)):
        rows.append([[center[0] + (a - center[0]) * s, y, center[2] + (b - center[2]) * s] for a, b in ring])
    return outward(grid(rows, closed=True), center)


def truck(end):
    """What stays with the deck, what steers, and the soft rings between them."""
    z = AXLE * end
    plate = box([-0.028, 0.0915, z - 0.043], [0.028, 0.0995, z + 0.043])
    # The kingpin leans, and so do the bushings on it.
    lean = unit([0, 1, -end * 0.72])
    seat = np.array([0, 0.0905, z + end * 0.012])
    pin = lathe([(0.0003, -0.041), (0.0072, -0.041), (0.0072, -0.0345), (0.0045, -0.034), (0.0045, 0.002)], seat, lean, 10)
    pivot = lathe([(0.0085, -0.014), (0.0105, 0.004), (0.0125, 0.02)], np.array([0, 0.074, z - end * 0.022]), [0, 1, -end * 0.35], 10)
    bulge = ((0.82, -0.0055), (1, -0.004), (1.04, 0), (1, 0.004), (0.82, 0.0055))
    ring = lambda at, r: lathe([(r * wide, at + up) for wide, up in bulge], seat, lean, 16)
    soft = together(ring(-0.0075, 0.0145), ring(-0.026, 0.0128))
    # The hanger: a wing of cast metal with the axle in its lower edge.
    stations = np.array([
        # x, height and depth of the section, and how far it rises towards the kingpin
        [-0.078, 0.0072, 0.0072, 0], [-0.0765, 0.0095, 0.0095, 0], [-0.066, 0.0105, 0.0105, 0.0005], [-0.045, 0.0125, 0.012, 0.004],
        [-0.022, 0.0165, 0.0145, 0.015], [0, 0.0185, 0.0165, 0.024], [0.022, 0.0165, 0.0145, 0.015], [0.045, 0.0125, 0.012, 0.004],
        [0.066, 0.0105, 0.0105, 0.0005], [0.0765, 0.0095, 0.0095, 0], [0.078, 0.0072, 0.0072, 0]])
    turn = np.linspace(0, 2 * np.pi, 12, endpoint=False)
    wing = grid([[[x, WHEEL + rise + np.sin(t) * h, z - end * rise * 0.4 + np.cos(t) * d] for t in turn]
                 for x, h, d, rise in stations], closed=True)
    wing = outward(wing, np.array([0, WHEEL + 0.006, z]))
    axle = together(*[lathe([(0.004, 0), (0.004, 0.048), (0.0065, 0.048), (0.0065, 0.054), (0.003, 0.0545), (0.003, 0.0575), (0.0003, 0.058)],
                            np.array([0.077 * s, WHEEL, z]), [s, 0, 0], 10) for s in (-1, 1)])
    return together(plate, pivot, pin), together(wing, axle), soft


def wheel(end, side):
    center = np.array([TRACK * side, WHEEL, AXLE * end])
    r = WHEEL
    tyre = lathe([(0.0195, -0.021), (r * 0.8, -0.026), (r * 0.93, -0.0235), (r, -0.0175), (r, 0.0175), (r * 0.93, 0.0235),
                  (r * 0.8, 0.026), (r * 0.62, 0.0225), (0.0185, 0.0165)], center, [side, 0, 0], 26)
    core = lathe([(0.0185, 0.0165), (0.0165, 0.0135), (0.0118, 0.0135), (0.0112, 0.0162), (0.0062, 0.0162)], center, [side, 0, 0], 14)
    return tyre, core
