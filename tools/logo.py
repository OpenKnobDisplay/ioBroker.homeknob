#!/usr/bin/env python3
"""Draws the adapter logo (admin/homeknob.png): a dark round knob, a warm ring with a light dot, a house.

Only the standard library: shapes as distance functions, edges smoothed over one pixel.
    python3 tools/logo.py [size]
"""
import math
import struct
import sys
import zlib
from pathlib import Path

N = int(sys.argv[1]) if len(sys.argv) > 1 else 256
OUT = Path(__file__).resolve().parent.parent / "admin" / "homeknob.png"


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(len(a)))


def over(dst, src, a):
    """src (rgb) with coverage a over dst (rgba, premultiplied by its alpha)"""
    r, g, b, da = dst
    return (src[0] * a + r * (1 - a), src[1] * a + g * (1 - a), src[2] * a + b * (1 - a), a + da * (1 - a))


def cov(d, px):
    """coverage from signed distance (negative = inside)"""
    return max(0.0, min(1.0, 0.5 - d / px))


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


AMBER, EMBER = (255, 179, 71), (255, 112, 67)
A0, SWEEP, FILL = math.radians(135), math.radians(270), 0.72
R_RING, W_RING = 0.36, 0.05
END = A0 + SWEEP * FILL
DOT = (0.5 + R_RING * math.cos(END), 0.5 + R_RING * math.sin(END))
HOUSE = [((0.36, 0.52), (0.5, 0.39)), ((0.5, 0.39), (0.64, 0.52)), ((0.4, 0.49), (0.4, 0.63)),
         ((0.6, 0.49), (0.6, 0.63)), ((0.4, 0.63), (0.6, 0.63))]

rows = []
px = 1.0 / N
for y in range(N):
    row = bytearray()
    for x in range(N):
        u, v = (x + 0.5) / N, (y + 0.5) / N
        dx, dy = u - 0.5, v - 0.5
        r = math.hypot(dx, dy)
        c = (0.0, 0.0, 0.0, 0.0)
        # knob: dark disc, lighter at the top, thin bright rim
        k = cov(r - 0.47, px)
        if k > 0:
            base = mix((40, 43, 54), (10, 11, 15), max(0.0, min(1.0, (v - 0.1) / 0.8)))
            c = over(c, base, k)
            rim = cov(abs(r - 0.465) - 0.004, px) * (0.35 + 0.4 * max(0.0, -dy / 0.47))
            c = over(c, (120, 124, 140), rim * k)
        # glow of the warm ring on the knob
        ang = (math.atan2(dy, dx) - A0) % (2 * math.pi)
        on_arc = ang <= SWEEP * FILL
        dring = abs(r - R_RING) - W_RING / 2
        if on_arc and dring < 0.06:
            g = max(0.0, 1 - max(dring, 0) / 0.06) ** 2 * 0.25
            c = over(c, AMBER, g * k)
        # track and ring
        if ang <= SWEEP:
            t = cov(dring, px)
            if on_arc:
                col = mix(AMBER, EMBER, ang / (SWEEP * FILL))
                c = over(c, col, t)
            else:
                c = over(c, (52, 55, 66), t)
        # round ends of the ring
        for a in (A0, END):
            ex, ey = 0.5 + R_RING * math.cos(a), 0.5 + R_RING * math.sin(a)
            dd = math.hypot(u - ex, v - ey) - W_RING / 2
            col = AMBER if a == A0 else EMBER
            c = over(c, col, cov(dd, px))
        # light dot at the end: glow, white core with coloured edge
        dd = math.hypot(u - DOT[0], v - DOT[1])
        c = over(c, EMBER, max(0.0, 1 - dd / 0.11) ** 2 * 0.45)
        c = over(c, EMBER, cov(dd - 0.042, px))
        c = over(c, (255, 250, 240), cov(dd - 0.026, px))
        # house in the middle
        hd = min(seg_dist(u, v, *a, *b) for a, b in HOUSE) - 0.018
        c = over(c, (245, 245, 247), cov(hd, px))
        dd = math.hypot(u - 0.5, v - 0.555) - 0.022  # warm light in the window
        c = over(c, AMBER, cov(dd, px))
        a = c[3]
        if a > 0:
            row += bytes((int(min(255, c[0] / a)), int(min(255, c[1] / a)), int(min(255, c[2] / a)), int(a * 255)))
        else:
            row += b"\0\0\0\0"
    rows.append(bytes(row))

raw = b"".join(b"\0" + r for r in rows)


def chunk(t, d):
    return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)


png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", N, N, 8, 6, 0, 0, 0))
png += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
OUT.write_bytes(png)
print(f"{OUT} ({N}×{N}, {len(png)} bytes)")
