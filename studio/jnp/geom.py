"""Geometry helpers on top of manifold3d. Units are millimetres, Z is up.

Every solid carries 3 extra vertex properties: its "rest" position before bending.
Texture coordinates are computed from the rest position, so textures follow bends.
"""
import math
from dataclasses import dataclass, field

import numpy as np
from manifold3d import CrossSection, Manifold, Mesh


class Quality:
    """q = 1 is the normal look; smaller q makes fewer triangles."""

    def __init__(self, q=1.0):
        self.q = q

    def seg(self, r, lo=6, hi=96):
        n = int(round(2 * math.pi * max(r, 0.1) * self.q / 5.0)) + int(6 * min(self.q, 1))
        n = max(lo, min(hi, n))
        return n + n % 2

    def steps(self, degrees):
        return max(1, int(math.ceil(abs(degrees) * self.q / 9.0)))


def with_rest(m):
    """Attach the current position as the rest position (3 extra properties)."""
    me = m.to_mesh()
    pos = np.asarray(me.vert_properties)[:, :3]
    # drop old properties and weld, so later warps cannot open seams
    tri = np.asarray(me.tri_verts)
    mf, mt = np.asarray(me.merge_from_vert), np.asarray(me.merge_to_vert)
    if len(mf):
        remap = np.arange(len(pos), dtype=np.uint32)
        remap[mf] = mt
        tri = remap[tri]
    out = Manifold(Mesh(np.hstack([pos, pos]).astype(np.float32), tri.astype(np.uint32)))
    if out.is_empty() and not m.is_empty():
        raise ValueError('สร้างรูปทรงไม่สำเร็จ ลองปรับขนาดใหม่')
    return out


def circle(r, n):
    return CrossSection.circle(r, n)


def at(cs, x, y):
    return cs.translate((x, y))


def rounded_rect(w, h, r, n=16):
    r = max(0.01, min(r, w / 2 - 0.01, h / 2 - 0.01))
    c = circle(r, n)
    return CrossSection.batch_hull([at(c, sx * (w / 2 - r), sy * (h / 2 - r)) for sx in (-1, 1) for sy in (-1, 1)])


def slot2d(length, width, n=12, vertical=False):
    d = max(0.0, length - width) / 2
    c = circle(width / 2, n)
    ps = [(0, -d), (0, d)] if vertical else [(-d, 0), (d, 0)]
    return CrossSection.batch_hull([at(c, *p) for p in ps])


def union2d(items):
    out = CrossSection()
    for i in items:
        out = out + i
    return out


def plate(cs, t):
    return cs.extrude(t)


def lathe(profile, n):
    """Revolve [(radius, z), ...] around Z."""
    pts = [(max(0.0, r), z) for r, z in profile]
    a = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))
    if a < 0:
        pts.reverse()
    return CrossSection([pts]).revolve(n)


def tube(ro, ri, length, n):
    return lathe([(ri, 0), (ro, 0), (ro, length), (ri, length)], n)


def shell_profile(outer, wall):
    """Turn an outer profile [(r, z)] into a closed thin-wall profile."""
    return [(r, z) for r, z in outer] + [(max(0.3, r - wall), z) for r, z in reversed(outer)]


def fillet_path(points, radii, q):
    """Polyline with circular bends, the way a tube bender makes it."""
    P = [np.array(p, float) for p in points]
    out = [P[0]]
    for i in range(1, len(P) - 1):
        a, b = P[i - 1] - P[i], P[i + 1] - P[i]
        la, lb = np.linalg.norm(a), np.linalg.norm(b)
        a, b = a / la, b / lb
        ang = math.acos(float(np.clip(a @ b, -1, 1)))      # interior angle
        turn = math.pi - ang
        if turn < 1e-3:
            out.append(P[i])
            continue
        r = min(radii[i - 1], 0.48 * min(la, lb) * math.tan(ang / 2))
        d = r / math.tan(ang / 2)
        bis = (a + b) / np.linalg.norm(a + b)
        c = P[i] + bis * (r / math.sin(ang / 2))
        v0, v1 = P[i] + a * d - c, P[i] + b * d - c
        n = q.steps(math.degrees(turn))
        for k in range(n + 1):
            t = k / n
            out.append(c + (math.sin((1 - t) * turn) * v0 + math.sin(t * turn) * v1) / math.sin(turn))
    out.append(P[-1])
    keep = [out[0]]
    for p in out[1:]:
        if np.linalg.norm(p - keep[-1]) > 1e-3:
            keep.append(p)
    return np.array(keep)


