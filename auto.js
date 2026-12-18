// Analyse automatique : segmentation de la pièce dans le plan de la mire et choix du type de mesure.
// Entrées en pixels d'orthophoto ; sorties en mm (repère mire).

/* ---------- Segmentation ---------- */
function otsu(gray, valid) {
  const h = new Float64Array(256); let n = 0;
  for (let i = 0; i < gray.length; i++) if (valid[i]) { h[gray[i]]++; n++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += h[t]; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sB += t * h[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; th = t; }
  }
  return th;
}
function morph(m, W, H, r, dilate) { // carré (2r+1), séparable
  const tmp = new Uint8Array(m.length), out = new Uint8Array(m.length);
  for (let y = 0; y < H; y++) { let run = 0; const row = y * W;
    for (let x = 0; x < W; x++) { let v = dilate ? 0 : 1; for (let k = -r; k <= r; k++) { const xx = x + k; const s = xx < 0 || xx >= W ? (dilate ? 0 : 1) : m[row + xx]; if (dilate ? s : !s) { v = dilate ? 1 : 0; break; } } tmp[row + x] = v; } }
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) { let v = dilate ? 0 : 1; for (let k = -r; k <= r; k++) { const yy = y + k; const s = yy < 0 || yy >= H ? (dilate ? 0 : 1) : tmp[yy * W + x]; if (dilate ? s : !s) { v = dilate ? 1 : 0; break; } } out[y * W + x] = v; }
  return out;
}
function label(m, W, H) { // composantes 4-connexes
  const lab = new Int32Array(m.length), comps = []; const st = new Int32Array(m.length);
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || lab[i]) continue; const id = comps.length + 1; let sp = 0, area = 0, x0 = W, y0 = H, x1 = 0, y1 = 0; st[sp++] = i; lab[i] = id;
    while (sp) { const j = st[--sp], x = j % W, y = (j / W) | 0; area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && m[j - 1] && !lab[j - 1]) { lab[j - 1] = id; st[sp++] = j - 1; } if (x < W - 1 && m[j + 1] && !lab[j + 1]) { lab[j + 1] = id; st[sp++] = j + 1; }
      if (y > 0 && m[j - W] && !lab[j - W]) { lab[j - W] = id; st[sp++] = j - W; } if (y < H - 1 && m[j + W] && !lab[j + W]) { lab[j + W] = id; st[sp++] = j + W; } }
    comps.push({ id, area, x0, y0, x1, y1 });
  }
  return { lab, comps };
}
// Suivi de contour de Moore (8-connexe), sens horaire, centres de pixels
function trace(inside, W, H, start) {
  const D = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];
  const ins = (x, y) => x >= 0 && y >= 0 && x < W && y < H && inside(x, y);
  let px = start % W, py = (start / W) | 0, bx = px - 1, by = py; const sx = px, sy = py, out = [[px + 0.5, py + 0.5]];
  for (let guard = 0; guard < 4 * W * H; guard++) {
    let k = D.findIndex(d => d[0] === bx - px && d[1] === by - py); if (k < 0) k = 0;
    let found = false;
    for (let i = 1; i <= 8; i++) { const d = D[(k + i) % 8], cx = px + d[0], cy = py + d[1];
      if (ins(cx, cy)) { const pb = D[(k + i - 1) % 8]; bx = px + pb[0]; by = py + pb[1]; px = cx; py = cy; found = true; break; } }
    if (!found) break;
    if (px === sx && py === sy) break;
    out.push([px + 0.5, py + 0.5]);
  }
  return out;
}
export function segment(gray, valid, W, H, pxmm) {
  const th = otsu(gray, valid);
  // polarité : la classe majoritaire sur la bordure de zone est le fond
  let bd = 0, bn = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!valid[i]) continue;
    const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1 || !valid[i - 1] || !valid[i + 1] || !valid[i - W] || !valid[i + W];
    if (edge) { bn++; if (gray[i] < th) bd++; } }
  const darkFg = bd / Math.max(1, bn) < 0.5;
  let m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = valid[i] && (darkFg ? gray[i] < th : gray[i] >= th) ? 1 : 0;
  const r = Math.max(1, Math.round(0.6 * pxmm));
  m = morph(morph(m, W, H, r, false), W, H, r, true); // ouverture
  m = morph(morph(m, W, H, r, true), W, H, r, false); // fermeture
  for (let i = 0; i < m.length; i++) if (!valid[i]) m[i] = 0;
  const { lab, comps } = label(m, W, H);
  if (!comps.length) return null;
  const c = comps.reduce((a, b) => b.area > a.area ? b : a);
  if (c.area < 150 * pxmm * pxmm) return null;
  let touches = false, start = -1;
  for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const i = y * W + x; if (lab[i] !== c.id) continue; if (start < 0) start = i;
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || !valid[i - 1] || !valid[i + 1] || !valid[i - W] || !valid[i + W]) touches = true; }
  const isC = (x, y) => lab[y * W + x] === c.id;
  const outer = trace(isC, W, H, start);
  // trous : composantes de fond dans la boîte englobante, hors bordure
  const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1, bg = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) bg[y * bw + x] = lab[(y + c.y0) * W + x + c.x0] === c.id ? 0 : 1;
  const L2 = label(bg, bw, bh), holes = [];
  for (const h of L2.comps) {
    if (h.x0 === 0 || h.y0 === 0 || h.x1 === bw - 1 || h.y1 === bh - 1 || h.area < 4 * pxmm * pxmm) continue;
    let st = -1; for (let i = 0; i < bg.length && st < 0; i++) if (L2.lab[i] === h.id) st = i;
    const pts = trace((x, y) => L2.lab[y * bw + x] === h.id, bw, bh, st).map(p => [p[0] + c.x0, p[1] + c.y0]);
    holes.push(pts);
  }
  return { outer, holes, touches, darkFg, area: c.area / (pxmm * pxmm) };
}

