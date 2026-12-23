"""Parametric part templates. All dimensions in millimetres unless noted."""
import math

import numpy as np
from manifold3d import CrossSection, Manifold

from .geom import (Comp, Path, Quality, at, bend_panel, circle, fillet_path, lathe, plate, rod, rounded_rect,
                   shell_profile, slot2d, sweep, tube, union2d, with_rest)


def num(k, label, d, lo, hi, step=1, unit='มม.', alias=()):
    return dict(k=k, label=label, type='num', default=d, min=lo, max=hi, step=step, unit=unit, alias=list(alias))


def choice(k, label, d, options, alias=()):
    """options: [(value, label, [alias, ...])]"""
    return dict(k=k, label=label, type='choice', default=d, alias=list(alias),
                options=[dict(v=v, label=l, alias=list(a)) for v, l, a in options])


TEMPLATES = {}


def template(tid, name, alias, params, group):
    def deco(fn):
        TEMPLATES[tid] = dict(id=tid, name=name, alias=alias, params=params, group=group, fn=fn, doc=(fn.__doc__ or '').strip())
        return fn
    return deco


SHIELDS = [('none', 'ไม่ใส่กันร้อน', ['ไม่มีกันร้อน', 'ไม่ใส่กันร้อน', 'ไม่เอากันร้อน']),
           ('plain', 'เรียบ', ['กันร้อนเรียบ', 'กันร้อนแบบเรียบ']),
           ('slots', 'ช่องยาว', ['กันร้อนช่องยาว', 'กันร้อนช่องระบาย', 'กันร้อนเจาะช่อง']),
           ('holes', 'รูกลม', ['กันร้อนรูกลม', 'กันร้อนเจาะรู']),
           ('hex', 'รังผึ้ง', ['กันร้อนรังผึ้ง', 'กันร้อนหกเหลี่ยม'])]