class Path:
    """Arc-length parametrised curve with twist-free frames."""

    def __init__(self, pts, ref=(0, 1, 0)):
        self.p = np.asarray(pts, float)
        d = np.diff(self.p, axis=0)
        L = np.linalg.norm(d, axis=1)
        self.s = np.concatenate([[0], np.cumsum(L)])
        self.length = float(self.s[-1])
        t = d / L[:, None]
        T = np.vstack([t[:1], (t[:-1] + t[1:]), t[-1:]])
        self.T = T / np.linalg.norm(T, axis=1)[:, None]
        n = np.cross(np.cross(self.T[0], ref), self.T[0])
        N = [n / np.linalg.norm(n)]
        for i in range(1, len(self.p)):
            v = N[-1] - self.T[i] * (N[-1] @ self.T[i])
            N.append(v / np.linalg.norm(v))
        self.N = np.array(N)

    def frame(self, s):
        lerp = lambda A: np.stack([np.interp(s, self.s, A[:, k]) for k in range(3)], -1)
        T = lerp(self.T)
        T /= np.linalg.norm(T, axis=-1, keepdims=True)
        N = lerp(self.N)
        N -= T * np.sum(N * T, -1, keepdims=True)
        N /= np.linalg.norm(N, axis=-1, keepdims=True)
        return lerp(self.p), T, N, np.cross(T, N)

    def warp(self, m):
        """Bend a solid built along +Z onto this path (z = arc length)."""
        def f(v):
            v = np.asarray(v)
            s = np.clip(v[:, 2], 0, self.length)
            C, T, N, B = self.frame(s)
            return C + N * v[:, 0:1] + B * v[:, 1:2] + T * (v[:, 2] - s)[:, None]
        return m.warp_batch(f)

    def matrix_at(self, s):
        C, T, N, B = (a[0] for a in self.frame(np.array([s], float)))
        return np.column_stack([N, B, T, C])


def sweep(path, radius, wall, n, extra_s=()):
    """Tube along path. radius(s) = outer radius. wall = 0 makes a solid rod."""
    ss = sorted(set(np.round(np.concatenate([path.s, list(extra_s)]), 4)))
    ss = [s for i, s in enumerate(ss) if 0 <= s <= path.length + 1e-3]
    outer = [(float(radius(s)), float(s)) for s in ss]
    prof = shell_profile(outer, wall) if wall else [(0, outer[0][1])] + outer + [(0, outer[-1][1])]
    return path.warp(with_rest(lathe(prof, n)))


def rod(p0, p1, r, n):
    return sweep(Path([p0, p1], ref=(0.31, 0.95, 0.05)), lambda s: r, 0, n)


def bend_panel(cs, thick, radius_at, max_len, tol):
    """Extrude a flat outline and roll it around the Z axis.

    x of the outline becomes arc length around the axis, y becomes z.
    radius_at(z) is the inner radius of the rolled sheet.
    """
    b = cs.bounds()
    m = with_rest(cs.extrude(thick)).refine_to_length(max_len)

    def f(v):
        v = np.asarray(v)
        r0 = np.asarray(radius_at(v[:, 1]), float)
        rm = float(np.mean(radius_at(np.array([b[1], b[3]]))))
        a, r = v[:, 0] / rm, r0 + v[:, 2]
        return np.stack([r * np.cos(a), r * np.sin(a), v[:, 1]], -1)
    return m.warp_batch(f).simplify(tol)


@dataclass
class Comp:
    solid: Manifold
    role: str = 'main'      # which material: main / accent / hardware / dark
    uv: str = 'box'         # 'cyl' wraps around rest Z axis, 'box' projects flat
    radius: float = 20.0    # mean radius for 'cyl'


@dataclass
class Prim:
    """Render-ready mesh: one per material role."""
    role: str
    pos: np.ndarray
    nrm: np.ndarray
    uv: np.ndarray
    tri: np.ndarray
    color: np.ndarray = None
    volume: float = 0.0


