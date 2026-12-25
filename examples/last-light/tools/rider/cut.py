"""Cut a t-shirt and straight jeans around the resting body, before any cloth hangs on it."""
import numpy as np
from scipy.ndimage import gaussian_filter
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from mesh import Surface, clip, even, join, skin, smoothstep, tidy
from turns import unit

SHOULDER = np.array([0.188, 1.438, -0.01])
ARM = unit([0.187, -0.189, -0.006])
SLEEVE = 0.215  # from the shoulder to the end of the sleeve
HEM = 0.945
NECK = np.array([0, 1.529, -0.008])  # the middle of the collar
WAISTBAND = 1.05
TEE_CELL, JEANS_CELL = 0.0125, 0.0118


def flesh(points, faces):
    """Metres outside a closed body, negative within, close to its surface."""
    surface = Surface(points, faces)
    a, b, c = (points[faces[:, i]] for i in range(3))
    facing = unit(np.cross(b - a, c - a))

    def field(p):
        found, face = surface.nearest(p, 6)
        out = p - found
        far = np.linalg.norm(out, axis=1)
        return np.where((out * facing[face]).sum(1) < 0, -far, far)

    return field


def outline(points, low, high, center):
    """How far a trunk or a leg reaches around a line, by angle and height, as a function that blends its table."""
    turns, rows = 72, 80
    angle = np.arctan2(points[:, 2] - center(points[:, 1])[1], points[:, 0] - center(points[:, 1])[0])
    away = np.hypot(points[:, 2] - center(points[:, 1])[1], points[:, 0] - center(points[:, 1])[0])
    heights = np.linspace(low, high, rows)
    tree = cKDTree(np.stack([np.cos(angle), np.sin(angle), points[:, 1] * 14], 1))
    grid = np.linspace(-np.pi, np.pi, turns, endpoint=False)
    a, y = np.meshgrid(grid, heights, indexing="ij")
    _, near = tree.query(np.stack([np.cos(a), np.sin(a), y * 14], -1).reshape(-1, 3), k=4)
    table = away[near].mean(axis=1).reshape(turns, rows)
    return gaussian_filter(table, (1.5, 1), mode=("wrap", "nearest")), heights


def lookup(table, heights, angle, y):
    turns, rows = table.shape
    a = (angle + np.pi) / (2 * np.pi) * turns
    i0 = np.floor(a).astype(int)
    fa = a - i0
    r = np.clip((y - heights[0]) / (heights[1] - heights[0]), 0, rows - 1.001)
    j0 = np.floor(r).astype(int)
    fr = r - j0
    i0, i1 = i0 % turns, (i0 + 1) % turns
    return (table[i0, j0] * (1 - fa) + table[i1, j0] * fa) * (1 - fr) + (
        table[i0, j0 + 1] * (1 - fa) + table[i1, j0 + 1] * fa) * fr


def tee(points, faces, shares, bones):
    index = {name: i for i, name in enumerate(bones)}
    limb = sum(shares[:, index[f"{name}{side}"]] for side in "LR"
               for name in ("upper", "elbow", "fore", "wrist", "hand", "fingers", "shoulder"))
    skin_ = flesh(points, faces)
    middle = lambda y: (0 * y, 0 * y - 0.012)
    trunk = points[(limb < 0.35) & (points[:, 1] > 0.86) & (points[:, 1] < 1.5)]
    table, heights = outline(trunk, 0.86, 1.5, middle)
    # Cloth hangs straight down from the widest place above it.
    hang = table.copy()
    for j in range(len(heights) - 2, -1, -1):
        if heights[j] < 1.3:
            hang[:, j] = np.maximum(hang[:, j], hang[:, j + 1])
    hang = gaussian_filter(hang, (2.5, 2), mode=("wrap", "nearest"))
    arm = points[(points[:, 0] > 0) & (limb > 0.7)]
    along = (arm - SHOULDER) @ ARM
    core = arm[(along > 0.08) & (along < 0.24)]
    off = (core - SHOULDER - ((core - SHOULDER) @ ARM)[:, None] * ARM).mean(axis=0)

    def field(p):
        y = p[:, 1]
        angle, away = np.arctan2(p[:, 2] + 0.012, p[:, 0]), np.hypot(p[:, 2] + 0.012, p[:, 0])
        ease = 0.018 + 0.012 * smoothstep(1.25, 0.9, y)
        box = np.where(y < 1.44, away - lookup(hang, heights, angle, y) - ease, 0.2)
        near = skin_(p) - 0.006 - 0.004 * smoothstep(1.45, 1.35, y)
        right = p * np.where(p[:, :1] < 0, [[-1, 1, 1]], [[1, 1, 1]])
        t = (right - SHOULDER) @ ARM
        round_ = np.linalg.norm(right - SHOULDER - off * smoothstep(0, 0.1, t)[:, None] - t[:, None] * ARM, axis=1)
        sleeve = round_ - (0.061 + 0.001 * smoothstep(0.02, 0.2, t))
        sleeve = np.maximum(sleeve, np.maximum(-t, t - SLEEVE - 0.03))
        return join(join(near, box, 0.02), sleeve, 0.028)

    v, f = skin(field, [-0.5, HEM - 0.03, -0.24], [0.5, 1.6, 0.24], 0.009)
    hem = v[:, 1] - HEM + 0.014 * np.sign(v[:, 2]) * smoothstep(0, 0.12, abs(v[:, 2]))
    right = v * np.where(v[:, :1] < 0, [[-1, 1, 1]], [[1, 1, 1]])
    cuff = np.where(abs(v[:, 0]) > 0.25, SLEEVE - (right - SHOULDER) @ ARM, 1)
    # A round collar whose plane leans forward.
    neck = np.maximum((NECK - v) @ unit([0, 1, -0.45]), np.hypot(v[:, 0], v[:, 2] - NECK[2]) - 0.1)
    v, f = clip(v, f, np.minimum(np.minimum(hem, cuff), neck))
    v, f = largest(v, f)
    return even(v, f, TEE_CELL)