def shield_outline(L, W, style, Q):
    """Flat shield sheet, x across, y along, starting at y = 0."""
    n = 12 if Q.q >= 0.5 else 8
    cs = at(rounded_rect(W, L, min(W, L) * 0.22, n * 2), 0, L / 2)
    m = 12.0
    cut = []
    if style == 'slots':
        cols = max(1, int((W - 2 * m) // 16))
        sl = min(46.0, L * 0.24)
        rows = max(1, int((L - 2 * m) // (sl + 14)))
        for i in range(cols):
            for j in range(rows):
                cut.append(at(slot2d(sl, 6.5, n, True), (i - (cols - 1) / 2) * 16, L / 2 + (j - (rows - 1) / 2) * (sl + 14)))
    elif style in ('holes', 'hex'):
        p = 15.0 if style == 'holes' else 17.0
        c = circle(4.6, n) if style == 'holes' else circle(7.4, 6).rotate(30)
        rows, cols = int((L - 2 * m) // (p * 0.87)), int((W - 2 * m) // p)
        for j in range(rows + 1):
            o = p / 2 if j % 2 else 0
            for i in range(-cols, cols + 1):
                x, y = i * p + o, L / 2 + (j - rows / 2) * p * 0.87
                cut.append(at(c, x, y))
        inner = at(rounded_rect(W - 1.6 * m, L - 1.6 * m, min(W, L) * 0.18, n * 2), 0, L / 2)
        # keep whole holes only: clipped slivers look wrong and cost triangles
        cut = [c for c in cut if (c - inner).is_empty()]
    return cs - union2d(cut) if cut else cs


def bolt_solid(m, length, head, Q, threads=False, sock=True):
    """Bolt with the head bottom at z = 0, shank going down."""
    r, n = m / 2, Q.seg(m / 2, 8)
    z0 = -length
    prof = [(0, 0), (r, 0)]
    pitch = {3: .5, 4: .7, 5: .8, 6: 1.0, 7: 1.0, 8: 1.25, 10: 1.25, 12: 1.5, 14: 1.5}.get(int(round(m)), 1.25)
    if threads and Q.q > 0.3:
        z, d = -max(0.0, length - min(length * 0.75, 2 * m + 12)), pitch * 0.55
        prof.append((r, z))
        while z - pitch > z0 + 0.5 * pitch:
            prof += [(r - d, z - pitch / 2), (r, z - pitch)]
            z -= pitch
    prof += [(r, z0 + 0.12 * m), (r * 0.8, z0), (0, z0)]
    shank = lathe(prof, n)
    ov = 0.4                                   # overlap so the union is one solid
    neck = Manifold.cylinder(2 * ov, r * 0.98, r * 0.98, n).translate((0, 0, -ov))
    if head == 'hex':
        h, R = 0.65 * m, 1.6 * m / math.sqrt(3)
        hd = plate(circle(R, 6), h) ^ lathe([(0, 0), (R, 0), (R, h * .86), (R * .86, h), (0, h)], n)
        hd = hd + Manifold.cylinder(1.0 + 0.05 * m, R * 1.28, R * 1.28, n)
        sock = False
    elif head == 'button':
        h, R = 0.55 * m, 0.95 * m
        hd = lathe([(0, 0), (R, 0)] + [(R * math.cos(a), h * (0.15 + 0.85 * math.sin(a))) for a in np.linspace(0, 1.45, 5)] + [(0, h)], n)
    elif head == 'flange':
        h, R = m, 0.8 * m
        hd = lathe([(0, 0), (R * 1.5, 0), (R * 1.5, 1.2), (R, 2.2), (R, h * .92), (R * .92, h), (0, h)], n)
    else:                                      # cap / allen
        h, R = m, 0.76 * m
        hd = lathe([(0, 0), (R, 0), (R, h * .92), (R * .92, h), (0, h)], n)
    b = shank + neck + hd
    if sock:
        d = h * 0.55
        b = b - plate(circle(0.42 * m * 1.1547, 6), d + 1).translate((0, 0, h - d))
    return b


MUFFLER_FORMS = [('taper', 'ทรงผ่า (เดิม)', ['ผ่าหมก', 'ผ่าดัง', 'ทรงเดิม', 'ทรงผ่า']), ('can', 'ทรงกระบอก', ['กระบอก', 'ทรงกลม']),
                 ('oval', 'ทรงวงรี', ['วงรี']), ('race', 'ท่อสูตร', ['ท่อสูตร', 'ทรงสูตร', 'สูตร'])]
TIPS = [('straight', 'ปลายตรง', ['ปลายตรง', 'ตัดตรง']), ('slash', 'ปลายเฉียง', ['ปลายเฉียง', 'ตัดเฉียง', 'ปากเฉียง', 'ปากฉลาม']),
        ('rolled', 'ปลายม้วน', ['ปลายม้วน', 'ม้วนขอบ', 'ปากม้วน']), ('double', 'ปลายสองชั้น', ['ปลายสองชั้น', 'สองชั้น', 'ปลายซ้อน']),
        ('closed', 'ปลายปิด', ['ปลายปิด'])]


@template('exhaust', 'ท่อไอเสีย', ['ท่อไอเสีย', 'ท่อ', 'คอท่อ', 'ปลายท่อ', 'exhaust', 'pipe', 'muffler'], [
    choice('section', 'ส่วนที่สร้าง', 'full', [('full', 'ทั้งชุด', ['ทั้งชุด', 'ท่อชุด']), ('header', 'เฉพาะคอ', ['เฉพาะคอ', 'คอท่อแยก']),
                                          ('muffler', 'เฉพาะปลาย', ['เฉพาะปลาย', 'ปลายท่อแยก'])]),
    num('neck', 'ขนาดคอท่อ', 25, 18, 60, 1, alias=['ขนาดคอ', 'คอท่อ', 'คอ', 'neck']),
    num('out', 'คอออก / คอสวม', 32, 18, 70, 1, alias=['คอออก', 'คอสวม']),
    num('tip', 'ขนาดปลายท่อ', 38, 14, 90, 1, alias=['ขนาดปลายท่อ', 'ปลายท่อ', 'ขนาดปลาย', 'ปลาย', 'tip']),
    choice('tip_style', 'รูปแบบปลายท่อ', 'straight', TIPS),
    choice('form', 'ทรงท่อ', 'taper', MUFFLER_FORMS),
    choice('shield', 'กันร้อน', 'plain', SHIELDS),
    num('body', 'ความโตตัวท่อ', 92, 40, 160, 1, alias=['ความโต', 'ตัวท่อ', 'หม้อพัก']),
    num('length', 'ความยาวตัวท่อ', 400, 120, 700, 5, alias=['ความยาว', 'ยาว', 'length']),
    num('drop', 'คอดิ่งลง', 150, 40, 400, 5, alias=['ดิ่ง']),
    num('run', 'ระยะคอถึงตัวท่อ', 340, 80, 900, 5, alias=['ระยะคอ']),
    num('rise', 'มุมเชิดท้าย', 12, -5, 45, 1, 'องศา', alias=['มุมเชิด', 'เชิด']),
    num('wall', 'ความหนา', 1.2, 0.8, 4, 0.1, alias=['หนา']),
    num('welds', 'รอยเชื่อมบนคอ', 6, 0, 24, 1, 'จุด', alias=['รอยเชื่อม']),
], 'ท่อไอเสีย')
def exhaust(p, Q):
    """คอท่อดัดตามแนวรถ ต่อเข้าตัวท่อ ปลาย กันร้อน และหูยึด (ขนาดคือวัดนอก)"""
    neck, out, tip, body, L, wall = (float(p[k]) for k in ('neck', 'out', 'tip', 'body', 'length', 'wall'))
    comps, form, style = [], p['form'], p['tip_style']
    a = math.radians(p['rise'])
    drop, run = float(p['drop']), float(p['run'])
    side = body / 2 + 38
    d = np.array([math.cos(a), 0, math.sin(a)])
    # header: flange at the origin, down, under the engine, out to the side and back
    end = np.array([run, side, -drop + run * 0.12])
    pts = [(0, 0, 0), (0, 0, -drop), (run * 0.52, side, -drop), end + d * 30]
    path = Path(fillet_path(pts, [max(neck * 2.2, 55), max(out * 2.2, 80)], Q), ref=(0, 1, 0))
    S = path.length
    s0, s1 = S * 0.55, S * 0.55 + max(30.0, (out - neck) * 6)

    if p['section'] in ('full', 'header'):
        n = Q.seg(out / 2, 8)
        weld = [S * (i + 1) / (int(p['welds']) + 1) for i in range(int(p['welds']))] if Q.q >= 0.35 else []
        bead = {}
        for w in weld:
            bead.update({round(w - 1.6, 4): 0, round(w, 4): 0.9, round(w + 1.6, 4): 0})

        def rad(s):
            t = min(1.0, max(0.0, (s - s0) / (s1 - s0)))
            return neck / 2 + (out - neck) / 2 * t + bead.get(round(float(s), 4), 0)
        comps.append(Comp(sweep(path, rad, wall, n, [s0, s1] + list(bead)), 'main', 'cyl', (neck + out) / 4))
        # oval flange with two stud holes and a gasket ring
        e = neck / 2 + 15
        nn = Q.seg(e, 10, 40)
        fl = CrossSection.batch_hull([circle(neck / 2 + 7, nn), at(circle(8.5, nn), -e, 0), at(circle(8.5, nn), e, 0)])
        fl = fl - circle(neck / 2 - wall * .5, nn) - at(circle(4.2, 8 if Q.q < .5 else 14), -e, 0) - at(circle(4.2, 8 if Q.q < .5 else 14), e, 0)
        comps.append(Comp(plate(fl, 7).rotate((0, 0, 90)).translate((0, 0, -11)), 'hardware'))
        comps.append(Comp(tube(neck / 2 + 3.2, neck / 2 - wall, 4, nn).translate((0, 0, -2)), 'hardware'))

    if p['section'] in ('full', 'muffler'):
        M = path.matrix_at(S)
        # muffler frame: z along the pipe, x pointing outward and up (where the shield sits)
        z = M[:, 2]
        up = np.array([0, 0, 1.0]) - z * z[2]
        up /= np.linalg.norm(up)
        outw = np.cross(up, z)
        if outw[1] < 0:
            outw = -outw
        x = outw * math.cos(math.radians(28)) + up * math.sin(math.radians(28))
        T = np.column_stack([x, np.cross(z, x), z, M[:, 3] - z * 16])
        R, ro = body / 2, out / 2 + wall
        cone = min(L * 0.3, max(28.0, (R - ro) * 1.5))
        endr = max(tip / 2 + 5, R * 0.8)
        if form == 'taper':
            prof = [(ro, 0), (ro, 18), (R * 0.72, 18 + cone * .8), (R * 0.94, L * 0.5), (R, L * 0.86), (R, L - 8), (R * .93, L - 1.5), (R * .86, L)]
        elif form == 'race':
            endr = max(tip / 2 + 2, ro)
            prof = [(ro, 0), (ro, 18), (R, L * 0.58), (R, L * 0.66), (endr, L)]
        else:
            prof = [(ro, 0), (ro, 18), (R - 2, 18 + cone), (R, 20 + cone), (R, 26 + cone), (R - 1.2, 27 + cone), (R - 1.2, L - 27),
                    (R, L - 26), (R, L - 9), (R * .95, L - 2), (endr, L)]
        n = Q.seg(R, 10, 64)
        zs, rs = [z_ for _, z_ in prof], [r for r, _ in prof]
        shell = lathe(shell_profile(prof, wall) if form == 'race' else [(0, 0)] + prof + [(0, L)], n)
        sx, sy = (1.18, 0.86) if form == 'oval' else (1, 1)
        zc = 18 + cone

        def ovalise(m):
            if form != 'oval':
                return m

            def f(v):
                v = np.asarray(v).copy()
                t = np.clip((v[:, 2] - 18) / cone, 0, 1)
                v[:, 0] *= 1 + (sy - 1) * t
                v[:, 1] *= 1 + (sx - 1) * t
                return v
            return m.warp_batch(f)
        rt = tip / 2
        tl = max(26.0, tip * 0.7)
        cut = []
        if style != 'closed':
            cut.append(Manifold.cylinder(min(60, L * .3) + 1, rt - wall, rt - wall, n).translate((0, 0, L - min(60, L * .3))))
        solid = with_rest(shell)
        for c in cut:
            solid = solid - with_rest(c)
        comps.append(Comp(ovalise(solid).transform(T), 'main', 'cyl', R))
        nt = Q.seg(rt, 10, 48)
        if style == 'closed':
            tp = tube(9, 7.6, 34, max(8, nt // 2)).rotate((0, 25, 0)).translate((-R * .35, 0, L - 12))
        elif style == 'rolled':
            k = 5 if Q.q > .5 else 3
            lip = [(rt + 3.2 - 3.2 * math.cos(t), tl + 3.2 * math.sin(t)) for t in np.linspace(0, math.pi, k)]
            tp = lathe([(rt - wall, -12), (rt, -12), (rt, tl - 2)] + [(rt + 5.4, tl - 2), (rt + 6.4, tl)] + lip[-2:0:-1] + [(rt - wall, tl)], nt).translate((0, 0, L))
        elif style == 'double':
            tp = tube(rt, rt - wall, tl + 24, nt).translate((0, 0, L - 12))
            tp = tp + lathe([(rt - .3, 0), (rt + 6, 6), (rt + 7, tl), (rt + 5.6, tl), (rt + 4.6, 7), (rt - .3, 2.5)], nt).translate((0, 0, L - .8))
        else:
            tp = tube(rt, rt - wall, tl + 12 + (tip if style == 'slash' else 0), nt).translate((0, 0, L - 12))
            if style == 'slash':
                nx = np.array([-0.62, 0, 0.785])
                tp = tp.trim_by_plane(-nx, float(-nx @ np.array([0, 0, L + tl * .95])))
        comps.append(Comp(tp.transform(T), 'accent', 'cyl', rt))
        if form in ('can', 'oval'):               # end caps read as separate rings
            for zz in (zc + 4, L - 20):
                comps.append(Comp(ovalise(with_rest(tube(R + 1.1, R - 2, 7, n).translate((0, 0, zz)))).transform(T), 'accent', 'cyl', R))
        # hanger bracket on the inner side
        hz = L * 0.62
        rh = float(np.interp(hz, zs, rs)) * (sy if form == 'oval' else 1)
        br = CrossSection.batch_hull([rounded_rect(54, 8, 3, 8), at(circle(11, Q.seg(11, 8, 24)), 0, 32)]) - at(circle(4.6, Q.seg(6, 8, 16)), 0, 32)
        br = plate(br, 4).translate((0, 0, -2))
        # local axes: outline x -> along pipe, y -> away from pipe
        B = np.array([[0, -1, 0, -(rh - 5)], [0, 0, 1, 0], [-1, 0, 0, hz]], float)
        br = br.transform(B)
        comps.append(Comp(br.transform(T), 'main'))
        if p['shield'] != 'none' and form != 'race':
            sl = min(L * 0.62, 300.0)
            z0 = max(zc + 14, L * 0.24)
            sl = min(sl, L - z0 - 30)
            sw = min(math.pi * R * 0.92, 2 * R * 1.25)
            gap = 7.0
            shape = shield_outline(sl, sw, p['shield'], Q)
            ln = max(9.0, R * math.radians(16) / max(Q.q, .25))
            pan = bend_panel(shape, 1.6, lambda y: np.interp(y + z0, zs, rs) + gap, ln, 0.12 / max(Q.q, .3))
            post = []
            for yy in (sl * .1, sl * .9):
                r0 = float(np.interp(yy + z0, zs, rs))
                a1 = Manifold.cylinder(gap + 3, 4.5, 4.5, 8).translate((0, 0, r0 - 2.5))
                post.append((with_rest(a1).rotate((0, 90, 0)).translate((0, 0, yy)), 'main'))
                b = bolt_solid(5, 5, 'button', Quality(Q.q * .8)).translate((0, 0, r0 + gap + 1.5))
                post.append((with_rest(b).rotate((0, 90, 0)).translate((0, 0, yy)), 'hardware'))
            mv = lambda m: ovalise(m.translate((0, 0, z0))).transform(T)
            comps.append(Comp(mv(pan), 'shield'))
            comps += [Comp(mv(m), r) for m, r in post]
    return comps


@template('header_shield', 'แผ่นกันร้อน', ['แผ่นกันร้อน', 'กันร้อน', 'heat shield'], [
    choice('style', 'ลาย', 'slots', [(v, l, a + [l]) for v, l, a in SHIELDS[1:]]),
    num('length', 'ความยาว', 240, 60, 500, 5, alias=['ความยาว', 'ยาว']),
    num('width', 'ความกว้าง', 110, 30, 220, 5, alias=['ความกว้าง', 'กว้าง']),
    num('radius', 'รัศมีโค้ง', 52, 20, 150, 1, alias=['รัศมี', 'โค้ง']),
    num('thick', 'ความหนา', 1.6, 0.8, 5, 0.1, alias=['หนา']),
], 'ท่อไอเสีย')
def header_shield(p, Q):
    """แผ่นโค้งครอบท่อ พร้อมรูยึด 2 จุด"""
    L, W, R = float(p['length']), min(float(p['width']), 1.8 * math.pi * p['radius']), float(p['radius'])
    cs = shield_outline(L, W, p['style'], Q)
    n = Q.seg(6, 8, 20)
    for y in (13, L - 13):
        cs = (cs + at(circle(8, n), 0, y)) - at(circle(3.2, n), 0, y)
    ln = max(6.0, R * math.radians(16) / max(Q.q, .25))
    return [Comp(bend_panel(cs, float(p['thick']), lambda y: np.full_like(np.asarray(y, float), R), ln, 0.1 / max(Q.q, .3)), 'main')]


CHAINS = {'415': (12.7, 7.77, 4.4), '420': (12.7, 7.77, 5.9), '428': (12.7, 8.51, 7.2), '520': (15.875, 10.16, 5.9), '530': (15.875, 10.16, 8.7)}


@template('sprocket', 'สเตอร์', ['สเตอร์', 'จานโซ่', 'sprocket'], [
    num('teeth', 'จำนวนฟัน', 34, 10, 60, 1, 'ฟัน', alias=['จำนวนฟัน', 'ฟัน', 't']),
    choice('chain', 'เบอร์โซ่', '428', [(k, k, [k]) for k in CHAINS]),
    num('bore', 'รูกลาง', 58, 8, 160, 0.5, alias=['รูกลาง', 'รูใน']),
    num('bolts', 'จำนวนรูน็อต', 4, 0, 8, 1, 'รู', alias=['รูน็อต']),
    num('pcd', 'ระยะรูน็อต (PCD)', 80, 0, 220, 0.5, alias=['pcd', 'ระยะรู']),
    num('bolt_d', 'ขนาดรูน็อต', 10.2, 4, 16, 0.1, alias=['ขนาดรูน็อต']),
    num('light', 'รูลดน้ำหนัก', 8, 0, 12, 1, 'รู', alias=['รูลดน้ำหนัก']),
], 'ส่งกำลัง')
def sprocket(p, Q):
    """ฟันคำนวณจากระยะพิตช์โซ่จริง"""
    N = int(p['teeth'])
    pitch, dr, t = CHAINS[str(p['chain'])]
    pd = pitch / math.sin(math.pi / N)
    od = pitch * (0.6 + 1 / math.tan(math.pi / N))
    k = 12 if Q.q >= .6 else 8 if Q.q >= .3 else 6
    seat = circle(dr / 2 * 1.02, k)
    gap = CrossSection.batch_hull([seat, at(circle(dr / 2 * 1.42, k), od / 2 - pd / 2 + dr * .55, 0)])
    cs = circle(od / 2, Q.seg(od / 2, N * 2, max(N * 2, 120)))
    cs = cs - union2d([at(gap, pd / 2, 0).rotate(360 * i / N) for i in range(N)])
    bore, root = float(p['bore']), pd / 2 - dr / 2
    cs = cs - circle(bore / 2, Q.seg(bore / 2, 12))
    nb, pcd, bd = int(p['bolts']), float(p['pcd']), float(p['bolt_d'])
    if nb and pcd:
        cs = cs - union2d([at(circle(bd / 2, Q.seg(bd / 2, 8, 24)), pcd / 2, 0).rotate(360 * i / nb) for i in range(nb)])
    nl, r0 = int(p['light']), (max(bore, pcd + bd if nb else 0)) / 2 + 5
    room = root - 6 - r0
    if nl and room > 6:
        r = min(room / 2, (r0 + room / 2) * math.sin(math.pi / nl) - 3)
        if r > 2:
            cs = cs - union2d([at(circle(r, Q.seg(r, 8, 40)), r0 + room / 2, 0).rotate(360 * (i + .5) / nl) for i in range(nl)])
    m = plate(cs, t)
    if Q.q >= .5:                                 # tooth chamfer on both faces
        h, R = t, od / 2 + .01
        m = m ^ lathe([(0, 0), (root + 1, 0), (R, h * .28), (R, h * .72), (root + 1, h), (0, h)], Q.seg(R, N * 2, 140))
    return [Comp(m.translate((0, 0, -t / 2)), 'main')]


@template('disc', 'จานเบรก', ['จานเบรก', 'จานดิส', 'ดิสก์เบรก', 'brake disc'], [
    num('od', 'ความโตจาน', 220, 120, 340, 1, alias=['ขนาดจาน', 'ความโต', 'จานเบรก', 'จาน', 'โต']),
    num('band', 'ความกว้างหน้าสัมผัส', 32, 15, 60, 1, alias=['หน้าสัมผัส']),
    num('bore', 'รูกลาง', 58, 20, 160, 0.5, alias=['รูกลาง']),
    num('bolts', 'จำนวนรูยึด', 4, 3, 8, 1, 'รู', alias=['รูยึด', 'รูน็อต']),
    num('pcd', 'ระยะรูยึด (PCD)', 80, 30, 200, 0.5, alias=['pcd']),
    num('thick', 'ความหนา', 4, 2.5, 7, 0.1, alias=['หนา']),
    num('spokes', 'จำนวนแขน', 6, 3, 12, 1, 'แขน', alias=['แขน']),
    choice('edge', 'ขอบจาน', 'round', [('round', 'กลม', ['ขอบกลม', 'จานกลม']), ('wave', 'หยัก', ['หยัก', 'ขอบหยัก', 'เวฟดิส', 'จานหยัก'])]),
    choice('float', 'แบบจาน', 'fixed', [('fixed', 'ชิ้นเดียว', ['ชิ้นเดียว']), ('float', 'โฟลทติ้ง', ['โฟลทติ้ง', 'โฟลท', 'floating'])]),
], 'ล้อและเบรก')
def disc(p, Q):
    """หน้าสัมผัสเจาะรู แขนยึดดุม เลือกชิ้นเดียวหรือโฟลทติ้งได้"""
    od, th = float(p['od']) / 2, float(p['thick'])
    ri = od - float(p['band'])
    n = Q.seg(od, 24, 120)
    if p['edge'] == 'wave':
        w, k = 10, max(n, 80 if Q.q > .4 else 40)
        ring = CrossSection([[((od - 2 + 2 * math.cos(w * a)) * math.cos(a), (od - 2 + 2 * math.cos(w * a)) * math.sin(a))
                              for a in (2 * math.pi * i / k for i in range(k))]])
        ring = ring - CrossSection([[((ri - 2 + 2 * math.cos(w * a)) * math.cos(a), (ri - 2 + 2 * math.cos(w * a)) * math.sin(a))
                                     for a in (2 * math.pi * i / k for i in range(k))]])
    else:
        ring = circle(od, n) - circle(ri, n)
    kh = Q.seg(3.2, 6, 14)
    holes, cnt = [], 24 if Q.q >= .4 else 12
    for i in range(cnt):
        for j, f in enumerate((.25, .5, .75)):
            holes.append(at(circle(2.8, kh), ri + (od - ri) * f, 0).rotate(360 * (i + j * .3) / cnt))
    if Q.q >= .22:
        ring = ring - union2d(holes)
    bore, pcd = float(p['bore']) / 2, float(p['pcd']) / 2
    hub_r = pcd + 11
    ns, nb = int(p['spokes']), int(p['bolts'])
    fl = p['float'] == 'float'
    lim = ri - 5 if fl else ri + 4
    hub = circle(hub_r, Q.seg(hub_r, 16)) if hub_r < lim else circle(lim, n)
    arm = CrossSection.batch_hull([at(circle(7, kh * 2), hub_r - 6, 0), at(circle(9, kh * 2), lim - 4, (lim - hub_r) * .45)])
    if hub_r < lim - 4:
        hub = hub + union2d([arm.rotate(360 * i / ns) for i in range(ns)])
        hub = hub ^ circle(lim, n)
    hub = hub - circle(bore, Q.seg(bore, 16))
    hub = hub - union2d([at(circle(4.3, kh * 2), pcd, 0).rotate(360 * i / nb) for i in range(nb)])
    if not fl:
        return [Comp(plate(ring + hub, th), 'main')]
    out = [Comp(plate(ring, th), 'main'), Comp(plate(hub, th + 1).translate((0, 0, -.5)), 'accent')]
    a0 = math.degrees(math.atan2((lim - hub_r) * .45, lim - 4))
    for i in range(ns):                           # bobbins bridge the gap between ring and carrier
        b = lathe([(3.5, 0), (8.5, 0), (8.5, th + 3), (3.5, th + 3)], Q.seg(8.5, 8, 24)).translate((ri - 1.5, 0, -1.5))
        out.append(Comp(b.rotate((0, 0, a0 + 360 * i / ns)), 'hardware'))
    return out


@template('bolt', 'น็อต', ['น็อต', 'นอต', 'สกรู', 'โบลท์', 'bolt'], [
    num('m', 'ขนาด M', 6, 3, 14, 1, 'M', alias=['ขนาด', 'เบอร์', 'm']),
    num('length', 'ความยาว', 20, 5, 150, 1, alias=['ความยาว', 'ยาว', 'x']),
    choice('head', 'หัวน็อต', 'cap', [('cap', 'หัวจมหกเหลี่ยม', ['หัวจม', 'หัวอัลเลน']), ('hex', 'หัวหกเหลี่ยม', ['หัวหกเหลี่ยม', 'หัวแฉก']),
                                   ('button', 'หัวกลม', ['หัวกลม', 'หัวกระดุม']), ('flange', 'หัวจานแต่ง', ['หัวจาน', 'น็อตแต่ง', 'น็อตเฟือง'])]),
], 'ฮาร์ดแวร์')
def bolt(p, Q):
    """เกลียวเป็นวงซ้อนเพื่อให้เห็นเป็นเกลียว ไม่ใช่เกลียวสำหรับกลึงจริง"""
    return [Comp(bolt_solid(float(p['m']), float(p['length']), p['head'], Quality(Q.q * 2.2), True), 'main', 'cyl', p['m'] / 2)]


@template('spacer', 'บูช / แหวนรอง', ['บูช', 'แหวนรอง', 'สเปเซอร์', 'spacer', 'bushing'], [
    num('od', 'วัดนอก', 24, 5, 150, 0.1, alias=['วัดนอก', 'นอก', 'โตนอก']),
    num('id', 'วัดใน', 12, 2, 140, 0.1, alias=['วัดใน', 'ใน', 'รูใน']),
    num('length', 'ความยาว', 20, 1, 200, 0.5, alias=['ความยาว', 'ยาว', 'หนา']),
    num('flange', 'ปีกกว้างข้างละ', 0, 0, 30, 0.5, alias=['ปีก']),
], 'ฮาร์ดแวร์')
def spacer(p, Q):
    """ปลอกกลม ลบมุม มีปีกได้"""
    ro, ri, L, f = p['od'] / 2, p['id'] / 2, float(p['length']), float(p['flange'])
    c = min(.6, (ro - ri) * .25, L * .2)
    prof = [(ri, 0), (ro + f - c, 0), (ro + f, c)]
    prof += [(ro + f, min(3, L * .4)), (ro, min(3, L * .4))] if f else []
    prof += [(ro, L - c), (ro - c, L), (ri, L)]
    return [Comp(lathe(prof, Quality(Q.q * 1.5).seg(ro, 12)), 'main', 'cyl', ro)]


@template('sleeve', 'ปลอกรองคอท่อ', ['ปลอกรองคอ', 'ปลอกรองคอท่อ', 'ปลอกรอง', 'sleeve'], [
    num('id', 'คอท่อที่สวมเข้า', 28, 15, 70, 0.5, alias=['วัดใน', 'ใน', 'คอออก', 'จาก']),
    num('od', 'คอสวมของปลายท่อ', 32, 16, 80, 0.5, alias=['วัดนอก', 'นอก', 'คอสวม', 'เป็น']),
    num('length', 'ความยาว', 40, 10, 120, 1, alias=['ความยาว', 'ยาว']),
    num('slits', 'ร่องบีบ', 2, 0, 6, 1, 'ร่อง', alias=['ร่อง']),
], 'ท่อไอเสีย')
def sleeve(p, Q):
    """แปลงคอเล็กให้พอดีกับคอสวมใหญ่ มีร่องให้แคลมป์บีบ"""
    L, ro = float(p['length']), p['od'] / 2
    m = tube(ro, p['id'] / 2, L, Quality(Q.q * 1.5).seg(ro, 12))
    for i in range(int(p['slits'])):
        m = m - Manifold.cube((ro + 5, 2, L * .7)).translate((0, -1, L * .4)).rotate((0, 0, 360 * i / p['slits']))
    return [Comp(m, 'main', 'cyl', ro)]


@template('dbkiller', 'จุกลดเสียง', ['จุกลดเสียง', 'จุกท่อ', 'จุก', 'db killer', 'dbkiller'], [
    num('d', 'ขนาดจุก', 38, 20, 80, 1, alias=['ขนาดจุก', 'ขนาด', 'จุกลดเสียง', 'จุก']),
    num('length', 'ความยาว', 90, 30, 250, 5, alias=['ความยาว', 'ยาว']),
    num('hole', 'รูทางออก', 18, 6, 60, 1, alias=['รูออก', 'รูใน', 'รู']),
], 'ท่อไอเสีย')
def dbkiller(p, Q):
    """ปลอกสวมในปลายท่อ ไส้เจาะรูพรุน มีรูน็อตล็อก"""
    r, L, h = p['d'] / 2, float(p['length']), min(p['hole'] / 2, p['d'] / 2 - 4)
    n = Quality(Q.q * 1.6).seg(r, 12, 64)
    head = lathe([(h, 0), (h + 2, -2), (r + 2.5, -2), (r + 2.5, 1), (r - .4, 1), (r - .4, 24), (r - 1.8, 24), (r - 1.8, 2.5), (h, 2.5)], n)
    head = head - Manifold.cylinder(r + 6, 2.6, 2.6, Q.seg(4, 6, 12)).rotate((0, 90, 0)).translate((0, 0, 14))
    core = tube(h + 1.4, h, L, n) + Manifold.cylinder(1.4, h + 1.4, h + 1.4, n).translate((0, 0, L - 1.4))
    rows = max(1, int((L - 40) // 10))
    k = max(4, min(10, int(2 * math.pi * h / 9)))
    if Q.q >= .3:
        cut = [Manifold.cylinder(h + 4, 2.2, 2.2, 6 if Q.q < .8 else 10).rotate((0, 90, 0)).rotate((0, 0, 360 * (i + .5 * (j % 2)) / k)).translate((0, 0, 32 + j * 10))
               for j in range(rows) for i in range(k)]
        core = core - Manifold.compose(cut) if hasattr(Manifold, 'compose') else core - sum(cut[1:], cut[0])
    return [Comp(head, 'main', 'cyl', r), Comp(core, 'main', 'cyl', h)]


@template('bracket', 'เหล็กจับหูยึดท่อ', ['เหล็กจับ', 'หูยึดท่อ', 'หูยึด', 'ขายึด', 'bracket'], [
    num('length', 'ความยาว', 90, 30, 250, 1, alias=['ความยาว', 'ยาว']),
    num('width', 'ความกว้าง', 25, 12, 80, 1, alias=['ความกว้าง', 'กว้าง']),
    num('thick', 'ความหนา', 4, 2, 10, 0.5, alias=['หนา']),
    num('bend', 'ขาพับ', 30, 0, 120, 1, alias=['พับ', 'ขาพับ']),
    num('hole', 'ขนาดรู', 8.5, 4, 16, 0.5, alias=['ขนาดรู', 'รู']),
], 'ท่อไอเสีย')
def bracket(p, Q):
    """แผ่นเจาะรูยาวปรับตำแหน่งได้ พับฉากได้"""
    L, W, t, b, h = (float(p[k]) for k in ('length', 'width', 'thick', 'bend', 'hole'))
    h, n = min(h, W - 6), Q.seg(10, 8, 24)
    cs = CrossSection.batch_hull([at(circle(W / 2, n * 2), W / 2, 0), at(CrossSection.square((1, W), True), L - .5, 0)]) if b else at(slot2d(L, W, n * 2), L / 2, 0)
    cs = cs - at(slot2d(max(h, min(L * .32, L / 2 - W / 2)), h, n), W / 2 + min(L * .16, 30) - h * .2, 0) - at(circle(h / 2, n), L - W / 2 - (6 if b else 0), 0)
    m = plate(cs, t)
    if b:
        leg = at(rounded_rect(b + t + W * .3, W, W * .3, n), (b + t - W * .3) / 2, 0) ^ at(CrossSection.square((b + t, W + 2), True), (b + t) / 2, 0)
        leg = leg - at(circle(h / 2, n), t + b * .58, 0) if b > h + 6 else leg
        m = m + plate(leg, t).rotate((0, -90, 0)).translate((L, 0, 0))
    return [Comp(m, 'main')]


@template('wheel', 'ล้อ', ['วงล้อ', 'ล้อแม็ก', 'ล้อ', 'แม็ก', 'wheel', 'rim'], [
    num('dia', 'ขอบล้อ', 17, 8, 21, 1, 'นิ้ว', alias=['ขอบล้อ', 'ขอบ', 'วงล้อ', 'ล้อ']),
    num('width', 'หน้ากว้าง', 1.6, 1, 6, 0.05, 'นิ้ว', alias=['หน้ากว้าง', 'กว้าง']),
    choice('style', 'ลาย', 'five', [('wire', 'ซี่ลวด', ['ซี่ลวด', 'ลวด']), ('five', '5 ก้าน', ['5 ก้าน', 'ห้าก้าน']), ('y', 'ก้านตัว Y', ['ตัว y', 'ก้าน y', 'ก้านวาย']),
                                   ('ten', '10 ก้าน', ['10 ก้าน', 'สิบก้าน']), ('dish', 'จานทึบ', ['จานทึบ', 'ทึบ'])]),
    num('hub', 'ความกว้างดุม', 60, 20, 160, 1, alias=['ดุม']),
    num('axle', 'รูแกนล้อ', 12, 8, 30, 1, alias=['แกนล้อ', 'รูแกน']),
], 'ล้อและเบรก')
def wheel(p, Q):
    """ขอบล้อ ดุม และก้าน ใช้คู่กับแม่แบบยาง"""
    R, W, H = p['dia'] * 25.4 / 2, p['width'] * 25.4, float(p['hub'])
    n = Q.seg(R, 24, 112)
    h = W / 2 + 5
    rim = lathe([(R - 4, -h), (R + 10, -h), (R + 10, -h + 3), (R + 1, -h + 5), (R - 2, -W * .22), (R - 13, -W * .14), (R - 13, W * .14), (R - 2, W * .22),
                 (R + 1, h - 5), (R + 10, h - 3), (R + 10, h), (R - 4, h), (R - 8, W * .3), (R - 19, W * .2), (R - 19, -W * .2), (R - 8, -W * .3)], n)
    comps = [Comp(rim, 'main', 'cyl', R)]
    rh = 30.0
    nh = Q.seg(rh, 12, 40)
    hub = lathe([(p['axle'] / 2, -H / 2), (18, -H / 2), (19, -H * .3), (rh, -H * .28), (rh, H * .28), (19, H * .3), (18, H / 2), (p['axle'] / 2, H / 2)], nh)
    ins = R - 16
    sty = p['style']
    if sty == 'wire':
        comps.append(Comp(hub, 'main', 'cyl', rh))
        w = []
        N = 36 if Q.q >= .4 else 18
        for i in range(N):
            a = 2 * math.pi * i / N
            sgn, tw = (1 if i % 2 else -1), math.radians(62) * (1 if (i // 2) % 2 else -1)
            w.append(rod((math.cos(a + tw) * (rh - 3), math.sin(a + tw) * (rh - 3), sgn * H * .22), (math.cos(a) * ins, math.sin(a) * ins, 0), 1.7, 6 if Q.q > .5 else 4))
        comps += [Comp(x, 'hardware') for x in w]
        return comps
    t = min(W * .5, 24)
    if sty == 'dish':
        cs = circle(ins, n) - union2d([at(circle(9, 12), ins * .72, 0).rotate(30 * i) for i in range(12)])
        sp, t = cs, 8
    elif sty == 'y':
        arm = CrossSection.batch_hull([at(circle(11, 10), 20, 0), at(circle(8, 10), R * .55, 0)])
        for s in (-1, 1):
            arm = arm + CrossSection.batch_hull([at(circle(8, 10), R * .52, 0), at(circle(7, 10), ins * .97, s * R * .24)])
        sp = union2d([arm.rotate(72 * i) for i in range(5)])
    else:
        k, a, b = (5, 17, 12) if sty == 'five' else (10, 7.5, 6.5)
        arm = CrossSection.batch_hull([at(circle(a, 10), 22 if k == 5 else 26, 0), at(circle(b, 10), ins, 0)])
        sp = union2d([arm.rotate(360 / k * i) for i in range(k)])
    sp = (sp ^ circle(ins + 1, n)) - circle(18, 16)
    comps += [Comp(plate(sp, t).translate((0, 0, -t / 2)), 'main'), Comp(hub, 'main', 'cyl', rh)]
    return comps


@template('tire', 'ยาง', ['ยาง', 'ยางนอก', 'tire', 'tyre'], [
    num('w', 'หน้ายาง', 70, 40, 200, 5, alias=['หน้ายาง', 'หน้ากว้าง']),
    num('aspect', 'แก้มยาง', 90, 40, 100, 5, '%', alias=['แก้มยาง', 'แก้ม', '/']),
    num('dia', 'ขอบล้อ', 17, 8, 21, 1, 'นิ้ว', alias=['ขอบล้อ', 'ขอบ', '-']),
    choice('tread', 'ดอกยาง', 'groove', [('groove', 'ร่องรอบวง', ['มีดอก', 'ร่อง']), ('slick', 'สลิค', ['สลิค', 'ไม่มีดอก'])]),
], 'ล้อและเบรก')
def tire(p, Q):
    """เช่น 70/90-17"""
    w, h, R = float(p['w']), p['w'] * p['aspect'] / 100, p['dia'] * 25.4 / 2
    k = max(6, int(14 * min(1.4, Q.q ** .5)))
    out = []
    for i in range(k + 1):
        a = math.pi * i / k
        c, s = math.cos(a), math.sin(a)
        out.append((R + h * abs(s) ** .72, -math.copysign(abs(c) ** .8, c) * w / 2 * (1 if s > .2 else .92)))
    if p['tread'] == 'groove' and Q.q >= .3:
        top = lambda z: float(np.interp(z, [q[1] for q in out], [q[0] for q in out]))
        g = []
        for z in (-w * .2, 0.0, w * .2):
            g += [(top(z - 2.4), z - 2.4), (top(z) - 4, z - 1.4), (top(z) - 4, z + 1.4), (top(z + 2.4), z + 2.4)]
        out = [q for q in out if all(abs(q[1] - z) > 3.5 for z in (-w * .2, 0, w * .2))] + g
        out.sort(key=lambda q: q[1])
    inner = [(R + (r - R) * .82 if r > R + 6 else r - 1, z * .84) for r, z in reversed(out)]
    return [Comp(lathe(out + inner, Q.seg(R + h, 24, 112)), 'main', 'cyl', R + h)]


@template('shock', 'โช้คหลัง', ['โช้คหลัง', 'โช้ค', 'โช๊ค', 'shock'], [
    num('length', 'ความยาว (หูถึงหู)', 320, 200, 420, 5, alias=['ความยาว', 'ยาว', 'โช้ค']),
    num('spring_d', 'วัดนอกสปริง', 58, 35, 90, 1, alias=['สปริง', 'วัดนอกสปริง']),
    num('wire', 'ความโตลวดสปริง', 8, 4, 14, 0.5, alias=['ลวดสปริง', 'ลวด']),
    num('turns', 'จำนวนขด', 9, 4, 16, 1, 'ขด', alias=['ขด']),
    choice('tank', 'กระปุกแก๊ส', 'none', [('none', 'ไม่มี', ['ไม่มีกระปุก']), ('piggy', 'กระปุกบน', ['กระปุก', 'ซับแท็งค์', 'ซับแทงค์'])]),
    num('eye', 'รูหูโช้ค', 10, 6, 16, 1, alias=['รูหู']),
], 'ช่วงล่าง')
def shock(p, Q):
    """สปริงเป็นลวดขดจริง เปลี่ยนสีสปริงได้จากวัสดุรอง"""
    L, R, w, N = float(p['length']), p['spring_d'] / 2, float(p['wire']), int(p['turns'])
    w = min(w, (L - 130) / (N + 1) * .85)
    n = Quality(Q.q * 1.3).seg(R, 10, 48)
    zb, zt = 52.0, L - 58.0
    ri = R - w - 2
    lo = lathe([(0, 12), (12, 12), (13, 26), (ri * .82, 32), (ri * .82, zb - 6), (R + 2, zb - 5), (R + 2, zb), (ri * .8, zb), (ri * .8, zb + (zt - zb) * .55), (0, zb + (zt - zb) * .55)], n)
    rodm = lathe([(0, zb + 20), (6, zb + 20), (6, zt + 6), (0, zt + 6)], max(8, n // 2))
    up = lathe([(0, zt), (R + 2, zt), (R + 2, zt + 5), (ri * .85, zt + 7), (ri * .75, zt + 26), (13, zt + 32), (12, L - 10), (0, L - 10)], n)
    eye = lambda z: (tube(14, p['eye'] / 2, 24, Q.seg(14, 10, 28)).translate((0, 0, -12)).rotate((90, 0, 0)).translate((0, 0, z)))
    k = max(8, int(22 * min(1.2, Q.q ** .7)))
    a = np.linspace(0, 2 * math.pi * (N + 1), k * (N + 1) + 1)
    lead = np.clip(a - math.pi, 0, 2 * math.pi * N) / (2 * math.pi * N)      # flat half turn at both ends
    z = zb + w / 2 - .3 + (zt - zb - w + .6) * lead
    pts = np.stack([np.cos(a) * (R - w / 2), np.sin(a) * (R - w / 2), z], -1)
    spr = sweep(Path(pts, ref=(0, 0, 1)), lambda s: w / 2, 0, max(6, Q.seg(w, 6, 14)))
    hole = Manifold.cylinder(60, p['eye'] / 2, p['eye'] / 2, Q.seg(14, 10, 28)).translate((0, 0, -30)).rotate((90, 0, 0))
    comps = [Comp(lo - hole, 'main', 'cyl', ri), Comp(eye(0), 'main'), Comp(rodm, 'hardware', 'cyl', 6),
             Comp(up - hole.translate((0, 0, L)), 'main', 'cyl', ri), Comp(eye(L), 'main'), Comp(spr, 'accent')]
    if p['tank'] == 'piggy':
        t = lathe([(0, 0), (15, 0), (17, 3), (17, 74), (15, 78), (0, 78)], Q.seg(17, 10, 28)).translate((ri * .75 + 24, 0, zt - 40))
        arm = Manifold.cube((ri * .75 + 24, 16, 14)).translate((0, -8, zt + 12))
        comps += [Comp(t, 'main', 'cyl', 17), Comp(arm, 'main')]
    return comps


@template('piston', 'ลูกสูบ', ['ลูกสูบ', 'piston'], [
    num('bore', 'ขนาดลูกสูบ', 52.4, 38, 90, 0.1, alias=['ขนาดลูกสูบ', 'ลูกสูบ', 'ขนาด', 'ลูก', 'โต']),
    num('height', 'ความสูง', 44, 20, 90, 0.5, alias=['ความสูง', 'สูง']),
    num('pin', 'รูสลัก', 13, 8, 24, 0.5, alias=['สลัก', 'รูสลัก']),
    choice('crown', 'หัวลูก', 'flat', [('flat', 'เรียบ', ['หัวเรียบ', 'เรียบ']), ('dome', 'นูน', ['หัวนูน', 'นูน']), ('dish', 'หลุม', ['หัวหลุม', 'หลุม'])]),
], 'เครื่องยนต์')
def piston(p, Q):
    """ร่องแหวน 3 ร่อง ใต้หัวกลวง รูสลักทะลุ"""
    R, H = p['bore'] / 2, float(p['height'])
    n = Quality(Q.q * 1.5).seg(R, 16, 96)
    g = lambda z, h: [(R, z - h), (R - 2.4, z - h), (R - 2.4, z), (R, z)]
    side = [(R, 0)] + (g(H - 14, 2.5) + g(H - 9, 1.2) + g(H - 5, 1.2) if Q.q >= .25 else []) + [(R, H - .6), (R - .6, H)]
    top = {'flat': [(0, H)], 'dome': [(R * .8, H), (R * .55, H + 3), (R * .25, H + 4.4), (0, H + 4.8)], 'dish': [(R * .72, H), (R * .62, H - 2.4), (0, H - 2.4)]}[p['crown']]
    m = lathe([(0, 0)] + side + top, n)
    m = m - lathe([(0, -1), (R - 3.2, -1), (R - 3.2, H - 19), (R - 7, H - 9), (0, H - 8)], n)
    zc, rp = max(p['pin'] / 2 + 6, H * .42), p['pin'] / 2
    np_ = Q.seg(rp * 1.6, 8, 28)
    boss = (Manifold.cylinder(2 * R - 8, rp + 4.5, rp + 4.5, np_).translate((0, 0, -R + 4)) - Manifold.cylinder(R * .9, rp + 9, rp + 9, 8).translate((0, 0, -R * .45))).rotate((90, 0, 0)).translate((0, 0, zc))
    pin = Manifold.cylinder(2 * R + 10, rp, rp, np_).translate((0, 0, -R - 5)).rotate((90, 0, 0)).translate((0, 0, zc))
    return [Comp((m + boss) - pin, 'main', 'cyl', R)]


@template('handlebar', 'แฮนด์', ['แฮนด์', 'แฮนด์บาร์', 'handlebar'], [
    num('width', 'ความกว้าง', 680, 400, 950, 5, alias=['ความกว้าง', 'กว้าง']),
    num('rise', 'ความสูง', 70, 0, 300, 5, alias=['ความสูง', 'สูง']),
    num('back', 'ดึงเข้าหาตัว', 60, 0, 250, 5, alias=['ดึงหลัง', 'ดึงเข้า']),
    num('od', 'ความโตท่อ', 22.2, 19, 32, 0.1, alias=['ความโต', 'โต']),
    num('clamp', 'ช่วงจับตรงกลาง', 110, 60, 220, 5, alias=['ช่วงจับ']),
], 'แฮนด์และเบาะ')
def handlebar(p, Q):
    """ท่อดัด 4 จุด พร้อมปลอกมือ"""
    w, c = p['width'] / 2, p['clamp'] / 2
    s = c + (w - c) * .32
    k = [(-w, -p['back'], p['rise'] * .94), (-s, -p['back'] * .12, p['rise']), (-c, 0, 0), (c, 0, 0), (s, -p['back'] * .12, p['rise']), (w, -p['back'], p['rise'] * .94)]
    path = Path(fillet_path(k, [60, 45, 45, 60], Q), ref=(0, .3, 1))
    r, n = p['od'] / 2, Quality(Q.q * 1.5).seg(p['od'] / 2, 8, 28)
    comps = [Comp(sweep(path, lambda s_: r, 2.0, n), 'main', 'cyl', r)]
    gl = min(120.0, (w - s) * .8)
    for a in (0.5, path.length - gl - .5):
        q0, q1 = path.frame(np.array([a]))[0][0], path.frame(np.array([a + gl]))[0][0]
        comps.append(Comp(rod(q0, q1, r + 4.5, n), 'dark', 'cyl', r))
    return comps


@template('stack', 'ปากแตร', ['ปากแตร', 'velocity stack'], [
    num('id', 'ขนาดลิ้น / รูใน', 28, 16, 60, 0.5, alias=['ลิ้น', 'รูใน', 'วัดใน', 'ขนาด']),
    num('length', 'ความยาว', 50, 15, 200, 1, alias=['ความยาว', 'ยาว']),
    num('flare', 'ปากบาน', 60, 25, 140, 1, alias=['ปากบาน', 'บาน']),
    num('wall', 'ความหนา', 2, 1, 5, 0.1, alias=['หนา']),
], 'น้ำมันและไฟ')
def stack(p, Q):
    """ปากรับอากาศทรงระฆัง"""
    r, L, f, t = p['id'] / 2, float(p['length']), p['flare'] / 2, float(p['wall'])
    k = max(4, int(9 * min(1.3, Q.q ** .5)))
    c = [(r + (f - r) * (1 - math.cos(a)), L * .45 + L * .55 * math.sin(a)) for a in np.linspace(0, math.pi / 2, k)]
    inner = [(r, 0), *c]
    outer = [(x + t, z - (t * .4 if i == len(c) - 1 else 0)) for i, (x, z) in enumerate(c)]
    m = lathe(inner + [(c[-1][0] + t * .3, L + t * .5)] + outer[::-1] + [(r + t, 6), (r + t + 2, 5), (r + t + 2, 0)], Quality(Q.q * 1.4).seg(f, 14, 72))
    return [Comp(m, 'main', 'cyl', r)]


def clean_params(tid, params):
    """Fill defaults and clamp to the allowed range. Unknown keys are dropped."""
    out = {}
    for d in TEMPLATES[tid]['params']:
        v = (params or {}).get(d['k'])
        if d['type'] == 'num':
            try:
                v = float(v)
                v = d['default'] if not math.isfinite(v) else v
            except (TypeError, ValueError):
                v = d['default']
            v = min(d['max'], max(d['min'], v))
            if d['step'] == 1:
                v = round(v)
            out[d['k']] = int(v) if float(v).is_integer() else round(v, 3)
        else:
            out[d['k']] = str(v) if str(v) in [o['v'] for o in d['options']] else d['default']
    return out


def public():
    return [{k: v for k, v in t.items() if k != 'fn'} for t in TEMPLATES.values()]


def check(tid, p, vehicle=None, body=None):
    """Compatibility rules. Returns [(level, text)], level is 'error' or 'warn'."""
    out = []
    err, warn = lambda s: out.append(('error', s)), lambda s: out.append(('warn', s))
    if tid == 'exhaust':
        if p['out'] < p['neck'] and p['section'] != 'muffler':
            err(f"คอออก {p['out']} เล็กกว่าคอเริ่ม {p['neck']}")
        if p['out'] + 10 > p['body'] and p['section'] != 'header':
            err(f"คอสวม {p['out']} โตเกินตัวท่อ {p['body']}")
        if p['tip'] + 12 > p['body'] and p['tip_style'] != 'closed' and p['section'] != 'header':
            err(f"ปลาย {p['tip']} โตเกินตัวท่อ {p['body']}")
        if p['form'] == 'race' and p['shield'] != 'none' and p['section'] != 'header':
            err('ท่อสูตรใส่กันร้อนไม่ได้')
        if p['form'] == 'race' and p['tip_style'] == 'closed':
            err('ท่อสูตรไม่มีแบบปลายปิด')
        bore = (vehicle or {}).get('bore')
        if bore and (vehicle or {}).get('type') != '2T' and p['section'] != 'muffler':
            if bore <= 54 and p['neck'] > 25:
                warn(f"ลูก {bore} มม. เหมาะกับคอไม่เกิน 25 แรงต้นจะหาย")
            if 54 < bore <= 59 and p['neck'] < 28:
                warn(f"ลูก {bore} มม. ควรใช้คอ 28 ขึ้นไป แรงปลายจะตัน")
    if tid in ('spacer', 'sleeve') and p['id'] >= p['od'] - .4:
        err('วัดในต้องเล็กกว่าวัดนอก')
    if tid == 'sprocket':
        pitch, dr, _ = CHAINS[p['chain']]
        root = pitch / math.sin(math.pi / p['teeth']) - dr
        if p['bore'] > root - 6:
            err(f"รูกลาง {p['bore']} โตเกินสเตอร์ {p['teeth']} ฟัน")
        if p['bolts'] and p['pcd']:
            if p['pcd'] + p['bolt_d'] > root - 3:
                err(f"รูน็อต PCD {p['pcd']} ชนโคนฟัน")
            if p['pcd'] - p['bolt_d'] < p['bore'] + 2:
                err(f"รูน็อต PCD {p['pcd']} ชนรูกลาง")
    if tid == 'disc':
        if p['pcd'] + 26 > p['od'] - 2 * p['band']:
            err('รูยึดชนหน้าสัมผัส ลดหน้าสัมผัสหรือ PCD')
        if p['pcd'] - 10 < p['bore']:
            err('รูยึดชนรูกลาง')
    if tid == 'stack' and p['flare'] < p['id'] + 4:
        err('ปากบานต้องใหญ่กว่ารูใน')
    if tid == 'piston' and p['height'] < 26:
        warn('ลูกเตี้ยมาก ร่องแหวนอาจชิดสลัก')
    return out
