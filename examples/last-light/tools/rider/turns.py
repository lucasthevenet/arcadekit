"""Turns as quaternions x, y, z, w, and the blend of bones that src/world/shaders/rider-skin.wgsl uses."""
import numpy as np


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def after(a, b):
    """`b` first, then `a`."""
    a, b = np.broadcast_arrays(np.asarray(a, float), np.asarray(b, float))
    ax, ay, az, aw = np.moveaxis(a, -1, 0)
    bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack([
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ], -1)


def undo(q):
    return np.asarray(q, float) * [-1, -1, -1, 1]


def turned(q, v):
    q, v = np.asarray(q, float), np.asarray(v, float)
    t = 2 * np.cross(q[..., :3], v)
    return v + q[..., 3:] * t + np.cross(q[..., :3], t)


def around(axis, angle):
    return np.append(unit(axis) * np.sin(angle / 2), np.cos(angle / 2))


def swing(a, b):
    """The least turn that brings one direction onto another."""
    a, b = unit(a), unit(b)
    return unit(np.append(np.cross(a, b), 1 + a @ b))


def blend(a, b, t):
    sign = -1 if np.dot(a, b) < 0 else 1
    return unit(np.asarray(a) * (1 - t) + np.asarray(b) * sign * t)


def carry(points, shares, turns, moves):
    """Move points with bones. `shares` is points x bones, and a bone maps p to turned(turn, p) + move."""
    turns, moves = np.asarray(turns, float), np.asarray(moves, float)
    first = turns[np.argmax(shares, axis=1)]
    signed = shares * np.where(first @ turns.T < 0, -1, 1)
    dual = 0.5 * after(np.concatenate([moves, np.zeros((len(moves), 1))], 1), turns)
    real, dual = signed @ turns, signed @ dual
    size = np.linalg.norm(real, axis=1, keepdims=True)
    real, dual = real / size, dual / size
    r, d = real[:, :3], dual[:, :3]
    round_ = turned(real, points) + 2 * (real[:, 3:] * d - dual[:, 3:] * r + np.cross(r, d))
    x, y, z, w = turns.T
    matrices = np.stack([
        1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
        2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
        2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
    ], 1)
    mixed = (shares @ matrices).reshape(-1, 3, 3)
    straight = np.einsum("nij,nj->ni", mixed, points) + shares @ moves
    return (round_ + straight) / 2


def uncarry(points, shares, turns, moves):
    """The resting points that `carry` brings to `points`. The blend is affine for each point."""
    zero = carry(np.zeros_like(points), shares, turns, moves)
    columns = [carry(np.broadcast_to(axis, points.shape), shares, turns, moves) - zero for axis in np.eye(3)]
    matrix = np.stack(columns, -1)
    return np.linalg.solve(matrix, (points - zero)[..., None])[..., 0]