/* ---------- Géométrie ---------- */
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function smooth(P, k = 2) { const n = P.length; return P.map((_, i) => { let x = 0, y = 0; for (let j = -k; j <= k; j++) { const q = P[(i + j + n) % n]; x += q[0]; y += q[1]; } return [x / (2 * k + 1), y / (2 * k + 1)]; }); }
function resample(P, step) { const out = [P[0]]; let acc = 0; for (let i = 1; i <= P.length; i++) { const a = P[i - 1], b = P[i % P.length]; acc += dist(a, b); if (acc >= step) { out.push(b); acc = 0; } } return out; }
function polyStats(P) {
  let A = 0, cx = 0, cy = 0, per = 0;
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], cr = a[0] * b[1] - b[0] * a[1]; A += cr; cx += (a[0] + b[0]) * cr; cy += (a[1] + b[1]) * cr; per += dist(a, b); }
  A /= 2; cx /= 6 * A; cy /= 6 * A;
  let sxx = 0, sxy = 0, syy = 0; P.forEach(p => { const dx = p[0] - cx, dy = p[1] - cy; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; });
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), u = [Math.cos(th), Math.sin(th)], n = [-u[1], u[0]];
  let l1 = 0, l2 = 0, s0 = 1e9, s1 = -1e9, t0 = 1e9, t1 = -1e9; P.forEach(p => { const dx = p[0] - cx, dy = p[1] - cy, s = dx * u[0] + dy * u[1], t = dx * n[0] + dy * n[1]; l1 += s * s; l2 += t * t; s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t); });
  return { A: Math.abs(A), per, c: [cx, cy], u, n, elong: Math.sqrt(l1 / Math.max(l2, 1e-9)), ext: (s1 - s0) / Math.max(t1 - t0, 1e-9) };
}
function radial(P, c, N = 720) {
  const r = new Float64Array(N).fill(-1);
  for (const p of P) { const a = Math.atan2(p[1] - c[1], p[0] - c[0]), k = ((Math.round(a / (2 * Math.PI) * N) % N) + N) % N, d = dist(p, c); if (d > r[k]) r[k] = d; }
  for (let k = 0; k < N; k++) if (r[k] < 0) { let a = k, b = k; while (r[(a + N) % N] < 0) a--; while (r[b % N] < 0) b++; const ra = r[(a + N) % N], rb = r[b % N]; r[k] = ra + (rb - ra) * (k - a) / (b - a); }
  return r;
}
function spectrum(r, kmax) {
  const N = r.length; let m = 0; r.forEach(v => m += v); m /= N; const amp = new Float64Array(kmax + 1);
  for (let k = 1; k <= kmax; k++) { let re = 0, im = 0; for (let i = 0; i < N; i++) { const a = 2 * Math.PI * k * i / N, v = r[i] - m; re += v * Math.cos(a); im -= v * Math.sin(a); } amp[k] = 2 * Math.hypot(re, im) / N; }
  return { mean: m, amp };
}
function douglas(P, eps) {
  if (P.length < 4) return P.slice();
  // fermé : couper aux deux points les plus éloignés
  let i0 = 0, i1 = 0, dm = 0; for (let i = 0; i < P.length; i += Math.max(1, P.length / 64 | 0)) for (let j = i + 1; j < P.length; j += Math.max(1, P.length / 64 | 0)) { const d = dist(P[i], P[j]); if (d > dm) { dm = d; i0 = i; i1 = j; } }
  const rec = (A) => { const a = A[0], b = A[A.length - 1], L = dist(a, b) || 1e-9; let im = 0, d = 0; for (let i = 1; i < A.length - 1; i++) { const p = A[i], dd = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / L; if (dd > d) { d = dd; im = i; } } return d > eps ? rec(A.slice(0, im + 1)).slice(0, -1).concat(rec(A.slice(im))) : [a, b]; };
  const A = P.slice(i0, i1 + 1), B = P.slice(i1).concat(P.slice(0, i0 + 1));
  return rec(A).slice(0, -1).concat(rec(B).slice(0, -1));
}
const ringPts = (P, n) => { const step = P.length / n; return Array.from({ length: n }, (_, i) => P[Math.floor(i * step)]); };

