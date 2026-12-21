// Software-3D renderer on a 2D canvas: sunset sky, heightfield canyon with
// banded strata, river, dirt strip, ring gates, a polygon biplane, lit
// instruments and every screen. No images, no fonts, no network.
import { clamp, lerp, wrapAngle, noise2 } from './rng.js';
import { terrainH, terrainColor, riverX, STRIP, MISSIONS } from './world.js';

const SUN = (() => { const v = [-0.52, 0.15, 0.68]; const l = Math.hypot(...v); return v.map((c) => c / l); })();
const HAZE = [232, 144, 106];

export class Renderer {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = canvas.width; this.H = canvas.height;
    this.camH = 0; this.camP = 0; this.camInit = false;
    this.t = 0;
  }

  // ---- camera + projection ---------------------------------------------
  setupCamera(s) {
    const p = s.plane;
    if (!this.camInit) { this.camH = p.heading; this.camP = p.pitch; this.camInit = true; }
    const k = s.screen === 'title' ? 0.03 : 0.14;
    this.camH += wrapAngle(p.heading - this.camH) * k;
    this.camP += (p.pitch - this.camP) * k;
    const H = this.camH, P = this.camP;
    const F = [Math.sin(H) * Math.cos(P), Math.sin(P), Math.cos(H) * Math.cos(P)];
    let cam, look;
    if (s.cameraMode === 'cockpit' && s.screen === 'fly') {
      cam = [p.x, p.y + 1.35, p.z];
      look = [p.x + F[0] * 60, p.y + 1.1 + F[1] * 60, p.z + F[2] * 60];
    } else {
      const back = s.screen === 'title' ? 31 : 25;
      const up = s.screen === 'title' ? 7 : 5.6;
      cam = [p.x - F[0] * back, p.y - F[1] * back + up, p.z - F[2] * back];
      const ground = terrainH(cam[0], cam[2]) + 3.5;
      if (cam[1] < ground) cam[1] = ground;
      look = [p.x + F[0] * 48, p.y + 1.0 + F[1] * 34, p.z + F[2] * 48];
    }
    if (s.shake > 0) {
      cam[0] += (noise2(this.t * 31, 1) - 0.5) * s.shake;
      cam[1] += (noise2(2, this.t * 29) - 0.5) * s.shake;
    }
    let f = [look[0] - cam[0], look[1] - cam[1], look[2] - cam[2]];
    const fl = Math.hypot(...f); f = f.map((c) => c / fl);
    let r = [f[2], 0, -f[0]]; // cross(up, f) flattened, then orthonormalise
    const rl = Math.hypot(r[0], r[2]) || 1; r = [r[0] / rl, 0, r[2] / rl];
    // right = normalize(cross(upWorld, f)); up2 = cross(f, right)
    r = [f[2] * 1 - 0, 0, -f[0]];
    const r2 = Math.hypot(r[0], r[2]) || 1; r = [r[0] / r2, 0, r[2] / r2];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
    this.cam = cam; this.cf = f; this.cr = r; this.cu = u;
    this.focal = this.H * 0.92;
  }

  // Project world point -> [sx, sy, depth] or null if behind.
  proj(x, y, z) {
    const dx = x - this.cam[0], dy = y - this.cam[1], dz = z - this.cam[2];
    const depth = dx * this.cf[0] + dy * this.cf[1] + dz * this.cf[2];
    if (depth < 1.2) return null;
    const px = dx * this.cr[0] + dy * this.cr[1] + dz * this.cr[2];
    const py = dx * this.cu[0] + dy * this.cu[1] + dz * this.cu[2];
    return [this.W / 2 + (px / depth) * this.focal, this.H / 2 - (py / depth) * this.focal, depth];
  }

  poly(pts, fill, stroke = null) {
    const c = this.ctx;
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.stroke(); }
  }

  fog(rgb, dist) {
    const f = 1 - Math.exp(-dist / 2400);
    const r = Math.round(lerp(rgb[0], HAZE[0], f));
    const g = Math.round(lerp(rgb[1], HAZE[1], f));
    const b = Math.round(lerp(rgb[2], HAZE[2], f));
    return `rgb(${r},${g},${b})`;
  }

  // ---- sky ---------------------------------------------------------------
  drawSky(s) {
    const c = this.ctx, { W, H } = this;
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2c2854'); g.addColorStop(0.34, '#6e3560');
    g.addColorStop(0.58, '#c65a4e'); g.addColorStop(0.76, '#f08a52');
    g.addColorStop(1, '#ffb36b');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    // Stars fading in up top.
    c.fillStyle = 'rgba(255,240,220,0.55)';
    for (let i = 0; i < 70; i++) {
      const x = noise2(i, 3, 21) * W, y = noise2(i, 8, 21) * H * 0.3;
      c.globalAlpha = 0.25 + noise2(i, 5, 21) * 0.6;
      c.fillRect(x, y, 1.6, 1.6);
    }
    c.globalAlpha = 1;
    // Sun disc + glow, low in the west-northwest.
    const sp = this.proj(this.cam[0] + SUN[0] * 5000, this.cam[1] + SUN[1] * 5000, this.cam[2] + SUN[2] * 5000);
    if (sp) {
      const glow = c.createRadialGradient(sp[0], sp[1], 8, sp[0], sp[1], 330);
      glow.addColorStop(0, 'rgba(255,214,150,0.95)');
      glow.addColorStop(0.25, 'rgba(255,160,90,0.45)');
      glow.addColorStop(1, 'rgba(255,140,80,0)');
      c.fillStyle = glow; c.fillRect(sp[0] - 340, sp[1] - 340, 680, 680);
      c.beginPath(); c.arc(sp[0], sp[1], 34, 0, Math.PI * 2);
      c.fillStyle = '#ffe3ae'; c.fill();
    }
    // Clouds: layered puffs, pink-lit tops, purple bellies.
    const clouds = s.clouds
      .map((cl) => ({ cl, p: this.proj(cl.x, cl.y, cl.z) }))
      .filter((o) => o.p && o.p[2] < 6500)
      .sort((a, b) => b.p[2] - a.p[2]);
    for (const { cl, p } of clouds) {
      const sc = this.focal / p[2];
      const w = cl.s * sc;
      if (w < 6) continue;
      for (let i = 0; i < cl.puff; i++) {
        const ox = (noise2(cl.seed, i, 31) - 0.5) * w * 1.5;
        const oy = (noise2(i, cl.seed, 31) - 0.5) * w * 0.34;
        const rad = w * (0.30 + noise2(i, 9, 31) * 0.30);
        const cg = c.createRadialGradient(p[0] + ox, p[1] + oy - rad * 0.4, rad * 0.1, p[0] + ox, p[1] + oy, rad);
        cg.addColorStop(0, 'rgba(255,196,160,0.85)');
        cg.addColorStop(0.6, 'rgba(214,120,130,0.55)');
        cg.addColorStop(1, 'rgba(120,70,110,0)');
        c.fillStyle = cg;
        c.beginPath(); c.ellipse(p[0] + ox, p[1] + oy, rad * 1.5, rad * 0.62, 0, 0, Math.PI * 2); c.fill();
      }
    }
  }

  // ---- terrain -------------------------------------------------------------
  drawTerrain(s) {
    const rows = 52, cols = 30;
    const H = this.camH;
    const fx = Math.sin(H), fz = Math.cos(H);
    const rx = Math.cos(H), rz = -Math.sin(H);
    const grid = [];
    for (let j = 0; j < rows; j++) {
      const dist = -50 + Math.pow(j, 1.62) * 9.5;
      const lat = 11 + Math.max(0, dist) * 0.022;
      const row = [];
      for (let i = -cols; i <= cols; i++) {
        const x = this.cam[0] + fx * dist + rx * i * lat;
        const z = this.cam[2] + fz * dist + rz * i * lat;
        const y = terrainH(x, z);
        row.push({ x, y, z, p: this.proj(x, y, z), dist });
      }
      grid.push(row);
    }
    for (let j = rows - 2; j >= 0; j--) {
      for (let i = 0; i < cols * 2; i++) {
        const a = grid[j][i], b = grid[j][i + 1], cc = grid[j + 1][i + 1], d = grid[j + 1][i];
        if (!a.p || !b.p || !cc.p || !d.p) continue;
        const cx = (a.x + cc.x) / 2, cz = (a.z + cc.z) / 2, cy = (a.y + cc.y) / 2;
        const slope = Math.abs(cc.y - a.y) / Math.max(8, cc.dist - a.dist) +
                      Math.abs(b.y - a.y) / Math.max(8, Math.hypot(b.x - a.x, b.z - a.z));
        const rgb = terrainColor(cy, slope, cx, cz);
        // Warm west light: faces tilted toward the sun glow brighter.
        const west = clamp((a.y - b.y) * 0.012, -0.16, 0.20);
        const lit = rgb.map((v) => clamp(v * (1 + west), 0, 255));
        this.poly([a.p, b.p, cc.p, d.p], this.fog(lit, Math.max(0, a.dist)));
      }
    }
    this.drawRiver();
    this.drawStrip(s);
  }

  drawRiver() {
    const c = this.ctx;
    const zStart = Math.floor((this.cam[2] - 350) / 90) * 90;
    for (let z = zStart + 2700; z > zStart; z -= 90) {
      const seg = (zz) => {
        const cx = riverX(zz);
        return [this.proj(cx - 27, 6, zz), this.proj(cx + 27, 6, zz)];
      };
      const [a, b] = seg(z), [d, e] = seg(z + 90);
      if (!a || !b || !d || !e) continue;
      const glint = 0.5 + 0.5 * Math.sin(z * 0.05 + this.t * 1.6);
      const base = [38 + glint * 46, 118 + glint * 40, 128 + glint * 34];
      this.poly([a, b, e, d], this.fog(base, a[2]));
      // Sun glitter path down the middle.
      const m1 = this.proj(riverX(z) - 6, 6.4, z), m2 = this.proj(riverX(z) + 6, 6.4, z);
      const m3 = this.proj(riverX(z + 90) + 6, 6.4, z + 90), m4 = this.proj(riverX(z + 90) - 6, 6.4, z + 90);
      if (m1 && m2 && m3 && m4) this.poly([m1, m2, m3, m4], `rgba(255,190,120,${0.10 + glint * 0.16})`);
    }
    void c;
  }

  drawStrip(s) {
    const c = this.ctx;
    const { x, z, len, wid, alt } = STRIP;
    const corners = [
      this.proj(x - wid / 2, alt + 0.4, z - len / 2), this.proj(x + wid / 2, alt + 0.4, z - len / 2),
      this.proj(x + wid / 2, alt + 0.4, z + len / 2), this.proj(x - wid / 2, alt + 0.4, z + len / 2),
    ];
    if (corners.some((p) => !p)) return;
    if (corners[0][2] > 4200) return;
    this.poly(corners, this.fog([168, 128, 92], corners[0][2]));
    // Centreline dashes + threshold bars.
    c.fillStyle = 'rgba(255,244,214,0.9)';
    for (let dz = -len / 2 + 26; dz < len / 2 - 20; dz += 44) {
      const a = this.proj(x - 1.1, alt + 0.7, z + dz), b = this.proj(x + 1.1, alt + 0.7, z + dz);
      const d2 = this.proj(x + 1.1, alt + 0.7, z + dz + 20), e = this.proj(x - 1.1, alt + 0.7, z + dz + 20);
      if (a && b && d2 && e) this.poly([a, b, d2, e], 'rgba(255,244,214,0.85)');
    }
    for (const end of [-1, 1]) {
      for (let i = -2; i <= 2; i++) {
        const zz = z + end * (len / 2 - 14);
        const a = this.proj(x + i * 8 - 2, alt + 0.7, zz - 8), b = this.proj(x + i * 8 + 2, alt + 0.7, zz - 8);
        const d2 = this.proj(x + i * 8 + 2, alt + 0.7, zz + 8), e = this.proj(x + i * 8 - 2, alt + 0.7, zz + 8);
        if (a && b && d2 && e) this.poly([a, b, d2, e], 'rgba(255,244,214,0.8)');
      }
    }
    // Edge lights, lit amber for dusk.
    for (let dz = -len / 2; dz <= len / 2; dz += 56) {
      for (const side of [-1, 1]) {
        const p = this.proj(x + side * (wid / 2 + 2), alt + 1.2, z + dz);
        if (!p) continue;
        const r = clamp(this.focal * 0.55 / p[2], 1, 5);
        const g = c.createRadialGradient(p[0], p[1], 0, p[0], p[1], r * 3.2);
        g.addColorStop(0, 'rgba(255,205,120,0.95)'); g.addColorStop(1, 'rgba(255,170,80,0)');
        c.fillStyle = g; c.beginPath(); c.arc(p[0], p[1], r * 3.2, 0, Math.PI * 2); c.fill();
      }
    }
    // Windsock.
    const base = this.proj(x - wid / 2 - 14, alt, z - len / 2 + 40);
    const top = this.proj(x - wid / 2 - 14, alt + 11, z - len / 2 + 40);
    if (base && top && base[2] < 1600) {
      c.strokeStyle = '#e8ddc8'; c.lineWidth = Math.max(1, this.focal * 0.12 / base[2]);
      c.beginPath(); c.moveTo(base[0], base[1]); c.lineTo(top[0], top[1]); c.stroke();
      const wob = Math.sin(this.t * 3) * 0.15;
      const tip = this.proj(x - wid / 2 - 14 + 7 + s.windNow * 0.8, alt + 10 + wob * 3, z - len / 2 + 40);
      if (tip) {
        c.strokeStyle = '#e8643c'; c.lineWidth = Math.max(1.5, this.focal * 0.5 / base[2]);
        c.beginPath(); c.moveTo(top[0], top[1]); c.lineTo(tip[0], tip[1]); c.stroke();
      }
    }
  }

  // ---- scenery, rings, plane ---------------------------------------------
  box(cx, cy, cz, w, h, d, colors) {
    // Axis-aligned box (buildings sit square to the strip, heading north).
    const x0 = cx - w / 2, x1 = cx + w / 2, y1 = cy + h, z0 = cz - d / 2, z1 = cz + d / 2;
    const P = (x, y, z) => this.proj(x, y, z);
    const faces = [
      { pts: [P(x0, cy, z0), P(x1, cy, z0), P(x1, y1, z0), P(x0, y1, z0)], col: colors[0] },
      { pts: [P(x1, cy, z0), P(x1, cy, z1), P(x1, y1, z1), P(x1, y1, z0)], col: colors[1] },
      { pts: [P(x0, cy, z1), P(x0, cy, z0), P(x0, y1, z0), P(x0, y1, z1)], col: colors[2] },
      { pts: [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], col: colors[3] },
    ];
    for (const f of faces) {
      if (f.pts.some((p) => !p)) continue;
      this.poly(f.pts, this.fog(f.col, f.pts[0][2]));
    }
  }

  drawScenery(s) {
    const c = this.ctx;
    const near = [];
    for (const it of s.scenery) {
      const dx = it.x - this.cam[0], dz = it.z - this.cam[2];
      const dist = Math.hypot(dx, dz);
      if (dist > 2300) continue;
      const p = this.proj(it.x, it.y, it.z);
      if (!p || p[0] < -160 || p[0] > this.W + 160 || p[1] < -200 || p[1] > this.H + 120) continue;
      near.push({ it, p, dist });
    }
    near.sort((a, b) => b.dist - a.dist);
    for (const { it, p, dist } of near) {
      const u = this.focal / dist; // px per metre
      if (it.kind === 'tree') {
        const h = 11 * it.s;
        c.strokeStyle = this.fog([92, 60, 40], dist);
        c.lineWidth = Math.max(1, 0.5 * u);
        c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(p[0], p[1] - h * 0.45 * u); c.stroke();
        for (let i = 0; i < 3; i++) {
          const ox = (i - 1) * 2.2 * it.s * u, oy = h * (0.62 + (i % 2) * 0.22) * u;
          const rad = 3.4 * it.s * u;
          const g = c.createRadialGradient(p[0] + ox - rad * 0.3, p[1] - oy - rad * 0.3, rad * 0.15, p[0] + ox, p[1] - oy, rad);
          g.addColorStop(0, this.fog([112, 138, 66], dist));
          g.addColorStop(1, this.fog([58, 86, 46], dist));
          c.fillStyle = g;
          c.beginPath(); c.arc(p[0] + ox, p[1] - oy, rad, 0, Math.PI * 2); c.fill();
        }
      } else if (it.kind === 'cactus') {
        const h = 5.2 * it.s * u, w = Math.max(1.6, 0.75 * it.s * u);
        c.strokeStyle = this.fog([64, 116, 72], dist);
        c.lineWidth = w; c.lineCap = 'round';
        c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(p[0], p[1] - h); c.stroke();
        c.lineWidth = w * 0.7;
        c.beginPath();
        c.moveTo(p[0], p[1] - h * 0.55); c.lineTo(p[0] - w * 1.7, p[1] - h * 0.55); c.lineTo(p[0] - w * 1.7, p[1] - h * 0.85);
        c.moveTo(p[0], p[1] - h * 0.42); c.lineTo(p[0] + w * 1.7, p[1] - h * 0.42); c.lineTo(p[0] + w * 1.7, p[1] - h * 0.72);
        c.stroke(); c.lineCap = 'butt';
      } else if (it.kind === 'rock') {
        const w = 4.5 * it.s * u, h = 2.6 * it.s * u;
        this.poly(
          [[p[0] - w, p[1]], [p[0] - w * 0.4, p[1] - h], [p[0] + w * 0.5, p[1] - h * 0.8], [p[0] + w, p[1]]],
          this.fog([150, 108, 84], dist));
      } else if (it.kind === 'hangar') {
        this.box(it.x, it.y, it.z, 34, 13, 30, [[146, 96, 70], [120, 78, 58], [168, 112, 80], [104, 70, 54]]);
      } else if (it.kind === 'house') {
        this.box(it.x, it.y, it.z, 15 * it.s, 7 * it.s, 12 * it.s, [[226, 196, 158], [198, 168, 130], [238, 210, 172], [150, 74, 54]]);
        const win = this.proj(it.x - 4 * it.s, it.y + 3.6 * it.s, it.z - 6.1 * it.s);
        if (win) { c.fillStyle = 'rgba(255,205,110,0.95)'; const r = Math.max(1.5, u * 0.9); c.fillRect(win[0] - r, win[1] - r, r * 2, r * 1.6); }
      } else if (it.kind === 'tower') {
        c.strokeStyle = this.fog([110, 84, 64], dist);
        c.lineWidth = Math.max(1, 0.35 * u);
        const topY = p[1] - 24 * u;
        c.beginPath();
        c.moveTo(p[0] - 4 * u, p[1]); c.lineTo(p[0] - 2.4 * u, topY);
        c.moveTo(p[0] + 4 * u, p[1]); c.lineTo(p[0] + 2.4 * u, topY);
        c.moveTo(p[0] - 3.4 * u, p[1] - 12 * u); c.lineTo(p[0] + 3.4 * u, p[1] - 12 * u);
        c.stroke();
        this.poly([[p[0] - 5 * u, topY], [p[0] + 5 * u, topY], [p[0] + 4 * u, topY - 6 * u], [p[0] - 4 * u, topY - 6 * u]],
          this.fog([178, 120, 84], dist));
      }
    }
  }

  drawRings(s) {
    const c = this.ctx;
    const order = s.rings.map((r, i) => ({ r, i })).sort((a, b) => b.r.z - a.r.z);
    for (const { r, i } of order) {
      const isNext = i === s.ringIdx && s.screen !== 'title';
      const pts = [];
      let ok = true;
      for (let k = 0; k < 30; k++) {
        const a = (k / 30) * Math.PI * 2;
        const p = this.proj(r.x + Math.cos(a) * r.r, r.y + Math.sin(a) * r.r, r.z);
        if (!p) { ok = false; break; }
        pts.push(p);
      }
      if (!ok) continue;
      const dist = pts[0][2];
      if (dist > 3800) continue;
      const pulse = 0.75 + 0.25 * Math.sin(this.t * 4);
      let col, width;
      if (r.state === 'hit') { col = 'rgba(110,230,150,0.35)'; width = 0.5; }
      else if (r.state === 'missed') { col = 'rgba(230,90,80,0.30)'; width = 0.5; }
      else if (isNext) { col = `rgba(255,205,90,${pulse})`; width = 1.15; }
      else { col = 'rgba(170,225,235,0.55)'; width = 0.65; }
      if (isNext) {
        this.poly(pts, 'rgba(255,190,90,0.10)');
        // Light posts around the gate + a beacon beam so it reads at range.
        const top = this.proj(r.x, r.y + r.r, r.z);
        const beam = this.proj(r.x, r.y + r.r + 130, r.z);
        if (top && beam) {
          const g = c.createLinearGradient(top[0], top[1], beam[0], beam[1]);
          g.addColorStop(0, 'rgba(255,210,110,0.5)'); g.addColorStop(1, 'rgba(255,210,110,0)');
          c.strokeStyle = g; c.lineWidth = clamp(this.focal * 1.6 / dist, 1, 7);
          c.beginPath(); c.moveTo(top[0], top[1]); c.lineTo(beam[0], beam[1]); c.stroke();
        }
      }
      c.strokeStyle = col;
      c.lineWidth = clamp(this.focal * width / dist, 1.2, 15);
      c.beginPath();
      pts.forEach((p, k) => (k ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
      c.closePath(); c.stroke();
      if (isNext) {
        c.strokeStyle = 'rgba(255,246,220,0.9)';
        c.lineWidth = Math.max(1, clamp(this.focal * 0.32 / dist, 0.8, 4));
        c.beginPath();
        pts.forEach((p, k) => (k ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
        c.closePath(); c.stroke();
      }
    }
    // Dashed guide line from the nose to the next gate (or the strip).
    if (s.screen === 'fly' && s.cameraMode !== 'cockpit') {
      const target = s.ringIdx < s.rings.length ? s.rings[s.ringIdx] : { x: STRIP.x, y: STRIP.alt + 8, z: STRIP.z - STRIP.len / 2 };
      const a = this.proj(s.plane.x, s.plane.y, s.plane.z);
      const b = this.proj(target.x, target.y, target.z);
      if (a && b) {
        c.strokeStyle = 'rgba(255,220,150,0.35)';
        c.lineWidth = 1.6; c.setLineDash([7, 9]);
        c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
        c.setLineDash([]);
      }
    }
  }

  // Biplane as flat-shaded polygons in plane-local space (x right, y up, z fwd).
  drawPlane(s) {
    const c = this.ctx, p = s.plane;
    const F = [Math.sin(p.heading) * Math.cos(p.pitch), Math.sin(p.pitch), Math.cos(p.heading) * Math.cos(p.pitch)];
    const R0 = [Math.cos(p.heading), 0, -Math.sin(p.heading)];
    const U0 = [F[1] * R0[2] - F[2] * R0[1], F[2] * R0[0] - F[0] * R0[2], F[0] * R0[1] - F[1] * R0[0]];
    const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
    const R = R0.map((v, i) => v * cr - U0[i] * sr);
    const U = U0.map((v, i) => v * cr + R0[i] * sr);
    const W = (x, y, z) => this.proj(
      p.x + R[0] * x + U[0] * y + F[0] * z,
      p.y + R[1] * x + U[1] * y + F[1] * z,
      p.z + R[2] * x + U[2] * y + F[2] * z);
    const polys = [];
    const quad = (pts, col) => {
      const pr = pts.map((q) => W(...q));
      if (pr.some((q) => !q)) return;
      polys.push({ pts: pr, col, depth: pr.reduce((a, q) => a + q[2], 0) / pr.length });
    };
    const RED = '#b23a2e', REDD = '#8c2b21', CREAM = '#f3e3c2', CREAMD = '#d9c49c', DARK = '#3a2c28';
    // Fuselage: tapered sections nose -> tail.
    const sec = [[0.62, 2.6], [0.66, 1.2], [0.58, -0.6], [0.40, -2.6], [0.16, -4.6]];
    for (let i = 0; i < sec.length - 1; i++) {
      const [w1, z1] = sec[i], [w2, z2] = sec[i + 1];
      quad([[-w1, w1 * 0.8, z1], [w1, w1 * 0.8, z1], [w2, w2 * 0.8, z2], [-w2, w2 * 0.8, z2]], i % 2 ? CREAMD : CREAM); // top
      quad([[w1, w1 * 0.8, z1], [w1, -w1 * 0.8, z1], [w2, -w2 * 0.8, z2], [w2, w2 * 0.8, z2]], RED); // right
      quad([[-w1, -w1 * 0.8, z1], [-w1, w1 * 0.8, z1], [-w2, w2 * 0.8, z2], [-w2, -w2 * 0.8, z2]], REDD); // left
      quad([[-w1, -w1 * 0.8, z1], [w1, -w1 * 0.8, z1], [w2, -w2 * 0.8, z2], [-w2, -w2 * 0.8, z2]], REDD); // belly
    }
    // Cream cheatline stripe along the sides.
    quad([[0.67, 0.12, 1.2], [0.67, -0.18, 1.2], [0.17, -0.06, -4.6], [0.17, 0.10, -4.6]], CREAM);
    quad([[-0.67, -0.18, 1.2], [-0.67, 0.12, 1.2], [-0.17, 0.10, -4.6], [-0.17, -0.06, -4.6]], CREAMD);
    // Cowling + spinner.
    quad([[-0.66, 0.55, 2.6], [0.66, 0.55, 2.6], [0.5, 0.42, 3.15], [-0.5, 0.42, 3.15]], DARK);
    quad([[0.66, 0.55, 2.6], [0.66, -0.55, 2.6], [0.5, -0.42, 3.15], [0.5, 0.42, 3.15]], '#2c211d');
    quad([[-0.66, -0.55, 2.6], [-0.66, 0.55, 2.6], [-0.5, 0.42, 3.15], [-0.5, -0.42, 3.15]], '#46352e');
    // Wings: upper (span 11.4) and lower (span 9.6), cream with red tips.
    const wing = (y, span, zc, chord) => {
      const tip = span / 2, inner = tip - 1.5;
      quad([[-inner, y, zc + chord / 2], [inner, y, zc + chord / 2], [inner, y, zc - chord / 2], [-inner, y, zc - chord / 2]], CREAM);
      quad([[inner, y, zc + chord / 2], [tip, y + 0.12, zc + chord / 2 - 0.2], [tip, y + 0.12, zc - chord / 2 + 0.2], [inner, y, zc - chord / 2]], RED);
      quad([[-tip, y + 0.12, zc + chord / 2 - 0.2], [-inner, y, zc + chord / 2], [-inner, y, zc - chord / 2], [-tip, y + 0.12, zc - chord / 2 + 0.2]], RED);
      quad([[-inner, y - 0.09, zc - chord / 2], [inner, y - 0.09, zc - chord / 2], [inner, y, zc - chord / 2], [-inner, y, zc - chord / 2]], CREAMD);
    };
    wing(1.62, 11.4, 0.75, 1.75);
    wing(-0.42, 9.6, 0.55, 1.6);
    // Tailplane + fin + rudder stripes.
    quad([[-2.1, 0.28, -4.35], [2.1, 0.28, -4.35], [1.8, 0.28, -5.25], [-1.8, 0.28, -5.25]], CREAM);
    quad([[0, 0.2, -4.1], [0, 1.75, -4.75], [0, 1.7, -5.35], [0, 0.2, -5.35]], RED);
    quad([[0.02, 1.0, -4.55], [0.02, 1.72, -4.78], [0.02, 1.68, -5.3], [0.02, 1.0, -5.3]], CREAM);
    // Landing gear: legs, axle, spatted wheels.
    if (p.gear > 0.05) {
      const gy = -0.5 - p.gear * 1.15;
      quad([[-0.45, -0.45, 1.15], [-1.05, gy, 0.95], [-0.85, gy, 0.75], [-0.3, -0.45, 0.8]], DARK);
      quad([[0.45, -0.45, 1.15], [1.05, gy, 0.95], [0.85, gy, 0.75], [0.3, -0.45, 0.8]], DARK);
      for (const side of [-1, 1]) {
        const ctr = W(side * 1.08, gy - 0.42, 0.85);
        if (ctr) {
          const rad = this.focal * 0.46 / ctr[2];
          polys.push({ circle: [ctr[0], ctr[1], rad], col: '#241c1a', depth: ctr[2] - 0.01 });
          polys.push({ circle: [ctr[0], ctr[1], rad * 0.45], col: CREAMD, depth: ctr[2] - 0.02 });
        }
      }
    }
    // Cockpit, pilot, mail sack.
    quad([[-0.42, 0.62, -0.5], [0.42, 0.62, -0.5], [0.42, 0.62, -1.7], [-0.42, 0.62, -1.7]], '#2c211d');
    const head = W(0, 0.95, -1.05);
    if (head) {
      const rad = this.focal * 0.30 / head[2];
      polys.push({ circle: [head[0], head[1], rad], col: '#e8b08a', depth: head[2] - 0.03 });
      polys.push({ circle: [head[0], head[1] - rad * 0.35, rad * 0.92], col: '#6b4630', depth: head[2] - 0.04 });
    }
    quad([[-0.4, 0.55, -1.95], [0.4, 0.55, -1.95], [0.34, 0.95, -2.5], [-0.34, 0.95, -2.5]], '#c8a165');
    polys.sort((a, b) => b.depth - a.depth);
    for (const q of polys) {
      if (q.circle) {
        c.beginPath(); c.arc(q.circle[0], q.circle[1], Math.max(1, q.circle[2]), 0, Math.PI * 2);
        c.fillStyle = q.col; c.fill();
      } else this.poly(q.pts, q.col);
    }
    // Interplane struts + rigging wires (drawn as lines over the wings).
    c.strokeStyle = 'rgba(60,40,32,0.9)';
    const strut = (a, b, wdt) => {
      const pa = W(...a), pb = W(...b);
      if (!pa || !pb) return;
      c.lineWidth = clamp(this.focal * wdt / pa[2], 0.8, 4);
      c.beginPath(); c.moveTo(pa[0], pa[1]); c.lineTo(pb[0], pb[1]); c.stroke();
    };
    for (const side of [-1, 1]) {
      for (const sx of [1.7, 3.6]) {
        strut([side * sx, -0.35, 1.25], [side * (sx + 0.25), 1.58, 1.45], 0.09);
        strut([side * sx, -0.35, -0.15], [side * (sx + 0.25), 1.58, 0.05], 0.09);
        strut([side * sx, -0.35, 1.25], [side * (sx + 0.25), 1.58, 0.05], 0.03);
        strut([side * sx, -0.35, -0.15], [side * (sx + 0.25), 1.58, 1.45], 0.03);
      }
      strut([side * 0.4, 0.55, 1.5], [side * 1.5, 1.58, 1.45], 0.08);
      strut([side * 0.4, 0.55, 0.2], [side * 1.5, 1.58, 0.05], 0.08);
    }
    // Propeller: translucent disc + two blades spinning with the engine.
    const hub = W(0, 0, 3.3);
    if (hub) {
      const rad = this.focal * 1.55 / hub[2];
      c.beginPath(); c.arc(hub[0], hub[1], rad, 0, Math.PI * 2);
      c.fillStyle = 'rgba(240,220,190,0.13)'; c.fill();
      c.strokeStyle = 'rgba(240,220,190,0.35)'; c.lineWidth = 1.4; c.stroke();
      for (let i = 0; i < 2; i++) {
        const a = p.prop + i * Math.PI;
        const tip = W(Math.cos(a) * 1.5, Math.sin(a) * 1.5, 3.32);
        if (tip) {
          c.strokeStyle = 'rgba(52,36,28,0.85)';
          c.lineWidth = clamp(rad * 0.16, 2, 9); c.lineCap = 'round';
          c.beginPath(); c.moveTo(hub[0], hub[1]); c.lineTo(tip[0], tip[1]); c.stroke();
          c.lineCap = 'butt';
        }
      }
      c.beginPath(); c.arc(hub[0], hub[1], Math.max(2, rad * 0.13), 0, Math.PI * 2);
      c.fillStyle = RED; c.fill();
    }
    // Exhaust puffs handled as particles; scarf flutter:
    const neck = W(0.1, 0.92, -1.2);
    if (neck) {
      const flut = Math.sin(this.t * 17) * 0.12;
      const tip = W(0.25 + flut, 0.85 + flut, -2.15);
      if (tip) {
        c.strokeStyle = '#f0c75e'; c.lineWidth = clamp(this.focal * 0.14 / neck[2], 1.5, 5); c.lineCap = 'round';
        c.beginPath(); c.moveTo(neck[0], neck[1]); c.lineTo(tip[0], tip[1]); c.stroke(); c.lineCap = 'butt';
      }
    }
  }

  drawParticles(s) {
    const c = this.ctx;
    for (const pt of s.particles) {
      const p = this.proj(pt.x, pt.y, pt.z);
      if (!p) continue;
      const a = clamp(pt.life / pt.maxLife, 0, 1);
      const rad = clamp(this.focal * pt.size / p[2], 1, 26);
      if (pt.kind === 'spark') c.fillStyle = `rgba(255,214,120,${a})`;
      else if (pt.kind === 'dust') c.fillStyle = `rgba(222,178,128,${a * 0.5})`;
      else c.fillStyle = `rgba(235,225,215,${a * 0.20})`;
      c.beginPath(); c.arc(p[0], p[1], rad, 0, Math.PI * 2); c.fill();
    }
    // A loose V of swallows crossing the canyon now and then.
    const bt = (this.t * 14) % 2600;
    for (let i = 0; i < 7; i++) {
      const bx = riverX(s.plane.z + 500) - 320 + bt + (i % 2 ? i * 9 : -i * 9);
      const by = s.plane.y + 42 + Math.abs(i - 3) * 2.2 + Math.sin(this.t * 6 + i) * 1.4;
      const bz = s.plane.z + 480 - Math.abs(i - 3) * 13;
      const p = this.proj(bx, by, bz);
      if (!p || p[2] > 900) continue;
      const w = clamp(this.focal * 1.1 / p[2], 2, 13);
      const flap = Math.sin(this.t * 11 + i * 1.7) * w * 0.55;
      c.strokeStyle = 'rgba(40,26,34,0.85)'; c.lineWidth = Math.max(1, w * 0.16);
      c.beginPath();
      c.moveTo(p[0] - w, p[1] - flap); c.quadraticCurveTo(p[0], p[1] + w * 0.25, p[0] + w, p[1] - flap);
      c.stroke();
    }
  }

  // ---- HUD -----------------------------------------------------------------
  panel(x, y, w, h, r = 12, alpha = 0.62) {
    const c = this.ctx;
    c.beginPath(); c.roundRect(x, y, w, h, r);
    c.fillStyle = `rgba(26,16,22,${alpha})`; c.fill();
    c.strokeStyle = 'rgba(255,196,130,0.35)'; c.lineWidth = 1.2; c.stroke();
  }

  text(str, x, y, size = 16, col = '#ffe9c9', align = 'left', weight = 600, font = 'system-ui, sans-serif') {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${font}`;
    c.textAlign = align; c.textBaseline = 'middle';
    c.fillStyle = 'rgba(20,8,10,0.55)';
    c.fillText(str, x + 1.5, y + 1.5);
    c.fillStyle = col;
    c.fillText(str, x, y);
  }

  dial(cx, cy, rad, frac, label, value, redFrom = null) {
    const c = this.ctx;
    const g = c.createRadialGradient(cx - rad * 0.3, cy - rad * 0.3, rad * 0.15, cx, cy, rad);
    g.addColorStop(0, '#4a3428'); g.addColorStop(1, '#241612');
    c.beginPath(); c.arc(cx, cy, rad, 0, Math.PI * 2); c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(255,205,140,0.8)'; c.lineWidth = 2; c.stroke();
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    for (let i = 0; i <= 10; i++) {
      const a = a0 + (a1 - a0) * (i / 10);
      const big = i % 5 === 0;
      c.strokeStyle = redFrom !== null && i / 10 >= redFrom ? '#ff7a5c' : 'rgba(255,230,190,0.85)';
      c.lineWidth = big ? 2.4 : 1.2;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * rad * (big ? 0.72 : 0.8), cy + Math.sin(a) * rad * (big ? 0.72 : 0.8));
      c.lineTo(cx + Math.cos(a) * rad * 0.9, cy + Math.sin(a) * rad * 0.9);
      c.stroke();
    }
    const na = a0 + (a1 - a0) * clamp(frac, 0, 1);
    c.strokeStyle = '#ffd98a'; c.lineWidth = 3; c.lineCap = 'round';
    c.beginPath(); c.moveTo(cx, cy);
    c.lineTo(cx + Math.cos(na) * rad * 0.78, cy + Math.sin(na) * rad * 0.78); c.stroke();
    c.lineCap = 'butt';
    c.beginPath(); c.arc(cx, cy, rad * 0.12, 0, Math.PI * 2); c.fillStyle = '#ffd98a'; c.fill();
    this.text(label, cx, cy + rad * 0.52, rad * 0.30, 'rgba(255,220,170,0.9)', 'center', 700);
    this.text(value, cx, cy - rad * 0.42, rad * 0.40, '#fff3da', 'center', 800);
  }

  bar(x, y, w, h, frac, col, label) {
    const c = this.ctx;
    this.text(label, x, y + h / 2, 13, 'rgba(255,226,180,0.92)', 'left', 700);
    const bx = x + 52;
    c.beginPath(); c.roundRect(bx, y, w, h, h / 2);
    c.fillStyle = 'rgba(255,240,220,0.16)'; c.fill();
    const fw = Math.max(0, (w - 3) * clamp(frac, 0, 1));
    if (fw > 2) {
      c.beginPath(); c.roundRect(bx + 1.5, y + 1.5, fw, h - 3, (h - 3) / 2);
      c.fillStyle = col; c.fill();
    }
  }

  drawHUD(s) {
    const c = this.ctx, { W, H } = this, p = s.plane;
    const m = MISSIONS[s.missionIdx];
    // Compass tape.
    const hdg = ((p.heading * 180 / Math.PI) % 360 + 360) % 360;
    this.panel(W / 2 - 210, 14, 420, 44, 12, 0.55);
    c.save();
    c.beginPath(); c.roundRect(W / 2 - 204, 18, 408, 36, 9); c.clip();
    for (let d = -60; d <= 60; d += 5) {
      const deg = Math.round((hdg + d) / 5) * 5;
      const off = wrapAngle((deg - hdg) * Math.PI / 180) * 180 / Math.PI;
      const x = W / 2 + off * 3.4;
      const norm = ((deg % 360) + 360) % 360;
      if (norm % 30 === 0) {
        const label = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }[norm] ?? String(norm / 10);
        this.text(label, x, 32, 15, norm % 90 === 0 ? '#ffd98a' : 'rgba(255,233,201,0.85)', 'center', 800);
        c.strokeStyle = 'rgba(255,220,170,0.8)'; c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(x, 44); c.lineTo(x, 52); c.stroke();
      } else {
        c.strokeStyle = 'rgba(255,220,170,0.45)'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(x, 46); c.lineTo(x, 52); c.stroke();
      }
    }
    c.restore();
    c.fillStyle = '#ffb36b';
    c.beginPath(); c.moveTo(W / 2 - 7, 58); c.lineTo(W / 2 + 7, 58); c.lineTo(W / 2, 68); c.closePath(); c.fill();
    this.text(`${String(Math.round(hdg)).padStart(3, '0')}°`, W / 2, 82, 15, '#ffe9c9', 'center', 800);

    // Mission card, top-left.
    this.panel(16, 14, 292, 118, 14, 0.60);
    this.text(m.short.toUpperCase(), 32, 38, 15, '#ffd98a', 'left', 800);
    const objective = s.ringIdx < s.rings.length
      ? `Fly through ring ${s.ringIdx + 1} of ${s.rings.length}`
      : 'Land on the dirt strip ahead';
    this.text(objective, 32, 64, 16.5, '#fff3da', 'left', 650);
    // Ring pips.
    s.rings.forEach((r, i) => {
      const x = 38 + i * 21, y = 92;
      c.beginPath(); c.arc(x, y, 7.5, 0, Math.PI * 2);
      c.strokeStyle = r.state === 'hit' ? '#7fe6a0' : r.state === 'missed' ? '#e65a50'
        : i === s.ringIdx ? '#ffcd5a' : 'rgba(200,230,240,0.6)';
      c.lineWidth = i === s.ringIdx ? 3 : 2; c.stroke();
      if (r.state === 'hit') { c.fillStyle = 'rgba(127,230,160,0.35)'; c.fill(); }
    });
    const mm = Math.floor(s.time / 60), ss = Math.floor(s.time % 60);
    this.text(`${mm}:${String(ss).padStart(2, '0')}`, 292, 38, 16, '#ffe9c9', 'right', 800);
    this.text(`SCORE ${s.score}`, 292, 114, 14.5, '#ffd98a', 'right', 800);
    if (s.combo > 1) this.text(`COMBO ×${s.combo}`, 32, 114, 14.5, '#ffb36b', 'left', 800);

    // Fuel / hull / wind, top-right.
    this.panel(W - 308, 14, 292, 118, 14, 0.60);
    this.bar(W - 292, 30, 196, 15, p.fuel / 100, p.fuel < 18 ? '#ff7a5c' : '#f0c75e', 'FUEL');
    this.bar(W - 292, 58, 196, 15, p.hull / 100, p.hull < 35 ? '#ff7a5c' : '#8fd68a', 'HULL');
    const windTxt = Math.abs(s.windNow) < 0.4 ? 'calm' : `${s.windNow > 0 ? '→' : '←'} ${Math.abs(s.windNow * 1.944).toFixed(0)} kt`;
    this.text(`WIND  ${windTxt}`, W - 292, 98, 14, 'rgba(255,226,180,0.92)', 'left', 700);
    this.text(p.gear > 0.5 ? 'GEAR DOWN' : 'GEAR UP', W - 32, 98, 14, p.gear > 0.5 ? '#8fd68a' : 'rgba(255,226,180,0.75)', 'right', 800);
    if (p.flaps) this.text('FLAPS', W - 32, 118, 13, '#ffd98a', 'right', 800);

    // Next-target distance + bearing arrow.
    const target = s.ringIdx < s.rings.length ? s.rings[s.ringIdx]
      : { x: STRIP.x, y: STRIP.alt, z: STRIP.z - STRIP.len / 2 };
    const dist = Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z);
    const bearing = Math.atan2(target.x - p.x, target.z - p.z);
    const rel = wrapAngle(bearing - p.heading);
    this.panel(W / 2 - 92, 100, 184, 40, 20, 0.5);
    c.save();
    c.translate(W / 2 - 58, 120); c.rotate(rel);
    c.fillStyle = '#ffcd5a';
    c.beginPath(); c.moveTo(0, -11); c.lineTo(7, 8); c.lineTo(0, 3); c.lineTo(-7, 8); c.closePath(); c.fill();
    c.restore();
    this.text(s.ringIdx < s.rings.length ? `RING  ${Math.round(dist)} m` : `STRIP  ${Math.round(dist)} m`,
      W / 2 + 16, 120, 16, '#fff3da', 'center', 800);

    // Flight-path marker + pitch ladder hints at centre.
    const cx = W / 2, cy = H / 2 - 26;
    c.strokeStyle = 'rgba(255,240,210,0.85)'; c.lineWidth = 2;
    c.beginPath(); c.arc(cx, cy, 13, 0, Math.PI * 2); c.stroke();
    c.beginPath();
    c.moveTo(cx - 30, cy); c.lineTo(cx - 16, cy);
    c.moveTo(cx + 16, cy); c.lineTo(cx + 30, cy);
    c.moveTo(cx, cy - 24); c.lineTo(cx, cy - 16);
    c.stroke();
    // Bank indicator arc.
    c.strokeStyle = 'rgba(255,220,170,0.5)'; c.lineWidth = 2;
    c.beginPath(); c.arc(cx, cy, 58, Math.PI * 1.18, Math.PI * 1.82); c.stroke();
    const ba = Math.PI * 1.5 + clamp(p.roll, -1.1, 1.1) * 0.55;
    c.fillStyle = '#ffd98a';
    c.beginPath();
    c.moveTo(cx + Math.cos(ba) * 58, cy + Math.sin(ba) * 58);
    c.lineTo(cx + Math.cos(ba + 0.09) * 46, cy + Math.sin(ba + 0.09) * 46);
    c.lineTo(cx + Math.cos(ba - 0.09) * 46, cy + Math.sin(ba - 0.09) * 46);
    c.closePath(); c.fill();

    // Lit instrument panel, bottom centre.
    const pw = s.cameraMode === 'cockpit' ? 640 : 520;
    const ph = s.cameraMode === 'cockpit' ? 168 : 138;
    const px = W / 2 - pw / 2, py = H - ph - 14;
    const g = c.createLinearGradient(0, py, 0, py + ph);
    g.addColorStop(0, 'rgba(52,34,26,0.92)'); g.addColorStop(1, 'rgba(30,19,16,0.94)');
    c.beginPath(); c.roundRect(px, py, pw, ph, 18); c.fillStyle = g; c.fill();
    c.strokeStyle = 'rgba(255,205,140,0.55)'; c.lineWidth = 1.6; c.stroke();
    const rad = ph * 0.36, cyD = py + ph * 0.46;
    const knots = p.speed * 1.944, feet = Math.max(0, (p.y - terrainH(p.x, p.z)) * 3.281);
    const dials = [
      { frac: knots / 160, label: 'KNOTS', value: String(Math.round(knots)), red: 0.86 },
      { frac: (p.y * 3.281) / 3000, label: 'ALT FT', value: String(Math.round(p.y * 3.281)), red: null },
      { frac: hdg / 360, label: 'HDG', value: `${String(Math.round(hdg)).padStart(3, '0')}°`, red: null },
      { frac: clamp(0.5 + p.vspeed / 24, 0, 1), label: 'V/S', value: `${p.vspeed >= 0 ? '+' : ''}${clamp(Math.round(p.vspeed * 197), -999, 999)}`, red: null },
    ];
    dials.forEach((d, i) => {
      const dx = px + pw * (0.14 + i * 0.24);
      this.dial(dx, cyD, rad, d.frac, d.label, d.value, d.red);
    });
    this.text(`AGL ${Math.round(feet)} ft`, px + pw / 2, py + ph - 17, 14, 'rgba(255,220,170,0.9)', 'center', 700);
    // Throttle lever on the panel's right edge.
    const tx = px + pw - 26, ty0 = py + 26, ty1 = py + ph - 34;
    c.strokeStyle = 'rgba(255,220,170,0.5)'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(tx, ty0); c.lineTo(tx, ty1); c.stroke();
    const knobY = ty1 - (ty1 - ty0) * p.throttle;
    c.beginPath(); c.arc(tx, knobY, 9, 0, Math.PI * 2);
    c.fillStyle = '#b23a2e'; c.fill(); c.strokeStyle = '#ffd98a'; c.lineWidth = 1.6; c.stroke();
    this.text('THR', tx, py + ph - 17, 11.5, 'rgba(255,220,170,0.9)', 'center', 800);

    // Warnings + centre message.
    if (s.stallWarn && Math.sin(this.t * 9) > -0.2) {
      this.panel(W / 2 - 110, H * 0.30, 220, 46, 12, 0.72);
      this.text('⚠ STALL — NOSE DOWN', W / 2, H * 0.30 + 23, 18, '#ff9a7a', 'center', 800);
    } else if (p.fuel <= 0) {
      this.panel(W / 2 - 130, H * 0.30, 260, 46, 12, 0.72);
      this.text('TANK DRY — GLIDE HOME', W / 2, H * 0.30 + 23, 18, '#ff9a7a', 'center', 800);
    }
    if (s.message && s.msgT > 0) {
      const a = clamp(s.msgT, 0, 1);
      c.globalAlpha = a;
      this.text(s.message, W / 2, H * 0.225, 34, '#ffe9b8', 'center', 800, 'Georgia, serif');
      if (s.subMessage) this.text(s.subMessage, W / 2, H * 0.225 + 38, 17, 'rgba(255,233,201,0.92)', 'center', 650);
      c.globalAlpha = 1;
    }
    this.text('H help · P pause · C camera · M mute', W - 18, H - 24, 13, 'rgba(255,233,201,0.66)', 'right', 600);
  }

  drawCockpitFrame(s) {
    const c = this.ctx, { W, H } = this, p = s.plane;
    // Nose + cowling bottom centre, prop disc ahead.
    const nose = c.createLinearGradient(0, H * 0.62, 0, H);
    nose.addColorStop(0, '#8c2b21'); nose.addColorStop(1, '#5e1d16');
    c.fillStyle = nose;
    c.beginPath();
    c.moveTo(W / 2 - 150, H); c.quadraticCurveTo(W / 2 - 105, H * 0.66, W / 2 - 52, H * 0.635);
    c.lineTo(W / 2 + 52, H * 0.635);
    c.quadraticCurveTo(W / 2 + 105, H * 0.66, W / 2 + 150, H);
    c.closePath(); c.fill();
    c.fillStyle = 'rgba(243,227,194,0.9)';
    c.fillRect(W / 2 - 52, H * 0.635, 104, 7);
    const hubY = H * 0.60, rad = H * 0.30;
    c.beginPath(); c.arc(W / 2, hubY, rad, 0, Math.PI * 2);
    c.fillStyle = 'rgba(240,220,190,0.08)'; c.fill();
    c.strokeStyle = 'rgba(240,220,190,0.30)'; c.lineWidth = 2; c.stroke();
    for (let i = 0; i < 2; i++) {
      const a = p.prop + i * Math.PI;
      c.strokeStyle = 'rgba(52,36,28,0.40)'; c.lineWidth = 8; c.lineCap = 'round';
      c.beginPath(); c.moveTo(W / 2, hubY);
      c.lineTo(W / 2 + Math.cos(a) * rad * 0.97, hubY + Math.sin(a) * rad * 0.97); c.stroke();
      c.lineCap = 'butt';
    }
    // Windscreen frame + upper wing edge overhead.
    c.strokeStyle = 'rgba(44,30,26,0.92)'; c.lineWidth = 10;
    c.beginPath();
    c.moveTo(W * 0.055, H); c.lineTo(W * 0.17, H * 0.13);
    c.moveTo(W * 0.945, H); c.lineTo(W * 0.83, H * 0.13);
    c.moveTo(W * 0.17, H * 0.13); c.lineTo(W * 0.83, H * 0.13);
    c.stroke();
    c.fillStyle = 'rgba(243,227,194,0.96)';
    c.fillRect(W * 0.20, 0, W * 0.60, H * 0.045);
    c.fillStyle = '#b23a2e';
    c.fillRect(W * 0.20, 0, W * 0.07, H * 0.045);
    c.fillRect(W * 0.73, 0, W * 0.07, H * 0.045);
    // Ring-and-bead sight.
    c.strokeStyle = 'rgba(255,220,150,0.8)'; c.lineWidth = 2;
    c.beginPath(); c.arc(W / 2, H * 0.44, 26, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(W / 2, H * 0.44, 3, 0, Math.PI * 2); c.fillStyle = '#ffcd5a'; c.fill();
  }

  // ---- screens ---------------------------------------------------------------
  button(s, id, x, y, w, h, label, primary = false, size = 19) {
    const c = this.ctx;
    const hover = s.mouse && s.mouse.x * this.W > x && s.mouse.x * this.W < x + w &&
                  s.mouse.y * this.H > y && s.mouse.y * this.H < y + h;
    const g = c.createLinearGradient(0, y, 0, y + h);
    if (primary) { g.addColorStop(0, hover ? '#e8643c' : '#cf5230'); g.addColorStop(1, hover ? '#b23a2e' : '#9c3226'); }
    else { g.addColorStop(0, hover ? 'rgba(90,58,48,0.95)' : 'rgba(52,36,36,0.92)'); g.addColorStop(1, 'rgba(36,24,26,0.94)'); }
    c.beginPath(); c.roundRect(x, y, w, h, 13); c.fillStyle = g; c.fill();
    c.strokeStyle = primary ? 'rgba(255,214,150,0.95)' : 'rgba(255,205,140,0.55)';
    c.lineWidth = hover ? 2.4 : 1.5; c.stroke();
    this.text(label, x + w / 2, y + h / 2 + 1, size, '#fff3da', 'center', 800);
    s.buttons.push({ id, x: x / this.W, y: y / this.H, w: w / this.W, h: h / this.H });
  }

  drawTitle(s) {
    const { W, H } = this;
    // Soft darkening on the left so the title reads over the canyon.
    const g = this.ctx.createLinearGradient(0, 0, W * 0.72, 0);
    g.addColorStop(0, 'rgba(24,10,18,0.72)'); g.addColorStop(1, 'rgba(24,10,18,0)');
    this.ctx.fillStyle = g; this.ctx.fillRect(0, 0, W, H);
    this.text('✉  AIR MAIL · EST. 1927', 64, 92, 16, '#ffcd8a', 'left', 800);
    this.text('CANYON', 60, 158, 92, '#fff3da', 'left', 800, 'Georgia, serif');
    this.text('POST', 60, 242, 92, '#ffb36b', 'left', 800, 'Georgia, serif');
    this.text('A sunset mail run in a canvas-and-wire biplane.', 64, 300, 19, 'rgba(255,233,201,0.94)', 'left', 600);
    this.text('Thread the golden rings down the canyon, then', 64, 330, 19, 'rgba(255,233,201,0.94)', 'left', 600);
    this.text('grease her onto the dirt strip before dark.', 64, 360, 19, 'rgba(255,233,201,0.94)', 'left', 600);
    MISSIONS.forEach((m, i) => {
      const y = 404 + i * 74;
      const sel = s.selected === i;
      this.panel(60, y, 470, 62, 14, sel ? 0.82 : 0.58);
      if (sel) {
        this.ctx.strokeStyle = '#ffcd5a'; this.ctx.lineWidth = 2.4;
        this.ctx.beginPath(); this.ctx.roundRect(60, y, 470, 62, 14); this.ctx.stroke();
      }
      this.text(`${i + 1}`, 92, y + 31, 26, sel ? '#ffcd5a' : 'rgba(255,220,170,0.7)', 'center', 800, 'Georgia, serif');
      this.text(m.short, 122, y + 22, 19, '#fff3da', 'left', 800);
      this.text(`${m.rings} rings · fuel ${m.fuel}%${m.wind ? ` · wind ${Math.round(m.wind * 1.944)} kt` : ' · calm air'}`,
        122, y + 45, 14.5, 'rgba(255,226,180,0.85)', 'left', 600);
      if (s.best[i] != null) this.text(`BEST ${s.best[i]}`, 510, y + 31, 14.5, '#8fd68a', 'right', 800);
      s.buttons.push({ id: `mission${i}`, x: 60 / W, y: y / H, w: 470 / W, h: 62 / H });
    });
    this.button(s, 'fly', 60, 404 + 3 * 74 + 6, 220, 56, '✈  FLY  (Enter)', true, 20);
    this.button(s, 'help', 296, 404 + 3 * 74 + 6, 160, 56, 'HOW TO FLY', false, 17);
    this.text('Arrows / WASD fly · mouse steers · W/S throttle', W - 64, H - 26, 14.5, 'rgba(255,233,201,0.75)', 'right', 600);
  }

  drawBriefing(s) {
    const { W, H } = this;
    const m = MISSIONS[s.selected];
    this.ctx.fillStyle = 'rgba(20,9,16,0.45)'; this.ctx.fillRect(0, 0, W, H);
    this.panel(W / 2 - 330, H / 2 - 238, 660, 476, 20, 0.88);
    this.text('FLIGHT BRIEFING', W / 2, H / 2 - 192, 15, '#ffcd8a', 'center', 800);
    this.text(m.name, W / 2, H / 2 - 152, 33, '#fff3da', 'center', 800, 'Georgia, serif');
    // Wrap the brief by hand at ~52 chars.
    const words = m.brief.split(' ');
    let line = '', ly = H / 2 - 104;
    for (const w of words) {
      if ((line + ' ' + w).length > 52) { this.text(line, W / 2, ly, 18, 'rgba(255,233,201,0.95)', 'center', 600); ly += 27; line = w; }
      else line = line ? line + ' ' + w : w;
    }
    if (line) this.text(line, W / 2, ly, 18, 'rgba(255,233,201,0.95)', 'center', 600);
    const rows = [
      ['Mail rings', `${m.rings}  (radius ${m.ringR} m)`],
      ['Fuel aboard', `${m.fuel}%`],
      ['Wind', m.wind ? `${Math.round(m.wind * 1.944)} kt crosswind${m.gust > 1 ? ' + gusts' : ''}` : 'calm'],
      ['Par time', `${Math.floor(m.par / 60)}:${String(m.par % 60).padStart(2, '0')}`],
      ['Landing', 'dirt strip by the river — gear down (G), slow & level'],
    ];
    rows.forEach(([k, v], i) => {
      const y = H / 2 + 6 + i * 34;
      this.text(k.toUpperCase(), W / 2 - 250, y, 14.5, 'rgba(255,205,140,0.9)', 'left', 800);
      this.text(v, W / 2 + 250, y, 16.5, '#fff3da', 'right', 650);
    });
    this.button(s, 'start', W / 2 - 250, H / 2 + 196, 240, 54, '✈  TAKE OFF', true, 19);
    this.button(s, 'back', W / 2 + 10, H / 2 + 196, 240, 54, 'BACK', false, 17);
  }

  drawHelp(s) {
    const { W, H } = this;
    this.ctx.fillStyle = 'rgba(20,9,16,0.55)'; this.ctx.fillRect(0, 0, W, H);
    this.panel(W / 2 - 360, H / 2 - 262, 720, 524, 20, 0.90);
    this.text('HOW TO FLY', W / 2, H / 2 - 218, 30, '#fff3da', 'center', 800, 'Georgia, serif');
    const rows = [
      ['↑ / ↓  or mouse', 'climb / descend (gentle hands — she stalls)'],
      ['← / →  or A / D', 'bank left / right; bank to turn'],
      ['W / S', 'throttle up / down'],
      ['Q / E', 'rudder — line up the strip'],
      ['F', 'flaps — slower, steeper approach'],
      ['G', 'landing gear up / down'],
      ['Space', 'wheel brakes (on the ground)'],
      ['C', 'chase / cockpit camera'],
      ['P or Esc', 'pause        H  this help        M  mute'],
      ['R', 'restart the mission'],
    ];
    rows.forEach(([k, v], i) => {
      const y = H / 2 - 168 + i * 36;
      this.text(k, W / 2 - 320, y, 16.5, '#ffcd8a', 'left', 800);
      this.text(v, W / 2 - 40, y, 16.5, 'rgba(255,233,201,0.95)', 'left', 600);
    });
    this.text('Golden ring = next gate. Thread it for points; chain rings for combo.',
      W / 2, H / 2 + 196, 16, 'rgba(255,233,201,0.9)', 'center', 650);
    this.text('Land slow (< 85 kt), level and on the strip for the mail bonus.',
      W / 2, H / 2 + 222, 16, 'rgba(255,233,201,0.9)', 'center', 650);
    this.button(s, 'closeHelp', W / 2 - 110, H / 2 + 240 - 14, 220, 50, 'CLOSE  (H)', true, 17);
  }

  drawPause(s) {
    const { W, H } = this;
    this.ctx.fillStyle = 'rgba(20,9,16,0.5)'; this.ctx.fillRect(0, 0, W, H);
    this.panel(W / 2 - 220, H / 2 - 190, 440, 380, 20, 0.90);
    this.text('PAUSED', W / 2, H / 2 - 140, 36, '#fff3da', 'center', 800, 'Georgia, serif');
    this.text('The mail waits. The sun, mostly, does too.', W / 2, H / 2 - 100, 15.5, 'rgba(255,233,201,0.88)', 'center', 600);
    this.button(s, 'resume', W / 2 - 150, H / 2 - 64, 300, 54, 'RESUME  (P)', true, 18);
    this.button(s, 'restart', W / 2 - 150, H / 2 + 2, 300, 54, 'RESTART MISSION  (R)', false, 16);
    this.button(s, 'quit', W / 2 - 150, H / 2 + 68, 300, 54, 'BACK TO TITLE', false, 16);
  }

  drawResults(s) {
    const { W, H } = this;
    const r = s.results;
    this.ctx.fillStyle = 'rgba(20,9,16,0.42)'; this.ctx.fillRect(0, 0, W, H);
    this.panel(W / 2 - 320, H / 2 - 262, 640, 524, 20, 0.90);
    this.text(r.success ? '✉  MAIL DELIVERED' : '✉  THE MAIL DIDN\'T MAKE IT',
      W / 2, H / 2 - 216, 31, r.success ? '#ffe9b8' : '#ff9a7a', 'center', 800, 'Georgia, serif');
    this.text(r.headline, W / 2, H / 2 - 178, 16.5, 'rgba(255,233,201,0.92)', 'center', 600);
    // Grade stamp.
    const c = this.ctx;
    c.save();
    c.translate(W / 2 + 218, H / 2 - 128); c.rotate(-0.16);
    c.strokeStyle = r.success ? '#ffcd5a' : '#e65a50'; c.lineWidth = 3.5;
    c.beginPath(); c.arc(0, 0, 46, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(0, 0, 38, 0, Math.PI * 2); c.lineWidth = 1.4; c.stroke();
    this.text(r.grade, 0, 2, 44, r.success ? '#ffcd5a' : '#ff9a7a', 'center', 800, 'Georgia, serif');
    c.restore();
    const rows = [
      ['Rings threaded', `${r.ringsHit} / ${r.ringsTotal}`, r.ringScore],
      ['Combo bonus', r.bestCombo > 1 ? `best ×${r.bestCombo}` : '—', r.comboScore],
      ['Landing', r.landingLabel, r.landingScore],
      ['Hull remaining', `${Math.round(r.hull)}%`, r.hullScore],
      ['Time bonus', `${Math.floor(r.time / 60)}:${String(Math.floor(r.time % 60)).padStart(2, '0')} (par ${Math.floor(r.par / 60)}:${String(r.par % 60).padStart(2, '0')})`, r.timeScore],
      ['Fuel remaining', `${Math.round(r.fuel)}%`, r.fuelScore],
    ];
    rows.forEach(([k, v, pts], i) => {
      const y = H / 2 - 128 + i * 40;
      this.text(k, W / 2 - 262, y, 17, 'rgba(255,233,201,0.94)', 'left', 650);
      this.text(v, W / 2 + 60, y, 15.5, 'rgba(255,205,140,0.9)', 'right', 600);
      this.text(pts > 0 ? `+${pts}` : '0', W / 2 + 262, y, 17, pts > 0 ? '#8fd68a' : 'rgba(255,233,201,0.55)', 'right', 800);
    });
    c.strokeStyle = 'rgba(255,205,140,0.4)'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(W / 2 - 262, H / 2 + 122); c.lineTo(W / 2 + 262, H / 2 + 122); c.stroke();
    this.text('TOTAL', W / 2 - 262, H / 2 + 152, 19, '#ffd98a', 'left', 800);
    this.text(String(r.total), W / 2 + 262, H / 2 + 152, 30, '#fff3da', 'right', 800, 'Georgia, serif');
    if (r.isBest) this.text('★ NEW BEST FOR THIS MISSION', W / 2, H / 2 + 190, 15, '#8fd68a', 'center', 800);
    if (s.missionIdx < MISSIONS.length - 1 && r.success) {
      this.button(s, 'next', W / 2 - 262, H / 2 + 208, 250, 52, 'NEXT MISSION →', true, 17);
      this.button(s, 'retry', W / 2 + 12, H / 2 + 208, 250, 52, 'FLY AGAIN  (R)', false, 16);
    } else {
      this.button(s, 'retry', W / 2 - 262, H / 2 + 208, 250, 52, 'FLY AGAIN  (R)', true, 17);
      this.button(s, 'quit', W / 2 + 12, H / 2 + 208, 250, 52, 'TITLE', false, 16);
    }
  }

  draw(s) {
    this.t = s.animT;
    s.buttons = [];
    this.setupCamera(s);
    this.drawSky(s);
    this.drawTerrain(s);
    this.drawScenery(s);
    this.drawRings(s);
    this.drawParticles(s);
    { // soft shadow on the ground below the biplane
      const gy = terrainH(s.plane.x, s.plane.z);
      const sp = this.proj(s.plane.x, gy + 0.6, s.plane.z);
      const agl = s.plane.y - gy;
      if (sp && agl < 260) {
        const rad = clamp(this.focal * 6.5 / sp[2], 4, 90);
        this.ctx.beginPath(); this.ctx.ellipse(sp[0], sp[1], rad, rad * 0.32, 0, 0, Math.PI * 2);
        this.ctx.fillStyle = `rgba(40,16,14,${clamp(0.34 - agl * 0.0011, 0.05, 0.34)})`; this.ctx.fill();
      }
    }
    if (!(s.cameraMode === 'cockpit' && s.screen === 'fly')) this.drawPlane(s);
    else this.drawCockpitFrame(s);
    // Warm vignette grade.
    const c = this.ctx;
    const v = c.createRadialGradient(this.W / 2, this.H / 2, this.H * 0.42, this.W / 2, this.H / 2, this.H * 0.95);
    v.addColorStop(0, 'rgba(60,20,10,0)'); v.addColorStop(1, 'rgba(40,12,16,0.38)');
    c.fillStyle = v; c.fillRect(0, 0, this.W, this.H);
    if (s.screen === 'fly' || s.screen === 'pause' || s.screen === 'help') this.drawHUD(s);
    if (s.screen === 'title') this.drawTitle(s);
    else if (s.screen === 'briefing') this.drawBriefing(s);
    else if (s.screen === 'help') this.drawHelp(s);
    else if (s.screen === 'pause') this.drawPause(s);
    else if (s.screen === 'results') this.drawResults(s);
  }
}