def jeans(points, faces, shares, bones):
    index = {name: i for i, name in enumerate(bones)}
    limb = sum(shares[:, index[f"{name}{side}"]] for side in "LR"
               for name in ("collar", "upper", "elbow", "fore", "wrist", "hand", "fingers", "shoulder"))
    keep = (limb[faces].max(axis=1) < 0.1) & (points[faces][:, :, 1].max(axis=1) < 1.3)
    skin_ = flesh(points, faces[keep])
    leg = points[(points[:, 0] > 0) & (points[:, 1] < 0.86) & (points[:, 1] > 0.1) & (limb < 0.1)]
    rows = np.linspace(0.1, 0.86, 30)
    mid = np.array([[(q[:, 0].min() + q[:, 0].max()) / 2, (q[:, 2].min() + q[:, 2].max()) / 2]
                    for q in (leg[abs(leg[:, 1] - y) < 0.03] for y in rows)])
    mid = gaussian_filter(mid, (2, 0), mode="nearest")
    center = lambda y: (np.interp(y, rows, mid[:, 0]), np.interp(y, rows, mid[:, 1]))

    def field(p):
        y = p[:, 1]
        near = skin_(p) - (0.004 + 0.009 * smoothstep(1.0, 0.86, y))
        cx, cz = center(y)
        # A leg that narrows to the knee and hardly from there on, a little longer from front to back.
        wide = np.interp(y, [0, 0.1, 0.3, 0.5, 0.7, 0.84], [0.062, 0.061, 0.063, 0.067, 0.08, 0.088])
        deep = np.interp(y, [0, 0.1, 0.3, 0.5, 0.7, 0.84], [0.07, 0.069, 0.07, 0.073, 0.085, 0.091])
        x = (abs(p[:, 0]) - cx) / wide
        z = (p[:, 2] - cz) / deep
        tube = ((abs(x) ** 2.2 + abs(z) ** 2.2) ** (1 / 2.2) - 1) * np.minimum(wide, deep)
        # The legs part just below the body's own crotch.
        gap = 0.004 - abs(p[:, 0]) - np.maximum(0, y - 0.862)
        return np.maximum(join(near, np.maximum(tube, y - 0.84), 0.03), gap)

    v, f = skin(field, [-0.26, 0.005, -0.2], [0.26, WAISTBAND + 0.03, 0.2], 0.009)
    # It ends on the tongue of the shoe, and lower on its heel.
    hem = v[:, 1] - 0.066 + 0.22 * v[:, 2]
    v, f = clip(v, f, np.minimum(hem, WAISTBAND - v[:, 1] + 0.1 * v[:, 2]))
    v, f = largest(v, f)
    return even(v, f, JEANS_CELL)


def largest(v, f):
    """The biggest connected piece."""
    n = len(v)
    links = coo_matrix((np.ones(len(f) * 2), (f[:, [0, 1]].ravel(), f[:, [1, 2]].ravel())), shape=(n, n))
    _, name = connected_components(links, directed=False)
    return tidy(v, f[name[f[:, 0]] == np.bincount(name).argmax()])
