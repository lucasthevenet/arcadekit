"""Surfaces out of distance fields, and an even net of triangles over them."""
import numpy as np
from scipy.spatial import cKDTree


def smoothstep(a, b, t):
    k = np.clip((t - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def join(a, b, wide):
    """The union of two fields with a round bridge between them."""
    k = np.clip(0.5 + 0.5 * (b - a) / wide, 0, 1)
    return b * (1 - k) + a * k - wide * k * (1 - k)


def skin(field, low, high, cell):
    """Surface nets: one point for each cell that the surface runs through. Faces look outward."""
    low, high = np.asarray(low, float), np.asarray(high, float)
    size = np.ceil((high - low) / cell).astype(int) + 1
    axes = [low[i] + np.arange(size[i]) * cell for i in range(3)]
    grid = np.stack(np.meshgrid(*axes, indexing="ij"), -1)
    value = field(grid.reshape(-1, 3)).reshape(size)
    inside = value < 0
    corners = [(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)]
    at = lambda c, a: a[c[0]:size[0] - 1 + c[0], c[1]:size[1] - 1 + c[1], c[2]:size[2] - 1 + c[2]]
    count = sum(at(c, inside).astype(int) for c in corners)
    live = (count > 0) & (count < 8)
    total, middle = np.zeros(live.shape), np.zeros((*live.shape, 3))
    for a in corners:
        for axis in range(3):
            if a[axis]:
                continue
            b = tuple(1 if i == axis else n for i, n in enumerate(a))
            u, v = at(a, value), at(b, value)
            cross = (u < 0) != (v < 0)
            t = np.where(cross, u / np.where(cross, u - v, 1), 0)
            for i in range(3):
                middle[..., i] += cross * (a[i] + (t if i == axis else 0))
            total += cross
    index = -np.ones(live.shape, int)
    index[live] = np.arange(live.sum())
    cells = np.argwhere(live)
    points = low + (cells + middle[live] / total[live][:, None]) * cell
    faces = []
    for axis in range(3):
        u, v = (axis + 1) % 3, (axis + 2) % 3
        ahead = np.moveaxis(inside, axis, 0)
        change = np.moveaxis(ahead[:-1] != ahead[1:], 0, axis)
        for p in np.argwhere(change):
            if p[u] == 0 or p[v] == 0 or p[u] >= live.shape[u] or p[v] >= live.shape[v]:
                continue
            quad = []
            for du, dv in ((0, 0), (1, 0), (1, 1), (0, 1)):
                q = p.copy()
                q[u] -= du
                q[v] -= dv
                quad.append(index[tuple(q)])
            faces.append(quad if inside[tuple(p)] else quad[::-1])
    quads = np.array(faces)
    return points, np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])


def clip(points, faces, keep):
    """Cut away where `keep` is negative, exactly along its zero line."""
    points = [np.asarray(p, float) for p in points]
    keep = list(keep)
    split = {}

    def between(a, b):
        key = (min(a, b), max(a, b))
        if key not in split:
            t = keep[a] / (keep[a] - keep[b])
            split[key] = len(points)
            points.append(points[a] * (1 - t) + points[b] * t)
        return split[key]

    out = []
    for face in faces:
        ring = []
        for a, b in zip(face, np.roll(face, -1)):
            if keep[a] >= 0:
                ring.append(a)
            if (keep[a] >= 0) != (keep[b] >= 0):
                ring.append(between(a, b))
        out += [[ring[0], ring[i], ring[i + 1]] for i in range(1, len(ring) - 1)]
    return tidy(np.array(points), np.array(out))


def tidy(points, faces):
    used, inverse = np.unique(faces, return_inverse=True)
    return points[used], inverse.reshape(-1, 3)


def normals(points, faces):
    a, b, c = points[faces[:, 0]], points[faces[:, 1]], points[faces[:, 2]]
    face = np.cross(b - a, c - a)
    out = np.zeros_like(points)
    for i in range(3):
        np.add.at(out, faces[:, i], face)
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


class Surface:
    """Nearest points on a mesh, by its many small faces."""

    def __init__(self, points, faces):
        a, b, c = points[faces[:, 0]], points[faces[:, 1]], points[faces[:, 2]]
        self.corners = np.stack([a, b, c], 1)
        self.tree = cKDTree((a + b + c) / 3)

    def nearest(self, p, among=10):
        _, near = self.tree.query(p, k=among)
        a, b, c = (self.corners[near, i] for i in range(3))
        found = nearest_on_triangles(p[:, None, :], a, b, c)
        distance = np.linalg.norm(found - p[:, None, :], axis=2)
        best = np.argmin(distance, axis=1)
        rows = np.arange(len(p))
        return found[rows, best], near[rows, best]