def finish(comps, tile=40.0, crease=38.0):
    """Union solids per role and build normals and UVs."""
    prims = []
    for role in dict.fromkeys(c.role for c in comps):
        info, solids = {}, []
        for c in (c for c in comps if c.role == role):
            s = c.solid if c.solid.num_prop() == 3 else with_rest(c.solid)
            s = s.as_original()
            info[s.original_id()] = c
            solids.append(s)
        from manifold3d import OpType
        u = Manifold.batch_boolean(solids, OpType.Add) if len(solids) > 1 else solids[0]
        if u.is_empty():
            continue
        me = u.to_mesh()
        vp = np.asarray(me.vert_properties, dtype=np.float64)
        tri = np.asarray(me.tri_verts).astype(np.int64)
        kind = np.zeros(len(tri), int)
        rad = np.full(len(tri), 20.0)
        runs, ids = np.asarray(me.run_index) // 3, np.asarray(me.run_original_id)
        for k, oid in enumerate(ids):
            c = info.get(int(oid))
            if c is not None:
                kind[runs[k]:runs[k + 1]] = c.uv == 'cyl'
                rad[runs[k]:runs[k + 1]] = c.radius
        prims.append(shade(role, vp[:, :3], vp[:, 3:6], tri, kind, rad, tile, crease, u.volume()))
    return prims


def smooth_normals(pos, tri, crease):
    """Per-corner normals, averaged only across edges flatter than `crease` degrees."""
    # weld by position first: boolean output repeats vertices along property seams
    _, w = np.unique(np.round(pos, 4), axis=0, return_inverse=True)
    w = w.reshape(-1)
    a, b, c = pos[tri[:, 0]], pos[tri[:, 1]], pos[tri[:, 2]]
    fn = np.cross(b - a, c - a)
    area = np.linalg.norm(fn, axis=1)
    fu = fn / np.maximum(area, 1e-12)[:, None]
    e = [b - a, c - b, a - c]
    en = [x / np.maximum(np.linalg.norm(x, axis=1), 1e-12)[:, None] for x in e]
    ang = np.stack([np.arccos(np.clip(np.sum(en[i] * -en[(i + 2) % 3], 1), -1, 1)) for i in range(3)], 1)
    corner_v = w[tri].reshape(-1)
    corner_f = np.repeat(np.arange(len(tri)), 3)
    cw = ang.reshape(-1)
    order = np.argsort(corner_v, kind='stable')
    cv = corner_v[order]
    starts = np.flatnonzero(np.r_[True, cv[1:] != cv[:-1]])
    ends = np.r_[starts[1:], len(cv)]
    out = np.empty((len(corner_v), 3))
    cosc = math.cos(math.radians(crease))
    for s, t in zip(starts, ends):
        idx = order[s:t]
        n = fu[corner_f[idx]]
        out[idx] = ((n @ n.T) >= cosc) @ (n * cw[idx][:, None])
    ln = np.linalg.norm(out, axis=1)
    bad = ln < 1e-9
    out[bad] = fu[corner_f[bad]]
    ln[bad] = 1
    return (out / ln[:, None]).reshape(-1, 3, 3), fu


def shade(role, pos, rest, tri, kind, rad, tile, crease, volume=0.0):
    area = np.linalg.norm(np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]]), axis=1)
    ok = area > 1e-7
    tri, kind, rad = tri[ok], kind[ok], rad[ok]
    nrm, fu = smooth_normals(pos, tri, crease)
    R = rest[tri]                                   # (t, 3 corners, xyz) rest positions
    rn = np.cross(R[:, 1] - R[:, 0], R[:, 2] - R[:, 0])
    ax = np.argmax(np.abs(rn), axis=1)
    U, V = np.array([1, 0, 0])[ax], np.array([2, 2, 1])[ax]
    t = np.arange(len(tri))
    uv = np.stack([R[t, :, U], R[t, :, V]], -1) / tile
    cyl = (kind == 1) & (np.abs(rn[:, 2]) < 0.9 * np.maximum(np.linalg.norm(rn, axis=1), 1e-12))
    if cyl.any():
        a = np.arctan2(R[cyl, :, 1], R[cyl, :, 0]) / (2 * np.pi)
        d = a - a[:, :1]
        a = a - np.round(d)                         # keep a triangle on one side of the seam
        rep = np.maximum(1, np.round(2 * np.pi * rad[cyl] / tile))[:, None]
        uv[cyl] = np.stack([a * rep, R[cyl, :, 2] / tile], -1)
    P = pos[tri].reshape(-1, 3)
    N, T = nrm.reshape(-1, 3), uv.reshape(-1, 2)
    key = np.round(np.hstack([P * 1e3, N * 1e2, T * 1e3])).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return Prim(role, P[first], N[first], T[first], inv.reshape(-1, 3), volume=float(volume))