/* ---------- Classification ---------- */
export function classify(seg) {
  const outer = resample(smooth(seg.outer, 2), 0.4), st = polyStats(outer);
  const holes = seg.holes.map(h => resample(smooth(h, 1), 0.3)).filter(h => h.length >= 8).map(h => { const s = polyStats(h), r = radial(h, s.c, 180); let m = 0, v = 0; r.forEach(x => m += x); m /= r.length; r.forEach(x => v += (x - m) ** 2); return { pts: h, c: s.c, r: m, round: Math.sqrt(v / r.length) / m < 0.06 && s.elong < 1.15 }; });
  const roundHoles = holes.filter(h => h.round);
  const r = radial(outer, st.c), sp = spectrum(r, 300);
  let cv = 0; r.forEach(v => cv += (v - sp.mean) ** 2); cv = Math.sqrt(cv / r.length) / sp.mean;
  const amps = Array.from(sp.amp.slice(6)).sort((a, b) => a - b), med = amps[amps.length >> 1] || 1e-9;
  let kz = 6; for (let k = 6; k <= 300; k++) if (sp.amp[k] > sp.amp[kz]) kz = k;
  const info = { elong: st.elong, cv, z: kz, toothRatio: sp.amp[kz] / med, area: st.A };
  const C = []; // candidats, du plus probable au moins probable
  const holeMeas = roundHoles.map(h => ({ type: 'diam', mm: ringPts(h.pts, 24) }));
  // Engrenage : signature radiale périodique marquée
  if (st.elong < 1.25 && sp.amp[kz] / med > 8 && sp.amp[kz] > 0.012 * sp.mean && kz >= 8) {
    const N = r.length, sorted = Array.from(r).sort((a, b) => a - b), rTip = sorted[Math.floor(N * 0.97)];
    const tips = [0, 1, 2].map(j => { const a0 = j * 2 * Math.PI / 3; let best = null, bd = 1e9;
      for (const p of outer) { const rr = dist(p, st.c); if (rr < rTip * 0.985) continue; let da = Math.abs(Math.atan2(p[1] - st.c[1], p[0] - st.c[0]) - a0); da = Math.min(da, 2 * Math.PI - da); if (da < bd) { bd = da; best = p; } } return best; });
    if (tips.every(Boolean)) C.push({ kind: 'gear', label: 'Engrenage', detail: { z: kz, da: 2 * rTip }, meas: [{ type: 'gear', mm: tips, extra: { z: kz } }, ...holeMeas] });
  }
  if (cv < 0.025 && st.elong < 1.12) C.push({ kind: 'diam', label: 'Pièce ronde', detail: { D: 2 * sp.mean }, meas: [{ type: 'diam', mm: ringPts(outer, 36) }, ...holeMeas] });
  if (st.ext >= 1.6) {
    const prof = shaftProfile(outer, st);
    if (prof) C.push({ kind: 'profil', label: 'Arbre (révolution)', detail: { n: prof.n, L: prof.L }, meas: [{ type: 'profil', mm: prof.pts }] });
  }
  const poly = douglas(outer, 0.5);
  C.push({ kind: 'contour', label: 'Pièce plate (contour)', detail: { n: poly.length }, meas: [{ type: 'contour', mm: poly }, ...holeMeas] });
  return { candidates: C, info, touches: seg.touches };
}
function shaftProfile(P, st) {
  const { c, u, n } = st, bins = new Map(), step = 0.5;
  for (const p of P) { const s = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1], t = (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1], k = Math.round(s / step); const b = bins.get(k) || { lo: 1e9, hi: -1e9 }; b.lo = Math.min(b.lo, t); b.hi = Math.max(b.hi, t); bins.set(k, b); }
  const ks = [...bins.keys()].sort((a, b) => a - b), k0 = ks[0], k1 = ks[ks.length - 1];
  const lo = [], hi = []; for (let k = k0; k <= k1; k++) { const b = bins.get(k); lo.push(b ? b.lo : NaN); hi.push(b ? b.hi : NaN); }
  const fill = a => { for (let i = 0; i < a.length; i++) if (isNaN(a[i])) a[i] = a[i - 1] ?? a.find(v => !isNaN(v)); return a; }; fill(lo); fill(hi);
  const med = (a, i, h = 2) => { const w = []; for (let j = -h; j <= h; j++) w.push(a[Math.min(a.length - 1, Math.max(0, i + j))]); return w.sort((x, y) => x - y)[h]; };
  const w = hi.map((_, i) => med(hi, i) - med(lo, i)), N = w.length;
  // paliers : zones où la largeur varie peu
  const flat = w.map((_, i) => i >= 3 && i < N - 3 && Math.abs(w[i + 3] - w[i - 3]) < 0.8);
  const plat = []; let a = -1;
  for (let i = 0; i <= N; i++) { if (i < N && flat[i]) { if (a < 0) a = i; } else if (a >= 0) { if ((i - a) * step >= 3) plat.push([a, i - 1]); a = -1; } }
  if (!plat.length) return null;
  const S = i => (k0 + i) * step, pts = [], at = (i, s) => { const m = (med(hi, i) + med(lo, i)) / 2, half = (med(hi, i) - med(lo, i)) / 2; return [[c[0] + s * u[0] + (m + half) * n[0], c[1] + s * u[1] + (m + half) * n[1]], [c[0] + s * u[0] + (m - half) * n[0], c[1] + s * u[1] + (m - half) * n[1]]]; };
  // extrémités : position de la face d'about au niveau de l'axe (milieu de l'arête d'extrémité), moins sensible à la perspective
  const endS = (ip, dir) => { const m = (med(hi, ip) + med(lo, ip)) / 2, half = (med(hi, ip) - med(lo, ip)) / 2; let e = dir < 0 ? 1e9 : -1e9;
    for (const p of P) { const s = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1], t = (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1]; if (Math.abs(t - m) < 0.25 * half) e = dir < 0 ? Math.min(e, s) : Math.max(e, s); }
    return Math.abs(e) < 1e8 ? e : (dir < 0 ? S(0) : S(N - 1)); };
  const sStart = endS((plat[0][0] + plat[0][1]) >> 1, -1), sEnd = endS((plat[plat.length - 1][0] + plat[plat.length - 1][1]) >> 1, 1);
  plat.forEach(([i, j], q) => {
    const mid = (i + j) >> 1; // largeur du palier mesurée en son milieu
    // épaulement net : si la transition avec le palier voisin fait moins de 6 mm, la marche est placée en son milieu
    const prev = plat[q - 1], next = plat[q + 1];
    const sA = q === 0 ? sStart + 0.3 : (S(i) - S(prev[1]) < 6 ? (S(i) + S(prev[1])) / 2 + 0.05 : S(i));
    const sB = q === plat.length - 1 ? sEnd - 0.3 : (S(next[0]) - S(j) < 6 ? (S(j) + S(next[0])) / 2 - 0.05 : S(j));
    if (sB - sA > 2) { pts.push(...at(mid, sA)); pts.push(...at(mid, sB)); } else pts.push(...at(mid, (sA + sB) / 2));
  });
  return { pts, n: pts.length / 2, L: sEnd - sStart };
}