def nearest_on_triangles(p, a, b, c):
    ab, ac = b - a, c - a
    n = np.cross(ab, ac)
    area = np.maximum((n * n).sum(-1), 1e-20)
    ap = p - a
    v = (np.cross(ap, ac) * n).sum(-1) / area
    w = (np.cross(ab, ap) * n).sum(-1) / area
    inside = (v >= 0) & (w >= 0) & (v + w <= 1)
    best = a + v[..., None] * ab + w[..., None] * ac
    distance = np.where(inside, np.linalg.norm(best - p, axis=-1), np.inf)
    for s, e in ((a, b), (b, c), (c, a)):
        d = e - s
        t = np.clip(((p - s) * d).sum(-1) / np.maximum((d * d).sum(-1), 1e-20), 0, 1)
        q = s + t[..., None] * d
        far = np.linalg.norm(q - p, axis=-1)
        closer = far < distance
        distance = np.where(closer, far, distance)
        best = np.where(closer[..., None], q, best)
    return best


def even(points, faces, length, rounds=10):
    """Rebuild a surface from nearly equal triangles with sides of about `length`. Its open borders keep their line."""
    ground = Surface(points, faces)
    border = border_edges(faces)
    rim = None
    if len(border):
        steps = np.linspace(0, 1, 9)[:-1, None, None]
        rim = cKDTree((points[border[:, 0]] * (1 - steps) + points[border[:, 1]] * steps).reshape(-1, 3))
    P = [np.array(p) for p in points]
    F = {i: tuple(int(v) for v in f) for i, f in enumerate(faces)}
    fan = [set() for _ in P]
    for i, f in F.items():
        for v in f:
            fan[v].add(i)
    fresh = [len(F)]

    def add(f):
        F[fresh[0]] = f
        for v in f:
            fan[v].add(fresh[0])
        fresh[0] += 1

    def drop(i):
        for v in F.pop(i):
            fan[v].discard(i)

    def ring(v):
        return {w for i in fan[v] for w in F[i]} - {v}

    def edge(a, b):
        return fan[a] & fan[b]

    def edges():
        return {(min(a, b), max(a, b)) for f in F.values() for a, b in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0]))}

    def open_(v):
        return any(len(edge(v, w)) == 1 for w in ring(v))

    far = lambda a, b: np.sqrt(((P[a] - P[b]) ** 2).sum())

    for _ in range(rounds):
        for a, b in sorted(edges(), key=lambda e: -far(*e)):
            if far(a, b) <= length * 4 / 3:
                break
            m = len(P)
            P.append((P[a] + P[b]) / 2)
            fan.append(set())
            for i in list(edge(a, b)):
                f = F[i]
                drop(i)
                add(tuple(m if v == b else v for v in f))
                add(tuple(m if v == a else v for v in f))
        rims = {v for v in range(len(P)) if fan[v] and open_(v)}
        for a, b in sorted(edges(), key=lambda e: far(*e)):
            if not fan[a] or not fan[b] or not edge(a, b):
                continue
            if far(a, b) >= length * 4 / 5:
                continue
            if (a in rims) != (b in rims):
                a, b = (a, b) if a in rims else (b, a)
                goal = P[a]
            elif a in rims and len(edge(a, b)) != 1:
                continue
            else:
                goal = (P[a] + P[b]) / 2
            both = ring(a) & ring(b)
            if len(both) != len(edge(a, b)):
                continue
            around = (ring(a) | ring(b)) - {a, b}
            if any(np.sqrt(((P[v] - goal) ** 2).sum()) > length * 4 / 3 for v in around):
                continue
            for i in list(edge(a, b)):
                drop(i)
            for i in list(fan[b]):
                f = F[i]
                drop(i)
                add(tuple(a if v == b else v for v in f))
            P[a] = goal
        for a, b in edges():
            pair = list(edge(a, b))
            if len(pair) != 2:
                continue
            c, d = (next(v for v in F[i] if v not in (a, b)) for i in pair)
            if edge(c, d):
                continue
            want = lambda v: 4 if v in rims else 6
            off = lambda da, db: abs(len(ring(a)) + da - want(a)) + abs(len(ring(b)) + da - want(b)) + abs(
                len(ring(c)) + db - want(c)) + abs(len(ring(d)) + db - want(d))
            if off(-1, 1) >= off(0, 0):
                continue
            f = F[pair[0]]
            first = f[(f.index(c) + 1) % 3]
            other = b if first == a else a
            n0 = np.cross(P[first] - P[c], P[other] - P[c])
            n1, n2 = np.cross(P[first] - P[c], P[d] - P[c]), np.cross(P[d] - P[c], P[other] - P[c])
            if n0 @ n1 <= 0 or n0 @ n2 <= 0:
                continue
            for i in pair:
                drop(i)
            add((c, first, d))
            add((c, d, other))
        live = [v for v in range(len(P)) if fan[v]]
        rims = {v for v in live if open_(v)}
        for _ in range(3):
            place = np.array(P)
            goal = np.array([
                place[[w for w in ring(v) if len(edge(v, w)) == 1] if v in rims else list(ring(v))].mean(axis=0)
                for v in live
            ])
            back, _ = ground.nearest(goal)
            for k, v in enumerate(live):
                if v not in rims:
                    P[v] = back[k]
                elif len([w for w in ring(v) if len(edge(v, w)) == 1]) == 2:
                    P[v] = rim.data[rim.query(goal[k])[1]]
    return tidy(np.array(P), np.array(list(F.values())))


def border_edges(faces):
    pairs = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    whole, count = np.unique(np.sort(pairs, axis=1), axis=0, return_counts=True)
    return whole[count == 1]
