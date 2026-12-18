// MGH Mesure · relevé dimensionnel par photo, mire ArUco, plans 2D et modèle 3D
let THREE = null, OrbitControls = null; // chargés à la demande (onglet 3D)
async function load3D() { if (THREE) return true; try { THREE = await import('three'); ({ OrbitControls } = await import('three/addons/controls/OrbitControls.js')); return true; } catch (e) { console.error(e); return false; } }
import { I18N } from './i18n.js';
import { segment, classify } from './auto.js';
import { GUIDE } from './guide.js';

const VERSION = '1.3.0';
const G = window.G, AR = window.AR;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];

/* ---------- i18n ---------- */
let LANG = localStorage.getItem('mgh-lang') || (navigator.language || 'fr').slice(0, 2);
if (!['fr', 'nl', 'en'].includes(LANG)) LANG = 'fr';
function t(fr, vars) {
  let s = (LANG !== 'fr' && I18N[fr] && I18N[fr][LANG]) || fr;
  if (vars) for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
  return s;
}
function applyLang() {
  document.documentElement.lang = LANG; $('#lang').value = LANG;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walk.nextNode())) {
    if (n.__fr === undefined) { const s = n.nodeValue.trim(); if (!s || !I18N[s]) continue; n.__fr = s; n.__raw = n.nodeValue; }
    n.nodeValue = n.__raw.replace(n.__fr, t(n.__fr));
  }
}
const fmt = (v, d = 1) => (v == null || !isFinite(v)) ? '?' : v.toLocaleString(LANG === 'en' ? 'en-GB' : LANG === 'nl' ? 'nl-BE' : 'fr-BE', { minimumFractionDigits: d, maximumFractionDigits: d });

/* ---------- Mire ---------- */
const MIRES = {
  a4: { name: 'Mire A4', POS: { 0: [12, 12], 1: [166, 12], 2: [166, 253], 3: [12, 253] }, MS: 32, rect: [0, 0, 210, 297], zone: [14, 47, 196, 236], pdf: 'MGH_Mire_mesure_A4.pdf' },
  latte: { name: 'Latte', POS: { 10: [0, 3], 11: [48, 3], 12: [96, 3], 13: [144, 3], 14: [192, 3], 15: [240, 3] }, MS: 30, rect: [-6, 0, 276, 44], zone: [-40, -170, 316, 214], pdf: 'MGH_Mire_latte.pdf' }
};
const CTRL = 150;
const mireOf = () => MIRES[S.mire] || MIRES.a4;

/* ---------- État ---------- */
const S = {
  img: null, W: 0, H: 0, Hm: null, Hi: null, manual: false, quality: null, markers: [],
  meas: [], tool: 'nav', cur: [], view: { s: 1, tx: 0, ty: 0 }, seq: 0,
  dossier: { id: null, client: '', site: '', ref: '' },
  model: { kind: 'rev', src: {}, rev: { sections: [], bore: 0 }, ext: { t: 10, holes: true }, gear: { z: 20, m: 2, b: 20, bore: 0, alpha: 20 }, hull: { res: 110 } },
  orthoDirty: true, ortho: null, views: [], vi: -1, role: 'dessus', rot: 0, flip: false, sil: null, nextMode: 'new'
};
// Champs propres à chaque vue (photo) d'un même objet
const VKEYS = ['img', 'W', 'H', 'imgData', 'Hm', 'Hi', 'manual', 'quality', 'markers', 'mire', 'pose', 'fExif', 'meas', 'orthoDirty', 'ortho', 'lastAuto', 'sil', 'view', 'role', 'rot', 'flip'];
const ROLES = { dessus: 'Dessus', face: 'Face', cote: 'Côté', libre: 'Libre' };
function stashView() { const v = S.views[S.vi]; if (v) VKEYS.forEach(k => v[k] = S[k]); }
function inView(v, fn) { // exécute fn dans le contexte d'une autre vue, puis restaure
  if (v === S.views[S.vi]) { const r = fn(); stashView(); return r; }
  stashView(); const save = {}; VKEYS.forEach(k => { save[k] = S[k]; S[k] = v[k]; });
  try { return fn(); } finally { VKEYS.forEach(k => { v[k] = S[k]; S[k] = save[k]; }); }
}
function allMeas() { stashView(); return S.views.flatMap((v, i) => (v.meas || []).map(m => ({ m, v, i }))); }
function findMeas(id) { return allMeas().find(x => x.m.id == id); }
const kCorr = () => { const v = parseFloat($('#iCtrl').value); return v > 50 ? v / CTRL : 1; };
const toMM0 = p => { const q = G.apply(S.Hm, p); const k = S.manual ? 1 : kCorr(); return [q[0] * k, q[1] * k]; };
// Pose caméra (K[r1 r2 t]) à partir de l'homographie plan mire -> image et d'une focale en px
function computePose() {
  S.pose = null; if (!S.Hm || S.manual) return;
  const k = kCorr(), Hp = G.mul(S.Hi, [[1 / k, 0, 0], [0, 1 / k, 0], [0, 0, 1]]);
  const cx = S.W / 2, cy = S.H / 2, A = G.mul([[1, 0, -cx], [0, 1, -cy], [0, 0, 1]], Hp);
  const h1 = [A[0][0], A[1][0], A[2][0]], h2 = [A[0][1], A[1][1], A[2][1]], h3 = [A[0][2], A[1][2], A[2][2]];
  let f = S.fExif, src = 'EXIF';
  if (!f) { const mx = Math.max(S.W, S.H), n = v => v.map(x => x / mx);
    const g1 = n(h1.slice(0, 2)).concat([h1[2]]), g2 = n(h2.slice(0, 2)).concat([h2[2]]); // pixels normalisés pour le conditionnement
    const e = [[g1[0] * g2[0] + g1[1] * g2[1], g1[2] * g2[2]], [g1[0] ** 2 + g1[1] ** 2 - g2[0] ** 2 - g2[1] ** 2, g1[2] ** 2 - g2[2] ** 2]].map(([a, b]) => { const l = Math.hypot(a, b) || 1; return [a / l, b / l]; });
    const w = -(e[0][0] * e[0][1] + e[1][0] * e[1][1]) / (e[0][0] ** 2 + e[1][0] ** 2), f2 = w > 0 ? mx * mx / w : -1;
    const tilt = Math.hypot(h1[2], h2[2]) * mx / Math.hypot(h1[0], h1[1]);
    if (f2 > 0 && tilt > 1.2 && Math.sqrt(f2) > 0.4 * mx && Math.sqrt(f2) < 4 * mx) { f = Math.sqrt(f2); src = 'mire'; } else { f = 0.78 * mx; src = 'défaut'; } }
  const Ki = v => [v[0] / f, v[1] / f, v[2]];
  const a = Ki(h1), b = Ki(h2), c = Ki(h3), l = 2 / (Math.hypot(...a) + Math.hypot(...b));
  let r1 = a.map(x => x * l), r2 = b.map(x => x * l), tt = c.map(x => x * l);
  if (tt[2] < 0) { r1 = r1.map(x => -x); r2 = r2.map(x => -x); tt = tt.map(x => -x); }
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  const R = [r1, r2, r3]; // lignes = colonnes de la rotation (R^T)
  const C = [0, 1, 2].map(i => -(R[i][0] * tt[0] + R[i][1] * tt[1] + R[i][2] * tt[2]));
  S.pose = { f, src, R, C, t: tt, dist: Math.abs(C[2]) };
}
function rayOf(p) { const { f, R, C } = S.pose, v = [(p[0] - S.W / 2) / f, (p[1] - S.H / 2) / f, 1]; return { C, d: [0, 1, 2].map(i => R[i][0] * v[0] + R[i][1] * v[1] + R[i][2] * v[2]) }; }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// distance d'un rayon image à l'axe 3D (origine o, direction u, hauteur h) : rayon exact d'un cylindre tangent
function rayAxisDist(p, o, u, h) { const { C, d } = rayOf(p), A = [o[0], o[1], Math.sign(C[2]) * h], U = [u[0], u[1], 0], n = cross(d, U), l = Math.hypot(...n); return Math.abs((A[0] - C[0]) * n[0] + (A[1] - C[1]) * n[1] + (A[2] - C[2]) * n[2]) / l; }
function toMM(p, h) {
  if (!h || !S.pose) return toMM0(p);
  const { f, R, C } = S.pose, v = [(p[0] - S.W / 2) / f, (p[1] - S.H / 2) / f, 1];
  const d = [0, 1, 2].map(i => R[i][0] * v[0] + R[i][1] * v[1] + R[i][2] * v[2]);
  const zh = Math.sign(C[2]) * h, s = (zh - C[2]) / d[2];
  return [C[0] + s * d[0], C[1] + s * d[1]];
}
const toImg = (q, h) => {
  if (h && S.pose) { const { f, R, C, t: tt } = S.pose, Z = Math.sign(C[2]) * h; const X = [0, 1, 2].map(i => R[0][i] * q[0] + R[1][i] * q[1] + R[2][i] * Z + tt[i]); return [f * X[0] / X[2] + S.W / 2, f * X[1] / X[2] + S.H / 2]; }
  const k = S.manual ? 1 : kCorr(); return G.apply(S.Hi, [q[0] / k, q[1] / k]); };

/* ---------- UI de base ---------- */
function toast(msg, ms = 2200) { const e = $('#toast'); e.textContent = msg; e.style.display = 'block'; clearTimeout(e._t); e._t = setTimeout(() => e.style.display = 'none', ms); }
function dialog(title, html, onOk) {
  const d = $('#dlg'); $('#dlgT').textContent = title; $('#dlgB').innerHTML = html;
  $('#dlgC').textContent = t('Annuler'); $('#dlgOk').textContent = t('Valider');
  $('#dlgOk').onclick = () => { if (onOk(d) !== false) d.close(); };
  $('#dlgC').onclick = () => d.close();
  d.showModal(); const i = d.querySelector('input'); if (i) setTimeout(() => i.focus(), 50);
}
function download(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
const baseName = () => ['MGH', S.dossier.client, S.dossier.ref].filter(Boolean).join('_').replace(/[^\p{L}\p{N}_.-]+/gu, '-') || 'MGH_releve';

$$('#nav button').forEach(b => b.onclick = () => {
  $$('#nav button').forEach(x => x.classList.toggle('on', x === b));
  $$('section.view').forEach(v => v.classList.toggle('on', v.id === b.dataset.v));
  if (b.dataset.v === 'v-mesure') { resize(); }
  if (b.dataset.v === 'v-plan') renderPlan();
  if (b.dataset.v === 'v-3d') { build3D(); }
});
$('#lang').onchange = e => { LANG = e.target.value; localStorage.setItem('mgh-lang', LANG); applyLang(); refreshAll(); if ($('#guide').style.display === 'flex') openGuide(); };
$('#ver').textContent = 'MGH Mesure v' + VERSION;

/* ---------- Chargement photo ---------- */
$('#bCam').onclick = () => $('#fCam').click();
$('#bImp').onclick = () => $('#fImp').click();
$('#bNew').onclick = () => { S.nextMode = 'new'; $('#fCam').click(); };
[['#bMire', 'latte'], ['#bMireA4', 'a4'], ['#bMire2', 'latte'], ['#bMireA42', 'a4']].forEach(([id, k]) => $(id).onclick = () => { const a = document.createElement('a'); a.href = MIRES[k].pdf; a.download = MIRES[k].pdf; a.click(); });
['#fCam', '#fImp'].forEach(s => $(s).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadFile(f); });

async function fileToCanvas(blob, max = 3200) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(blob); }); }
  const w = bmp.width, h = bmp.height, sc = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * sc); c.height = Math.round(h * sc);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); return c;
}
function exifFocal35(buf) {
  try {
    const v = new DataView(buf); if (v.getUint16(0) !== 0xFFD8) return null; let o = 2;
    while (o < v.byteLength - 4) {
      const mk = v.getUint16(o), len = v.getUint16(o + 2);
      if (mk === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
        const T = o + 10, le = v.getUint16(T) === 0x4949, u16 = x => v.getUint16(x, le), u32 = x => v.getUint32(x, le);
        const ifd = (off, want) => { const n = u16(T + off); for (let i = 0; i < n; i++) { const e = T + off + 2 + i * 12; if (u16(e) === want) return e; } return null; };
        const ex = ifd(u32(T + 4), 0x8769); if (!ex) return null; const e = ifd(u32(ex + 8), 0xA405); return e ? u16(e + 8) : null;
      }
      o += 2 + len;
    }
  } catch { } return null;
}
async function loadFile(f, keep) {
  toast(t('Analyse de la photo…'), 4000);
  const f35 = exifFocal35(await f.slice(0, 262144).arrayBuffer());
  const mode = S.views.length ? S.nextMode : 'new'; S.nextMode = 'new';
  const canvas = await fileToCanvas(f);
  if (mode === 'new') { S.views = []; S.vi = -1; S.seq = 0; S.model.src = {}; S.dossier.id = null; S.dossier.ref = ''; $('#iRef').value = ''; $('#dossierName').textContent = S.dossier.client || ''; }
  else stashView();
  const role = mode === 'new' ? 'dessus' : (S.pendingRole || 'libre');
  S.views.push({}); S.vi = S.views.length - 1;
  Object.assign(S, { img: canvas, W: canvas.width, H: canvas.height, imgData: null, meas: [], cur: [], sil: null, lastAuto: null, ortho: null, role, rot: 0, flip: false, pose: null, markers: [], quality: null, Hm: null, Hi: null, manual: false });
  S.fExif = f35 ? f35 / 43.27 * Math.hypot(S.W, S.H) : null; stashView(); renderViews();
  S.orthoDirty = true;
  $('#empty').style.display = 'none';
  fitView();
  setTimeout(() => { detect(); stashView(); draw(); renderList(); renderViews(); if (!keep && autoOn() && S.Hm && !S.manual) setTimeout(() => autoAnalyse(), 50); }, 30);
}

/* ---------- Détection ArUco et homographie ---------- */
function detect() {
  const sc = Math.min(1, 2000 / Math.max(S.W, S.H));
  const c = document.createElement('canvas'); c.width = Math.round(S.W * sc); c.height = Math.round(S.H * sc);
  const x = c.getContext('2d'); x.drawImage(S.img, 0, 0, c.width, c.height);
  let ms = [];
  try { ms = new AR.Detector({ dictionaryName: 'ARUCO_MIP_36h12', maxHammingDistance: 4 }).detect(x.getImageData(0, 0, c.width, c.height)); } catch (e) { console.error(e); }
  const best = {};
  const allIds = Object.assign({}, MIRES.a4.POS, MIRES.latte.POS);
  for (const m of ms) if (m.id in allIds && (!best[m.id] || m.hammingDistance < best[m.id].hammingDistance)) best[m.id] = m;
  const cnt = k => Object.values(best).filter(m => m.id in MIRES[k].POS).length;
  S.mire = cnt('latte') > cnt('a4') ? 'latte' : 'a4';
  for (const id in best) if (!(id in mireOf().POS)) delete best[id];
  S.markers = Object.values(best).map(m => ({ id: m.id, c: m.corners.map(p => [p.x / sc, p.y / sc]) }));
  S.manual = false;
  if (!S.markers.length) { S.Hm = null; S.quality = null; updateChip(); toast(t('Mire non détectée : utilisez « Échelle manuelle » ou reprenez la photo.'), 5000); return; }
  const src = [], dst = [];
  for (const m of S.markers) { const [x0, y0] = mireOf().POS[m.id], s = mireOf().MS; [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]].forEach((p, i) => { src.push(m.c[i]); dst.push(p); }); }
  S.Hm = G.homography(src, dst); S.Hi = G.inv3(S.Hm);
  let e = 0; src.forEach((p, i) => e += G.dist(G.apply(S.Hm, p), dst[i]) ** 2);
  S.quality = { n: S.markers.length, rms: Math.sqrt(e / src.length) };
  computePose(); updateChip();
  if (S.markers.length < Object.keys(mireOf().POS).length) toast(t('{n}/{N} repères détectés : précision réduite hors de la zone couverte.', { n: S.markers.length, N: Object.keys(mireOf().POS).length }), 4500);
}
function updateChip() {
  const c = $('#chip');
  if (!S.img) { c.style.display = 'none'; return; }
  c.style.display = 'block';
  if (S.manual) { c.textContent = t('Échelle manuelle'); c.style.color = 'var(--warn)'; return; }
  if (!S.quality) { c.textContent = t('Mire non détectée'); c.style.color = 'var(--ko)'; return; }
  const q = S.quality, ok = q.n === Object.keys(mireOf().POS).length && q.rms < 0.5;
  c.textContent = t(mireOf().name) + ' ' + t('{n}/{N} · écart {r} mm', { n: q.n, N: Object.keys(mireOf().POS).length, r: fmt(q.rms, 2) }) + (S.pose ? ' · ' + t('prise de vue') + ' ' + fmt(S.pose.dist / 10, 0) + ' cm' : '');
  c.style.color = ok ? 'var(--ok)' : 'var(--warn)';
}

/* ---------- Outils de mesure ---------- */
const TOOLS = {
  dist: { n: 2, label: 'Distance', hint: 'Touchez les 2 extrémités.' },
  diam: { n: 3, label: 'Diamètre', hint: 'Touchez 3 points sur le cercle (bord, alésage, poulie).' },
  angle: { n: 3, label: 'Angle', hint: 'Touchez un point, le sommet, puis un second point.' },
  gear: { n: 3, label: 'Engrenage', hint: 'Touchez 3 sommets de dents (cercle de tête).' },
  profil: { n: 0, label: 'Profil arbre', hint: 'Pour chaque section : bord haut puis bord bas. Terminer à la fin.' },
  contour: { n: 0, label: 'Contour', hint: 'Touchez les sommets du contour dans l\'ordre. Terminer pour fermer.' },
  scale: { n: 2, label: 'Échelle manuelle', hint: 'Touchez les 2 extrémités d\'une cote connue.' }
};
const PREFIX = { dist: 'L', diam: 'Ø', angle: 'A', gear: 'Z', profil: 'P', contour: 'C' };
$$('#tools button[data-t]').forEach(b => b.onclick = () => setTool(b.dataset.t));
$('#bAuto').onclick = () => autoAnalyse();
function setTool(tl) {
  S.tool = tl; S.cur = [];
  $$('#tools button[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === tl));
  const h = $('#hint'); if (tl !== 'nav' && S.img) { h.textContent = t(TOOLS[tl].hint); h.style.display = 'block'; } else h.style.display = 'none';
  updateDone(); draw();
}
function updateDone() {
  const tl = S.tool, n = S.cur.length;
  $('#bDone').style.display = (tl === 'profil' && n >= 4 && n % 2 === 0) || (tl === 'contour' && n >= 3) ? 'inline-block' : 'none';
}
$('#bDone').onclick = () => finish();
$('#bUndo').onclick = () => { if (S.cur.length) S.cur.pop(); else if (S.meas.length) { S.meas.pop(); renderList(); } updateDone(); draw(); };

function addPoint(p) {
  if (S.tool === 'nav') return;
  if (S.tool !== 'scale' && !S.Hm) { toast(t('Échelle inconnue : définissez d\'abord une échelle manuelle.')); return; }
  S.cur.push(p); const T = TOOLS[S.tool];
  if (T.n && S.cur.length >= T.n) finish();
  updateDone(); draw();
}
function finish() {
  const tl = S.tool, pts = S.cur.slice(); S.cur = [];
  if (tl === 'scale') {
    dialog(t('Échelle manuelle'), `<label class="f">${t('Longueur réelle (mm)')}<input id="dL" type="number" step="0.1"></label><div class="small" style="margin-top:6px">${t('Sans mire, la photo doit être prise parfaitement d\'aplomb.')}</div>`, d => {
      const L = parseFloat(d.querySelector('#dL').value); if (!(L > 0)) return false;
      const s = L / G.dist(pts[0], pts[1]);
      S.Hm = [[s, 0, 0], [0, s, 0], [0, 0, 1]]; S.Hi = G.inv3(S.Hm); S.manual = true; S.orthoDirty = true;
      updateChip(); renderList(); draw(); setTool('nav');
    });
    return;
  }
  const m = { id: ++S.seq, type: tl, pts, extra: {} };
  if (tl === 'gear') {
    const c = calc(m);
    dialog(t('Engrenage'), `<div class="small">${t('Diamètre de tête mesuré')} : <b>${fmt(c.da)} mm</b></div><label class="f">${t('Nombre de dents z')}<input id="dZ" type="number" min="6" step="1"></label><label class="f">${t('Largeur de denture b (mm), facultatif')}<input id="dB" type="number" step="0.5"></label><label class="small" style="display:block;margin-top:8px"><input type="checkbox" id="dFlat" checked> ${t('Roue posée à plat : sommets mesurés à la hauteur b')}</label>`, d => {
      const z = parseInt(d.querySelector('#dZ').value); if (!(z >= 6)) return false;
      m.extra.z = z; const b = parseFloat(d.querySelector('#dB').value); if (b > 0) { m.extra.b = b; if (d.querySelector('#dFlat').checked) m.extra.h = b; }
      S.meas.push(m); after(m);
    });
    draw(); return;
  }
  S.meas.push(m); after(m);
}
function after(m) {
  S.model.src[m.type === 'profil' ? 'rev' : m.type === 'contour' ? 'ext' : m.type === 'gear' ? 'gear' : '_'] = m.id;
  if (m.type === 'profil') S.model.rev.sections = calc(m).sections.map(s => ({ x: +s.x.toFixed(1), D: +s.D.toFixed(1) }));
  if (m.type === 'gear') { const c = calc(m); Object.assign(S.model.gear, { z: m.extra.z, m: c.mStd, b: m.extra.b || S.model.gear.b }); }
  renderList(); draw(); updateDone();
}

/* ---------- Calculs ---------- */
function profil(P, rd, raw) {
  const pairs = []; for (let i = 0; i + 1 < P.length; i += 2) pairs.push([P[i], P[i + 1]]);
  const mids = pairs.map(([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  let u, o = [0, 0]; mids.forEach(p => { o[0] += p[0] / mids.length; o[1] += p[1] / mids.length; });
  if (mids.length >= 2) { // axe par ACP des milieux
    let sxx = 0, sxy = 0, syy = 0; mids.forEach(p => { const dx = p[0] - o[0], dy = p[1] - o[1]; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; });
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy); u = [Math.cos(th), Math.sin(th)];
  } else { const d = [pairs[0][1][0] - pairs[0][0][0], pairs[0][1][1] - pairs[0][0][1]], l = Math.hypot(...d); u = [d[1] / l, -d[0] / l]; }
  const nrm = [-u[1], u[0]];
  const sec = pairs.map(([a, b], i) => ({ x: (mids[i][0] - mids[0][0]) * u[0] + (mids[i][1] - mids[0][1]) * u[1], D: rd ? rd(raw[2 * i], o, u) + rd(raw[2 * i + 1], o, u) : Math.abs((a[0] - b[0]) * nrm[0] + (a[1] - b[1]) * nrm[1]) }));
  const x0 = Math.min(...sec.map(s => s.x)); sec.forEach(s => s.x -= x0); sec.sort((a, b) => a.x - b.x);
  return { sec, u, mids };
}

const hOf = m => (m.extra && m.extra.h) || 0;
function calc(m) {
  let P = m.pts.map(p => toMM(p, hOf(m)));
  switch (m.type) {
    case 'dist': { const v = G.dist(P[0], P[1]); return { v, txt: fmt(v) + ' mm' }; }
    case 'diam': { const c = G.circleFit(P); return c ? { c: c.c, r: c.r, v: 2 * c.r, txt: 'Ø ' + fmt(2 * c.r) + ' mm' } : { txt: '?' }; }
    case 'angle': { const v = G.angle(P[0], P[1], P[2]); return { v, txt: fmt(v) + '°' }; }
    case 'gear': {
      const c = G.circleFit(P); if (!c) return { txt: '?' };
      const da = 2 * c.r, z = m.extra.z;
      if (!z) return { c: c.c, da, txt: 'da ' + fmt(da) + ' mm' };
      const mod = da / (z + 2), mStd = G.nearestModule(mod), d = mStd * z;
      return { c: c.c, da, z, mod, mStd, d, df: d - 2.5 * mStd, txt: `z ${z} · da ${fmt(da)} · m ≈ ${fmt(mod, 2)} → m ${fmt(mStd, mStd % 1 ? 3 : 0)}` };
    }
    case 'profil': {
      let hAx = hOf(m); const auto = !m.extra.h && S.pose && P.length >= 2;
      if (auto) { let Dm = 0; for (let i = 0; i + 1 < P.length; i += 2) Dm = Math.max(Dm, G.dist(P[i], P[i + 1])); hAx = Dm / 2; }
      let res;
      for (let it = 0; it < (S.pose ? 6 : 1); it++) {
        P = m.pts.map(p => toMM(p, hAx));
        res = profil(P, S.pose ? (p, o, u) => rayAxisDist(p, o, u, hAx) : null, m.pts);
        if (!auto) break; hAx = Math.max(...res.sec.map(s => s.D)) / 2;
      }
      m._hAx = hAx; const { sec, u, mids } = res;
      const L = sec[sec.length - 1].x, Dmax = Math.max(...sec.map(s => s.D));
      return { sections: sec, u, origin: mids[0], L, hAx, txt: t('{n} sections · L {L} mm · Ø max {D} mm', { n: sec.length, L: fmt(L), D: fmt(Dmax) }) };
    }
    case 'contour': {
      let A = 0, per = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; A += a[0] * b[1] - b[0] * a[1]; per += G.dist(a, b); }
      const xs = P.map(p => p[0]), ys = P.map(p => p[1]);
      return { poly: P, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), txt: t('{n} sommets · {w} × {h} mm · périmètre {p} mm', { n: P.length, w: fmt(Math.max(...xs) - Math.min(...xs)), h: fmt(Math.max(...ys) - Math.min(...ys)), p: fmt(per) }) };
    }
  }
  return { txt: '' };
}
const hTag = m => { const h = m.type === 'profil' ? m._hAx : hOf(m); return h ? ` <span class="small">· h ${fmt(h, 0)}${m.type === 'profil' && !m.extra.h ? ' auto' : ''}</span>` : ''; };
const mName = m => (PREFIX[m.type] === 'Ø' ? 'D' : PREFIX[m.type]) + m.id;

function renderList() {
  const L = $('#list');
  L.innerHTML = S.meas.map(m => `<div class="m"><span class="n">${mName(m)}</span><span class="v">${t(TOOLS[m.type].label)} · <b>${calc(m).txt}</b>${hTag(m)}</span><button data-h="${m.id}" title="h">h</button><button data-del="${m.id}">✕</button></div>`).join('');
  L.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { S.meas = S.meas.filter(m => m.id != b.dataset.del); renderList(); draw(); });
  L.querySelectorAll('[data-h]').forEach(b => b.onclick = () => {
    const m = S.meas.find(x => x.id == b.dataset.h); if (!S.pose) return toast(t('Correction de hauteur indisponible sans mire détectée.'));
    dialog(t('Hauteur au-dessus de la mire'), `<label class="f">${t(m.type === 'profil' ? 'Hauteur de l\'axe (mm), vide = automatique (arbre posé sur la mire)' : 'Hauteur du plan mesuré (mm)')}<input id="dH" type="number" step="0.5" value="${m.extra.h || ''}"></label>`, d => { const v = parseFloat(d.querySelector('#dH').value); m.extra.h = v > 0 ? v : 0; if (m.type === 'profil') after(m); else { renderList(); draw(); } });
  });
  S.orthoDirty = true;
}

/* ---------- Rendu canvas ---------- */
const cv = $('#cv'), ctx = cv.getContext('2d'), stage = $('#stage');
let DPR = 1;
function resize() { DPR = window.devicePixelRatio || 1; cv.width = stage.clientWidth * DPR; cv.height = stage.clientHeight * DPR; draw(); }
window.addEventListener('resize', () => { resize(); if (r3) r3.resize(); });
if (window.ResizeObserver) { new ResizeObserver(() => resize()).observe(stage); new ResizeObserver(() => { if (r3) r3.resize(); }).observe($('#three')); }
function fitView() { const w = stage.clientWidth, h = stage.clientHeight, s = Math.min(w / S.W, h / S.H); S.view = { s, tx: (w - S.W * s) / 2, ty: (h - S.H * s) / 2 }; resize(); }
const sc = p => [p[0] * S.view.s + S.view.tx, p[1] * S.view.s + S.view.ty];
const unsc = q => [(q[0] - S.view.tx) / S.view.s, (q[1] - S.view.ty) / S.view.s];
const BLUE = '#24346C', GREY = '#98999B';

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  if (!S.img) return;
  const v = S.view;
  ctx.setTransform(DPR * v.s, 0, 0, DPR * v.s, DPR * v.tx, DPR * v.ty);
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(S.img, 0, 0);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  // repères détectés
  ctx.strokeStyle = '#2E7D32'; ctx.lineWidth = 2;
  for (const m of S.markers) { ctx.beginPath(); m.c.forEach((p, i) => { const q = sc(p); i ? ctx.lineTo(...q) : ctx.moveTo(...q); }); ctx.closePath(); ctx.stroke(); }
  for (const m of S.meas) drawMeas(m, calc(m));
  // points en cours
  ctx.strokeStyle = '#B71C1C'; ctx.fillStyle = '#B71C1C';
  if (S.cur.length > 1 && (S.tool === 'contour' || S.tool === 'dist' || S.tool === 'angle')) { ctx.beginPath(); S.cur.forEach((p, i) => { const q = sc(p); i ? ctx.lineTo(...q) : ctx.moveTo(...q); }); ctx.stroke(); }
  S.cur.forEach(p => dot(p, '#B71C1C'));
}
function dot(p, col = BLUE) { const q = sc(p); ctx.beginPath(); ctx.arc(q[0], q[1], 5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = col; ctx.stroke(); ctx.beginPath(); ctx.arc(q[0], q[1], 1.2, 0, 7); ctx.fillStyle = col; ctx.fill(); }
function label(p, txt) {
  const q = sc(p); ctx.font = '600 13px Barlow, Arial'; const w = ctx.measureText(txt).width;
  ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillRect(q[0] + 8, q[1] - 22, w + 10, 20);
  ctx.fillStyle = BLUE; ctx.fillText(txt, q[0] + 13, q[1] - 7);
}
function polyMM(ptsMM, close, h) { ctx.beginPath(); ptsMM.forEach((p, i) => { const q = sc(toImg(p, h)); i ? ctx.lineTo(...q) : ctx.moveTo(...q); }); if (close) ctx.closePath(); ctx.stroke(); }
const circlePts = (c, r, n = 96) => Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos(i * 2 * Math.PI / n), c[1] + r * Math.sin(i * 2 * Math.PI / n)]);
function drawMeas(m, c) {
  ctx.strokeStyle = BLUE; ctx.lineWidth = 2; ctx.setLineDash([]);
  const P = m.pts, nm = mName(m);
  if (m.type === 'dist') { ctx.beginPath(); ctx.moveTo(...sc(P[0])); ctx.lineTo(...sc(P[1])); ctx.stroke(); label([(P[0][0] + P[1][0]) / 2, (P[0][1] + P[1][1]) / 2], nm + ' ' + c.txt); }
  if ((m.type === 'diam' || m.type === 'gear') && c.c) {
    const hh = hOf(m); polyMM(circlePts(c.c, (c.r || c.da / 2)), true, hh);
    if (m.type === 'gear' && c.d) { ctx.setLineDash([8, 3, 2, 3]); ctx.strokeStyle = GREY; polyMM(circlePts(c.c, c.d / 2), true, hh); ctx.setLineDash([]); }
    label(toImg(m.type === 'diam' ? [c.c[0], c.c[1] - c.r] : c.c, hh), nm + ' ' + (m.type === 'diam' ? c.txt : 'da ' + fmt(c.da) + (c.mStd ? ' · m ' + fmt(c.mStd, c.mStd % 1 ? 3 : 0) : '')));
  }
  if (m.type === 'angle') { ctx.beginPath(); ctx.moveTo(...sc(P[0])); ctx.lineTo(...sc(P[1])); ctx.lineTo(...sc(P[2])); ctx.stroke(); label(P[1], nm + ' ' + c.txt); }
  if (m.type === 'profil') {
    for (let i = 0; i + 1 < P.length; i += 2) { ctx.beginPath(); ctx.moveTo(...sc(P[i])); ctx.lineTo(...sc(P[i + 1])); ctx.stroke(); }
    if (c.sections) { ctx.setLineDash([10, 4, 2, 4]); ctx.strokeStyle = GREY; const o = c.origin, x0 = Math.min(0, ...c.sections.map(s => s.x)); polyMM([[o[0] - 10 * c.u[0], o[1] - 10 * c.u[1]], [o[0] + (c.L + 10) * c.u[0], o[1] + (c.L + 10) * c.u[1]]], false, c.hAx); ctx.setLineDash([]); }
    label(P[0], nm);
  }
  if (m.type === 'contour') { polyMM(c.poly, true, hOf(m)); label(P[0], nm); }
  if (P.length > 8 && (m.type === 'diam' || m.type === 'gear')) P.forEach(p => { const q = sc(p); ctx.beginPath(); ctx.arc(q[0], q[1], 2.2, 0, 7); ctx.fillStyle = BLUE; ctx.fill(); });
  else P.forEach(p => dot(p));
}

/* ---------- Interaction tactile ---------- */
const ptrs = new Map(); let gest = null;
function hitPoint(q) {
  let best = null, bd = 24;
  const test = (arr, owner) => arr.forEach((p, i) => { const d = G.dist(sc(p), q); if (d < bd) { bd = d; best = { arr, i, owner }; } });
  test(S.cur, null); S.meas.forEach(m => test(m.pts, m)); return best;
}
const evPos = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
stage.addEventListener('pointerdown', e => {
  if (!S.img || e.target.closest('#empty')) return;
  stage.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, evPos(e));
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; gest = { type: 'pinch', d: G.dist(a, b), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; $('#loupe').style.display = 'none'; return; }
  const q = evPos(e), h = hitPoint(q);
  gest = h ? { type: 'drag', h, q0: q, moved: false, off: [sc(h.arr[h.i])[0] - q[0], sc(h.arr[h.i])[1] - q[1]] } : { type: 'pending', q0: q, last: q };
  if (h) loupe(sc(h.arr[h.i]));
});
stage.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !gest) return; ptrs.set(e.pointerId, evPos(e)); const q = evPos(e);
  if (gest.type === 'pinch' && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], d = G.dist(a, b), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const f = d / gest.d, v = S.view, ns = Math.max(0.02, Math.min(40, v.s * f)), rf = ns / v.s;
    v.tx = c[0] - (gest.c[0] - v.tx) * rf; v.ty = c[1] - (gest.c[1] - v.ty) * rf; v.s = ns; gest.d = d; gest.c = c; draw(); return;
  }
  if (gest.type === 'drag') { if (!gest.moved && G.dist(q, gest.q0) < 5) return; gest.moved = true; const p = [q[0] + gest.off[0], q[1] + gest.off[1]]; gest.h.arr[gest.h.i] = unsc(p); draw(); loupe(p); return; }
  if (gest.type === 'pending' && G.dist(q, gest.q0) > 8) gest.type = 'pan';
  if (gest.type === 'pan') { S.view.tx += q[0] - gest.last[0]; S.view.ty += q[1] - gest.last[1]; gest.last = q; draw(); }
});
function endPtr(e) {
  if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId);
  if (gest && gest.type === 'pending' && ptrs.size === 0) addPoint(unsc(gest.q0));
  if (gest && gest.type === 'drag') { $('#loupe').style.display = 'none'; if (!gest.moved && S.tool !== 'nav' && ptrs.size === 0) addPoint(unsc(gest.q0)); else renderList(); draw(); }
  if (ptrs.size === 0) gest = null; else if (gest && gest.type === 'pinch') gest = { type: 'pan', last: [...ptrs.values()][0] };
}
stage.addEventListener('pointerup', endPtr); stage.addEventListener('pointercancel', endPtr);
stage.addEventListener('wheel', e => { if (!S.img) return; e.preventDefault(); const q = evPos(e), v = S.view, f = Math.exp(-e.deltaY * 0.0015), ns = v.s * f; v.tx = q[0] - (q[0] - v.tx) * f; v.ty = q[1] - (q[1] - v.ty) * f; v.s = ns; draw(); }, { passive: false });
function loupe(q) {
  const L = $('#loupe'), lc = L.getContext('2d'), Z = 5, R = 130;
  L.style.display = 'block'; const right = q[0] < 160 && q[1] < 160; L.style.left = right ? 'auto' : '8px'; L.style.right = right ? '8px' : 'auto';
  const p = unsc(q), half = R / (Z * S.view.s) / 2 * 2; // demi-largeur en px image
  const sz = R / Z / S.view.s * 1;
  lc.setTransform(1, 0, 0, 1, 0, 0); lc.fillStyle = '#fff'; lc.fillRect(0, 0, 260, 260);
  lc.save(); lc.beginPath(); lc.arc(130, 130, 130, 0, 7); lc.clip();
  lc.imageSmoothingEnabled = false;
  lc.drawImage(S.img, p[0] - sz, p[1] - sz, 2 * sz, 2 * sz, 0, 0, 260, 260);
  lc.strokeStyle = '#B71C1C'; lc.lineWidth = 1.5; lc.beginPath(); lc.moveTo(130, 100); lc.lineTo(130, 160); lc.moveTo(100, 130); lc.lineTo(160, 130); lc.stroke();
  lc.restore();
}



/* ---------- Vues multiples d'un même objet ---------- */
function renderViews() {
  const box = $('#views'); if (!box) return;
  box.style.display = S.views.length ? 'flex' : 'none';
  box.innerHTML = S.views.map((v, i) => `<button data-vw="${i}" class="${i === S.vi ? 'on' : ''}">${i + 1} · ${t(ROLES[v.role] || 'Libre')}${v.sil ? ' ◆' : ''}</button>`).join('') + `<button id="bAddView" style="border-style:dashed">+ ${t('Vue')}</button>`;
  box.querySelectorAll('[data-vw]').forEach(b => b.onclick = () => { const i = +b.dataset.vw; if (i === S.vi) editView(); else useView(i); });
  $('#bAddView').onclick = addView;
}
function useView(i) {
  stashView(); S.vi = i; const v = S.views[i]; VKEYS.forEach(k => S[k] = v[k]); S.cur = [];
  if (!S.view || !S.view.s) fitView(); else resize();
  updateChip(); renderList(); renderViews(); draw();
}
const roleSelect = (cur) => `<select id="vRole">${Object.keys(ROLES).map(r => `<option value="${r}" ${r === cur ? 'selected' : ''}>${t(ROLES[r])}</option>`).join('')}</select>`;
function addView() {
  const used = new Set(S.views.map(v => v.role)), next = ['dessus', 'face', 'cote'].find(r => !used.has(r)) || 'libre';
  dialog(t('Ajouter une vue'), `<label class="f">${t('Type de vue')}${roleSelect(next)}</label>
    <label class="f">${t('Source')}<select id="vSrc"><option value="cam">${t('Prendre une photo')}</option><option value="imp">${t('Importer')}</option></select></label>
    <div class="small" style="margin-top:8px">${t('Dessus : pièce posée normalement. Face : pièce basculée sur sa face arrière. Côté : pièce posée sur son extrémité. Garder l\'axe principal de la pièce parallèle à la latte ou au bord long de la feuille. Voir le guide, section 10.')}</div>`, d => {
    S.pendingRole = d.querySelector('#vRole').value; S.nextMode = 'view';
    (d.querySelector('#vSrc').value === 'cam' ? $('#fCam') : $('#fImp')).click();
  });
}
function editView() {
  dialog(t('Vue') + ' ' + (S.vi + 1), `<label class="f">${t('Type de vue')}${roleSelect(S.role)}</label>
    <label class="f">${t('Rotation pour la reconstruction 3D')}<select id="vRot">${[0, 90, 180, 270].map(a => `<option value="${a}" ${a === S.rot ? 'selected' : ''}>${a}°</option>`).join('')}</select></label>
    <label class="small" style="display:block;margin-top:8px"><input type="checkbox" id="vFlip" ${S.flip ? 'checked' : ''}> ${t('Miroir')}</label>
    <div class="row" style="margin-top:10px"><button class="btn sec small" id="vSil">${t('Recalculer la silhouette')}</button>${S.views.length > 1 ? `<button class="btn sec small" id="vDel" style="color:var(--ko);border-color:var(--ko)">${t('Supprimer la vue')}</button>` : ''}</div>`, d => {
    S.role = d.querySelector('#vRole').value; S.rot = +d.querySelector('#vRot').value; S.flip = d.querySelector('#vFlip').checked; stashView(); renderViews();
  });
  $('#vSil').onclick = () => { const ok = segView(); stashView(); renderViews(); draw(); toast(ok ? t('Silhouette mise à jour.') : t('Aucune pièce détectée : contraste insuffisant ou pièce trop petite.'), 3000); };
  const del = $('#vDel'); if (del) del.onclick = () => { if (!confirm(t('Supprimer cette vue et ses mesures ?'))) return; $('#dlg').close(); const i = S.vi; S.views.splice(i, 1); S.vi = -1; useView(Math.max(0, i - 1)); };
}

/* ---------- Reconstruction 3D multi-vues (silhouettes croisées) ---------- */
// Repère objet : X = axe principal (parallèle à la mire), Y = profondeur, Z = hauteur.
// Dessus -> (X, Y), Face -> (X, Z), Côté -> (Y, Z). Profondeur de chaque vue : Dessus Z, Face Y, Côté X.
const AXES = { dessus: ['X', 'Y'], face: ['X', 'Z'], cote: ['Y', 'Z'] };
const DEPTH = { dessus: 'Z', face: 'Y', cote: 'X' };
function hullViews() {
  stashView(); const out = {};
  S.views.forEach(v => { if (AXES[v.role] && !out[v.role] && v.Hm && !v.manual) out[v.role] = v; });
  for (const r in out) if (!out[r].sil) inView(out[r], () => segView());
  for (const r in out) if (!out[r].sil) delete out[r];
  return out;
}
const xfP = (v, p) => { let [u, w] = p; if (v.flip) u = -u; for (let a = 0; a < v.rot; a += 90) [u, w] = [w, -u]; return [u, w]; };
// Silhouettes ramenées au plan de mi-épaisseur de chaque vue (correction de perspective au premier ordre), puis croisées
function hullData() {
  const V = hullViews(), roles = Object.keys(V); if (roles.length < 2) return null;
  const h = { dessus: 0, face: 0, cote: 0 }, ext = { X: 0, Y: 0, Z: 0 }; let polys = {};
  for (let it = 0; it < 4; it++) {
    polys = {};
    for (const r of roles) {
      const v = V[r], P = inView(v, () => [v.sil.outer, ...v.sil.holes].map(R => R.map(p => xfP(v, toMM(p, h[r])))));
      const xs = P[0].map(p => p[0]), ys = P[0].map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), norm = P.map(R => R.map(p => [p[0] - x0, p[1] - y0]));
      polys[r] = { outer: norm[0], holes: norm.slice(1), w: Math.max(...xs) - x0, h: Math.max(...ys) - y0, x0, y0 };
    }
    const acc = { X: [], Y: [], Z: [] }; for (const r of roles) { acc[AXES[r][0]].push(polys[r].w); acc[AXES[r][1]].push(polys[r].h); }
    for (const a in acc) ext[a] = acc[a].length ? acc[a].reduce((x, y) => x + y) / acc[a].length : ext[a];
    for (const r of roles) h[r] = ext[DEPTH[r]] / 2;
  }
  const spread = {}; for (const a of ['X', 'Y', 'Z']) { const vv = roles.flatMap(r => AXES[r].map((ax, j) => ax === a ? (j ? polys[r].h : polys[r].w) : null)).filter(x => x != null); spread[a] = vv.length > 1 ? Math.max(...vv) - Math.min(...vv) : 0; }
  return { polys, ext, roles, spread };
}
function rasterPoly(poly, nu, nv, c) {
  const cv = document.createElement('canvas'); cv.width = nu; cv.height = nv; const x = cv.getContext('2d');
  x.setTransform(1 / c, 0, 0, 1 / c, 1, 1); x.beginPath();
  const path = P => P.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]));
  path(poly.outer); x.closePath(); poly.holes.forEach(H => { path(H); x.closePath(); }); x.fillStyle = '#000'; x.fill('evenodd');
  const d = x.getImageData(0, 0, nu, nv).data, m = new Uint8Array(nu * nv); for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 127 ? 1 : 0; return m;
}
async function hullGeometry(res) {
  const D = hullData(); if (!D) return null;
  const { edgeTable, triTable } = await import('three/addons/objects/MarchingCubes.js');
  const { X, Y, Z } = D.ext, c = Math.max(X, Y, Z) / res, nx = Math.ceil(X / c) + 3, ny = Math.ceil(Y / c) + 3, nz = Math.ceil(Z / c) + 3;
  const ax = { X: nx, Y: ny, Z: nz }, masks = {};
  for (const r of D.roles) masks[r] = rasterPoly(D.polys[r], ax[AXES[r][0]], ax[AXES[r][1]], c);
  let f = new Float32Array(nx * ny * nz); const id = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let on = 1;
    if (masks.dessus && !masks.dessus[i + nx * j]) on = 0;
    else if (masks.face && !masks.face[i + nx * k]) on = 0;
    else if (masks.cote && !masks.cote[j + ny * k]) on = 0;
    f[id(i, j, k)] = on;
  }
  // lissage léger 3x3x3 pour une surface régulière
  const g = new Float32Array(f.length);
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { let sum = 0; for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += f[id(i + di, j + dj, k + dk)]; g[id(i, j, k)] = sum / 27; }
  f = g; const pos = [], CO = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], ED = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  const val = new Float32Array(8), vl = new Array(12);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let ci = 0; for (let q = 0; q < 8; q++) { val[q] = f[id(i + CO[q][0], j + CO[q][1], k + CO[q][2])]; if (val[q] > 0.5) ci |= 1 << q; }
    const e = edgeTable[ci]; if (!e) continue;
    for (let q = 0; q < 12; q++) if (e & (1 << q)) { const [a, b] = ED[q], t_ = (0.5 - val[a]) / (val[b] - val[a] || 1e-9); vl[q] = [0, 1, 2].map(d => (([i, j, k][d] + CO[a][d] + t_ * (CO[b][d] - CO[a][d])) - 1) * c); }
    for (let q = ci * 16; triTable[q] !== -1; q += 3) pos.push(...vl[triTable[q]], ...vl[triTable[q + 2]], ...vl[triTable[q + 1]]);
  }
  let geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  try { const { mergeVertices } = await import('three/addons/utils/BufferGeometryUtils.js'); geo = mergeVertices(geo, c * 1e-3); } catch { }
  geo.rotateX(Math.PI / 2); // hauteur de la pièce vers le haut de la vue 3D (Z croît vers le haut des photos Face et Côté)
  geo.userData.hull = D; return geo;
}

/* ---------- Analyse automatique ---------- */
const autoOn = () => { try { return localStorage.getItem('mgh-auto') !== '0'; } catch { return true; } };
function segView() { // silhouette de la pièce dans la vue active, en mm (plan de la mire) ; mémorise S.sil en pixels image
  if (!S.img || !S.Hm || S.manual) return null;
    const M = mireOf(), [zx0, zy0, zx1, zy1] = M.zone, r = Math.min(3, 1300 / Math.max(zx1 - zx0, zy1 - zy0));
    const W = Math.round((zx1 - zx0) * r), H = Math.round((zy1 - zy0) * r);
    if (!S.imgData) S.imgData = S.img.getContext('2d').getImageData(0, 0, S.W, S.H);
    const src = S.imgData.data, SW = S.W, SH = S.H, Hi = S.Hi, gray = new Uint8Array(W * H), valid = new Uint8Array(W * H);
    const ex = S.mire === 'latte' ? [M.rect[0] - 3, M.rect[1] - 3, M.rect[2] + 3, M.rect[3] + 3] : null, mg = 4;
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      const X = zx0 + u / r, Y = zy0 + v / r; if (ex && X > ex[0] && X < ex[2] && Y > ex[1] && Y < ex[3]) continue;
      const w = Hi[2][0] * X + Hi[2][1] * Y + Hi[2][2], x = (Hi[0][0] * X + Hi[0][1] * Y + Hi[0][2]) / w, y = (Hi[1][0] * X + Hi[1][1] * Y + Hi[1][2]) / w;
      if (!(w > 0) || x < mg || y < mg || x >= SW - mg || y >= SH - mg) continue;
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, i0 = (yi * SW + xi) * 4, i1 = i0 + SW * 4, j = v * W + u;
      const g = i => 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
      gray[j] = (g(i0) * (1 - fx) + g(i0 + 4) * fx) * (1 - fy) + (g(i1) * (1 - fx) + g(i1 + 4) * fx) * fy; valid[j] = 1;
    }
    const seg = segment(gray, valid, W, H, r);
    if (!seg) { S.sil = null; return null; }
    const k = kCorr(), ph = p => [(zx0 + p[0] / r) * k, (zy0 + p[1] / r) * k];
    seg.outer = seg.outer.map(ph); seg.holes = seg.holes.map(h => h.map(ph));
    const im = P => P.filter((_, i) => i % 2 === 0).map(q => toImg(q, 0));
    S.sil = { outer: im(seg.outer), holes: seg.holes.map(im), touches: seg.touches };
    return seg;
}
function autoAnalyse() {
  if (!S.img) return;
  if (!S.Hm || S.manual) return toast(t('Analyse automatique : la mire doit être détectée sur la photo.'), 3500);
  toast(t('Analyse de la pièce…'), 3000);
  setTimeout(() => {
    const seg = segView(); stashView(); renderViews();
    if (!seg) return toast(t('Aucune pièce détectée : contraste insuffisant ou pièce trop petite.'), 4000);
    const res = classify(seg); S.lastAuto = res; proposeAuto(res);
  }, 30);
}
function candText(c) {
  const d = c.detail; if (c.kind === 'gear') return `z ${d.z} · da ${fmt(d.da)} mm`;
  if (c.kind === 'diam') return `Ø ${fmt(d.D)} mm`; if (c.kind === 'profil') return t('{n} sections · L {L} mm', { n: d.n, L: fmt(d.L) });
  return t('{n} sommets', { n: d.n });
}
function proposeAuto(res) {
  const C = res.candidates, holes = C[C.length - 1].meas.length - 1;
  const html = `<div class="small" style="margin-bottom:6px">${t('Type de mesure proposé selon la forme détectée :')}</div>` +
    C.map((c, i) => `<label style="display:flex;gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid var(--line)"><input type="radio" name="ac" value="${i}" ${i ? '' : 'checked'}><span><b style="color:var(--blue)">${t(c.label)}</b><br><span class="small">${candText(c)}</span></span></label>`).join('') +
    (holes ? `<div class="small" style="margin-top:6px">${t('{n} alésage(s) détecté(s), mesurés en diamètre.', { n: holes })}</div>` : '') +
    (res.touches ? `<div class="warn">${t('La pièce touche le bord de la zone analysée : contour possiblement incomplet.')}</div>` : '') +
    `<div class="small" style="margin-top:6px">${t('Les points restent ajustables à la loupe après validation.')}</div>`;
  dialog(t('Analyse automatique'), html, d => applyAuto(C[+d.querySelector('input[name=ac]:checked').value]));
}
function applyAuto(c) {
  S.meas = S.meas.filter(m => !(m.extra && m.extra.auto));
  const created = [];
  for (const q of c.meas) {
    const m = { id: ++S.seq, type: q.type, pts: q.mm.map(p => toImg(p, 0)), extra: Object.assign({ auto: true }, q.extra || {}) };
    S.meas.push(m); created.push(m);
  }
  const main = created[0];
  if (main.type === 'gear') { after(main); S.model.kind = 'gear'; toast(t('Roue posée à plat : renseignez h = largeur b avec le bouton « h » pour corriger la hauteur.'), 5000); }
  else if (main.type === 'profil') { after(main); S.model.kind = 'rev'; }
  else if (main.type === 'contour') { S.model.src.ext = main.id; S.model.kind = 'ext'; }
  $$('#seg3d button').forEach(x => x.classList.toggle('on', x.dataset.k === S.model.kind));
  setTool('nav'); renderList(); draw();
}

/* ---------- Orthophoto (photo redressée dans le plan de la mire) ---------- */
function measBBoxMM() {
  const k = S.manual ? 1 : kCorr();
  const rc = mireOf().rect; let pts = S.manual ? [] : [[rc[0] * k, rc[1] * k], [rc[2] * k, rc[3] * k]];
  S.meas.forEach(m => { const c = calc(m); m.pts.forEach(p => pts.push(toMM(p, m.type === 'profil' ? (c.hAx || 0) : hOf(m)))); if (c.c) { const r = c.r || c.da / 2; pts.push([c.c[0] - r, c.c[1] - r], [c.c[0] + r, c.c[1] + r]); } });
  if (!pts.length) pts = [[0, 0], [100, 100]];
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), pad = 15;
  let x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, x1 = Math.max(...xs) + pad, y1 = Math.max(...ys) + pad;
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}
function buildOrtho() {
  if (!S.orthoDirty && S.ortho) return S.ortho;
  const bb = measBBoxMM(), r = Math.min(6, 2200 / Math.max(bb.w, bb.h));
  const W = Math.round(bb.w * r), H = Math.round(bb.h * r);
  if (!S.imgData) S.imgData = S.img.getContext('2d').getImageData(0, 0, S.W, S.H);
  const src = S.imgData.data, SW = S.W, SH = S.H;
  const k = S.manual ? 1 : kCorr(), Hi = S.Hi;
  const out = new ImageData(W, H), o = out.data;
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
    const X = (bb.x0 + u / r) / k, Y = (bb.y0 + v / r) / k;
    const w = Hi[2][0] * X + Hi[2][1] * Y + Hi[2][2];
    const x = (Hi[0][0] * X + Hi[0][1] * Y + Hi[0][2]) / w, y = (Hi[1][0] * X + Hi[1][1] * Y + Hi[1][2]) / w;
    const j = (v * W + u) * 4;
    if (x < 0 || y < 0 || x >= SW - 1 || y >= SH - 1) { o[j] = o[j + 1] = o[j + 2] = 255; o[j + 3] = 255; continue; }
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, i0 = (yi * SW + xi) * 4, i1 = i0 + SW * 4;
    for (let c = 0; c < 3; c++) o[j + c] = (src[i0 + c] * (1 - fx) + src[i0 + 4 + c] * fx) * (1 - fy) + (src[i1 + c] * (1 - fx) + src[i1 + 4 + c] * fx) * fy;
    o[j + 3] = 255;
  }
  const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(out, 0, 0);
  S.ortho = { bb, url: c.toDataURL('image/jpeg', 0.85) }; S.orthoDirty = false; return S.ortho;
}

/* ---------- Plans 2D (SVG / DXF) ---------- */
let planMode = 'photo', lastPlan = null;
$$('#segPlan button').forEach(b => b.onclick = () => { planMode = b.dataset.m; $$('#segPlan button').forEach(x => x.classList.toggle('on', x === b)); renderPlan(); });
$('#cbOrtho').onchange = renderPlan;
$('#bPlanPiece').onclick = () => { planMode = 'piece'; $$('#segPlan button').forEach(x => x.classList.toggle('on', x.dataset.m === 'piece')); $('#nav [data-v="v-plan"]').click(); };

// Petite bibliothèque de dessin : entités communes SVG + DXF
function Drawing() { this.e = []; }
Drawing.prototype.line = function (a, b, o = {}) { this.e.push({ k: 'line', a, b, ...o }); };
Drawing.prototype.circle = function (c, r, o = {}) { this.e.push({ k: 'circle', c, r, ...o }); };
Drawing.prototype.poly = function (P, close, o = {}) { for (let i = 0; i < P.length - (close ? 0 : 1); i++) this.line(P[i], P[(i + 1) % P.length], o); };
Drawing.prototype.text = function (p, s, h, o = {}) { this.e.push({ k: 'text', p, s, h, ...o }); };
Drawing.prototype.arc = function (c, r, a0, a1, o = {}) { this.e.push({ k: 'arc', c, r, a0, a1, ...o }); };
// Cote linéaire entre a et b, décalée de off (perpendiculaire)
Drawing.prototype.dim = function (a, b, off, txt, h) {
  const d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(...d); if (L < 1e-6) return; const u = [d[0] / L, d[1] / L], n = [-u[1], u[0]];
  const A = [a[0] + n[0] * off, a[1] + n[1] * off], B = [b[0] + n[0] * off, b[1] + n[1] * off], s = Math.sign(off) || 1, ex = h * 0.6;
  this.line(a, [A[0] + n[0] * ex * s, A[1] + n[1] * ex * s], { l: 'COTES', w: 0.18 }); this.line(b, [B[0] + n[0] * ex * s, B[1] + n[1] * ex * s], { l: 'COTES', w: 0.18 });
  this.line(A, B, { l: 'COTES', w: 0.25 });
  const ar = h * 0.9, aw = h * 0.3;
  [[A, u], [B, [-u[0], -u[1]]]].forEach(([p, v]) => { this.line(p, [p[0] + v[0] * ar + n[0] * aw, p[1] + v[1] * ar + n[1] * aw], { l: 'COTES', w: 0.25 }); this.line(p, [p[0] + v[0] * ar - n[0] * aw, p[1] + v[1] * ar - n[1] * aw], { l: 'COTES', w: 0.25 }); });
  let ang = Math.atan2(u[1], u[0]) * 180 / Math.PI; if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
  this.text([(A[0] + B[0]) / 2 + n[0] * h * 0.4 * s, (A[1] + B[1]) / 2 + n[1] * h * 0.4 * s], txt, h, { rot: ang, anchor: 'middle', l: 'COTES' });
};
Drawing.prototype.bbox = function () {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const e of this.e) { if (e.k === 'line') { add(...e.a); add(...e.b); } else if (e.k === 'circle' || e.k === 'arc') { add(e.c[0] - e.r, e.c[1] - e.r); add(e.c[0] + e.r, e.c[1] + e.r); } else if (e.k === 'text') { const tw = e.s.length * e.h * 0.55; if (e.anchor === 'middle') { add(e.p[0] - tw / 2, e.p[1] - e.h); add(e.p[0] + tw / 2, e.p[1] + e.h * 0.3); } else { add(e.p[0], e.p[1] - e.h); add(e.p[0] + tw, e.p[1] + e.h * 0.3); } } }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
};
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const COL = { MESURES: BLUE, COTES: BLUE, AXES: GREY, CONTOUR: '#18234A', CACHE: GREY };
function toSVG(D, bg, title) {
  const bb = D.bbox(); const fw = Math.max(bb.w, 120), pad = fw * 0.04;
  let x0 = bb.x0 - pad, y0 = bb.y0 - pad, W = bb.w + 2 * pad, H = bb.h + 2 * pad;
  if (bg) { x0 = Math.min(x0, bg.bb.x0); y0 = Math.min(y0, bg.bb.y0); W = Math.max(x0 + W, bg.bb.x1) - x0; H = Math.max(y0 + H, bg.bb.y1) - y0; }
  const th = Math.max(W * 0.11, 18), fs = th * 0.16; // cartouche
  let s = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${x0} ${y0} ${W} ${H + th}" width="${W}mm" height="${H + th}mm" font-family="Barlow, Arial, sans-serif"><rect x="${x0}" y="${y0}" width="${W}" height="${H + th}" fill="#fff"/>`;
  if (bg) s += `<image x="${bg.bb.x0}" y="${bg.bb.y0}" width="${bg.bb.w}" height="${bg.bb.h}" href="${bg.url}" xlink:href="${bg.url}" opacity="0.85" preserveAspectRatio="none"/>`;
  for (const e of D.e) {
    const c = COL[e.l] || BLUE, w = (e.w || 0.35) * Math.max(1, W / 300), dash = e.dash ? ` stroke-dasharray="${e.dash.map(v => v * Math.max(1, W / 300)).join(' ')}"` : '';
    if (e.k === 'line') s += `<line x1="${e.a[0]}" y1="${e.a[1]}" x2="${e.b[0]}" y2="${e.b[1]}" stroke="${c}" stroke-width="${w}"${dash} stroke-linecap="round"/>`;
    if (e.k === 'circle') s += `<circle cx="${e.c[0]}" cy="${e.c[1]}" r="${e.r}" fill="none" stroke="${c}" stroke-width="${w}"${dash}/>`;
    if (e.k === 'arc') { const p0 = [e.c[0] + e.r * Math.cos(e.a0), e.c[1] + e.r * Math.sin(e.a0)], p1 = [e.c[0] + e.r * Math.cos(e.a1), e.c[1] + e.r * Math.sin(e.a1)]; s += `<path d="M${p0} A${e.r} ${e.r} 0 ${Math.abs(e.a1 - e.a0) > Math.PI ? 1 : 0} 1 ${p1}" fill="none" stroke="${c}" stroke-width="${w}"/>`; }
    if (e.k === 'text') s += `<text x="${e.p[0]}" y="${e.p[1]}" font-size="${e.h}" fill="${c}" font-weight="600" text-anchor="${e.anchor || 'start'}"${e.rot ? ` transform="rotate(${e.rot} ${e.p[0]} ${e.p[1]})"` : ''} ${bg ? 'paint-order="stroke" stroke="#fff" stroke-width="' + e.h * 0.25 + '"' : ''}>${esc(e.s)}</text>`;
  }
  // Cartouche MGH
  const ty = y0 + H, d = new Date().toLocaleDateString(LANG === 'en' ? 'en-GB' : 'fr-BE');
  s += `<rect x="${x0}" y="${ty}" width="${W}" height="${th}" fill="#fff"/><line x1="${x0}" y1="${ty}" x2="${x0 + W}" y2="${ty}" stroke="#24346C" stroke-width="${th * 0.04}"/>`;
  s += `<text x="${x0 + fs}" y="${ty + fs * 1.6}" font-size="${fs * 1.1}" font-weight="700" fill="#24346C">${esc(title)}</text>`;
  s += `<text x="${x0 + fs}" y="${ty + fs * 2.9}" font-size="${fs * 0.8}" fill="#4A4C52">${esc([S.dossier.client, S.dossier.site, S.dossier.ref].filter(Boolean).join(' · ') || t('Client · site · référence à compléter'))}</text>`;
  s += `<text x="${x0 + fs}" y="${ty + fs * 4.1}" font-size="${fs * 0.65}" fill="#6B6E74">${esc(t('Cotes en mm · tolérance indicative ±1 mm · mesures valables dans le plan de la mire') + ' · ' + d)}</text>`;
  s += `<text x="${x0 + W - fs}" y="${ty + fs * 1.6}" font-size="${fs * 0.8}" font-weight="700" fill="#24346C" text-anchor="end">MGH NV · MGH Industrial Gears</text>`;
  s += `<text x="${x0 + W - fs}" y="${ty + fs * 2.9}" font-size="${fs * 0.65}" fill="#4A4C52" text-anchor="end">Rittwegerlaan 2B, B-1830 Machelen · info@mgh.be · www.MGH.be</text>`;
  s += `<text x="${x0 + W - fs}" y="${ty + fs * 4.1}" font-size="${fs * 0.65}" fill="#24346C" font-weight="600" text-anchor="end">24/7 +32 (0)2 753 00 40</text>`;
  return s + '</svg>';
}
function toDXF(D) {
  const L = []; const p = (...a) => L.push(...a.map(String));
  p(0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 4);
  [['MESURES', 5], ['COTES', 5], ['AXES', 8], ['CONTOUR', 7]].forEach(([n, c]) => p(0, 'LAYER', 2, n, 70, 0, 62, c, 6, n === 'AXES' ? 'CENTER' : 'CONTINUOUS'));
  p(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const f = v => (+v).toFixed(4);
  for (const e of D.e) {
    const l = e.l || 'MESURES';
    if (e.k === 'line') p(0, 'LINE', 8, l, 10, f(e.a[0]), 20, f(-e.a[1]), 30, 0, 11, f(e.b[0]), 21, f(-e.b[1]), 31, 0);
    if (e.k === 'circle') p(0, 'CIRCLE', 8, l, 10, f(e.c[0]), 20, f(-e.c[1]), 30, 0, 40, f(e.r));
    if (e.k === 'arc') p(0, 'ARC', 8, l, 10, f(e.c[0]), 20, f(-e.c[1]), 30, 0, 40, f(e.r), 50, f(-e.a1 * 180 / Math.PI), 51, f(-e.a0 * 180 / Math.PI));
    if (e.k === 'text') { const al = e.anchor === 'middle'; p(0, 'TEXT', 8, l, 10, f(e.p[0]), 20, f(-e.p[1]), 30, 0, 40, f(e.h * 0.8), 1, e.s.replace(/Ø/g, '%%c').replace(/°/g, '%%d'), 50, f(-(e.rot || 0))); if (al) p(72, 1, 11, f(e.p[0]), 21, f(-e.p[1]), 31, 0); }
  }
  p(0, 'ENDSEC', 0, 'EOF'); return L.join('\r\n');
}

// Relevé sur photo : géométrie en mm du plan de la mire
function drawingPhoto() {
  const D = new Drawing(), bb = measBBoxMM(), h = Math.max(3, Math.max(bb.w, bb.h) / 55);
  for (const m of S.meas) {
    const c = calc(m), P = m.pts.map(p => toMM(p, m.type === 'profil' ? (c.hAx || 0) : hOf(m))), nm = mName(m);
    if (m.type === 'dist') { D.line(P[0], P[1], { l: 'MESURES' }); D.dim(P[0], P[1], h * 2.2, nm + ' ' + fmt(c.v), h); }
    if (m.type === 'diam' && c.c) { D.circle(c.c, c.r, { l: 'MESURES' }); D.line([c.c[0] - c.r * 0.7071, c.c[1] + c.r * 0.7071], [c.c[0] + c.r * 0.7071, c.c[1] - c.r * 0.7071], { l: 'COTES', w: 0.2 }); D.text([c.c[0], c.c[1] - c.r - h * 0.6], nm + ' Ø' + fmt(c.v), h, { anchor: 'middle', l: 'COTES' }); D.line([c.c[0] - h, c.c[1]], [c.c[0] + h, c.c[1]], { l: 'AXES', w: 0.2 }); D.line([c.c[0], c.c[1] - h], [c.c[0], c.c[1] + h], { l: 'AXES', w: 0.2 }); }
    if (m.type === 'angle') { D.line(P[1], P[0]); D.line(P[1], P[2]); const r = Math.min(G.dist(P[1], P[0]), G.dist(P[1], P[2])) * 0.35; let a0 = Math.atan2(P[0][1] - P[1][1], P[0][0] - P[1][0]), a1 = Math.atan2(P[2][1] - P[1][1], P[2][0] - P[1][0]); let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; const A0 = da >= 0 ? a0 : a0 + da; D.arc(P[1], r, A0, A0 + Math.abs(da), { l: 'COTES' }); const am = A0 + Math.abs(da) / 2; D.text([P[1][0] + (r + h) * Math.cos(am), P[1][1] + (r + h) * Math.sin(am)], nm + ' ' + fmt(c.v) + '°', h, { anchor: 'middle', l: 'COTES' }); }
    if (m.type === 'gear' && c.c) { D.circle(c.c, c.da / 2); if (c.d) { D.circle(c.c, c.d / 2, { l: 'AXES', dash: [6, 2, 1, 2], w: 0.2 }); D.circle(c.c, c.df / 2, { l: 'AXES', w: 0.2 }); } D.text([c.c[0], c.c[1]], nm + ' da ' + fmt(c.da) + (c.z ? ' · z ' + c.z + ' · m ' + fmt(c.mStd, c.mStd % 1 ? 3 : 0) : ''), h, { anchor: 'middle', l: 'COTES' }); }
    if (m.type === 'profil' && c.sections) { for (let i = 0; i + 1 < P.length; i += 2) D.dim(P[i], P[i + 1], 0, 'Ø' + fmt(G.dist(P[i], P[i + 1])), h * 0.8); D.text(P[0], nm, h); }
    if (m.type === 'contour') { D.poly(P, true, { l: 'CONTOUR', w: 0.5 }); D.text(P[0], nm, h); }
  }
  if (!S.manual) { const k = kCorr(); Object.keys(mireOf().POS).forEach(id => { const [x, y] = mireOf().POS[id], s = mireOf().MS; D.poly([[x, y], [x + s, y], [x + s, y + s], [x, y + s]].map(p => [p[0] * k, p[1] * k]), true, { l: 'AXES', w: 0.15 }); }); }
  return D;
}

// Plan de la pièce à partir du modèle paramétrique
function drawingPiece() {
  const D = new Drawing(), M = S.model;
  if (M.kind === 'hull') {
    const H = hullData(); if (!H) return null;
    const { X, Y, Z } = H.ext, gap = Math.max(X, Y, Z) * 0.25, h = Math.max(3, Math.max(X, Y, Z) / 40);
    const place = { face: [0, 0], dessus: [0, Z + gap], cote: [X + gap, 0] };
    for (const r of H.roles) { const [ox, oy] = place[r], P = H.polys[r], mv = q => [q[0] + ox, q[1] + oy];
      D.poly(P.outer.map(mv), true, { l: 'CONTOUR', w: 0.45 }); P.holes.forEach(Hh => D.poly(Hh.map(mv), true, { l: 'CONTOUR', w: 0.35 }));
      D.text([ox, oy - h * 1.2], t(ROLES[r]), h, { l: 'COTES' }); }
    if (H.polys.face) { D.dim([0, 0], [0, H.polys.face.h], -h * 3, 'Z ' + fmt(Z), h); D.dim([0, 0], [H.polys.face.w, 0], -h * 3.5, 'X ' + fmt(X), h); }
    if (H.polys.dessus) { const oy = Z + gap; D.dim([0, oy + H.polys.dessus.h], [H.polys.dessus.w, oy + H.polys.dessus.h], h * 3, 'X ' + fmt(X), h); D.dim([0, oy], [0, oy + H.polys.dessus.h], -h * 3, 'Y ' + fmt(Y), h); }
    if (H.polys.cote) { D.dim([X + gap, H.polys.cote.h], [X + gap + H.polys.cote.w, H.polys.cote.h], h * 3, 'Y ' + fmt(Y), h); }
    D.text([X + gap, Z + gap + h * 2], t('Silhouettes reconstruites, projection européenne'), h * 0.7);
    return D;
  }
  if (M.kind === 'rev') {
    const sec = M.rev.sections; if (sec.length < 2) return null;
    const L = sec[sec.length - 1].x, Dm = Math.max(...sec.map(s => s.D)), h = Math.max(3, Math.max(L, Dm) / 40);
    const top = sec.map(s => [s.x, -s.D / 2]), bot = sec.map(s => [s.x, s.D / 2]).reverse();
    D.poly([[0, 0], ...top, [L, 0]], false, { l: 'CONTOUR', w: 0.5 }); D.poly([[L, 0], ...bot, [0, 0]], false, { l: 'CONTOUR', w: 0.5 });
    D.line([0, -sec[0].D / 2], [0, sec[0].D / 2], { l: 'CONTOUR', w: 0.5 }); D.line([L, -sec[sec.length - 1].D / 2], [L, sec[sec.length - 1].D / 2], { l: 'CONTOUR', w: 0.5 });
    for (let i = 1; i < sec.length - 1; i++) if (Math.abs(sec[i].x - sec[i - 1].x) < 0.6 || Math.abs(sec[i + 1].x - sec[i].x) < 0.6) D.line([sec[i].x, -sec[i].D / 2], [sec[i].x, sec[i].D / 2], { l: 'CONTOUR', w: 0.3 });
    if (M.rev.bore > 0) { D.line([0, -M.rev.bore / 2], [L, -M.rev.bore / 2], { l: 'AXES', dash: [3, 2], w: 0.25 }); D.line([0, M.rev.bore / 2], [L, M.rev.bore / 2], { l: 'AXES', dash: [3, 2], w: 0.25 }); }
    D.line([-h * 2, 0], [L + h * 2, 0], { l: 'AXES', dash: [8, 2, 1, 2], w: 0.2 });
    D.dim([0, Dm / 2], [L, Dm / 2], -(h * 3), 'L ' + fmt(L), h);
    // diamètres : une cote par palier (sections consécutives de même Ø fusionnées)
    const steps = []; sec.forEach(s => { const last = steps[steps.length - 1]; if (last && Math.abs(last.D - s.D) < 0.3) last.x1 = s.x; else steps.push({ D: s.D, x0: s.x, x1: s.x }); });
    steps.forEach((st, i) => { const x = (st.x0 + st.x1) / 2; D.dim([x, -st.D / 2], [x, st.D / 2], 0, 'Ø' + fmt(st.D), h * 0.8); if (i) D.dim([0, -Dm / 2], [st.x0, -Dm / 2], h * (2 + i * 1.6), fmt(st.x0), h * 0.8); });
    // vue de bout
    const cx = L + Dm * 0.9; D.circle([cx, 0], Dm / 2, { l: 'CONTOUR', w: 0.5 }); if (M.rev.bore > 0) D.circle([cx, 0], M.rev.bore / 2, { l: 'CONTOUR', w: 0.5 });
    D.line([cx - Dm / 2 - h, 0], [cx + Dm / 2 + h, 0], { l: 'AXES', dash: [8, 2, 1, 2], w: 0.2 }); D.line([cx, -Dm / 2 - h], [cx, Dm / 2 + h], { l: 'AXES', dash: [8, 2, 1, 2], w: 0.2 });
    if (M.rev.bore > 0) D.text([cx, Dm / 2 + h * 2.4], t('Alésage') + ' Ø' + fmt(M.rev.bore), h, { anchor: 'middle' });
    return D;
  }
  if (M.kind === 'ext') {
    const f = findMeas(M.src.ext); if (!f) return null; const m = f.m;
    const c = inView(f.v, () => calc(m)), P = c.poly, xs = P.map(p => p[0]), ys = P.map(p => p[1]), X0 = Math.min(...xs), Y0 = Math.min(...ys), X1 = Math.max(...xs), Y1 = Math.max(...ys);
    const Q = P.map(p => [p[0] - X0, p[1] - Y0]), w = X1 - X0, hh = Y1 - Y0, h = Math.max(3, Math.max(w, hh) / 40);
    D.poly(Q, true, { l: 'CONTOUR', w: 0.5 });
    inView(f.v, () => holesFor(m)).forEach(o => { const cc = [o.c[0] - X0, o.c[1] - Y0]; D.circle(cc, o.r, { l: 'CONTOUR', w: 0.5 }); D.line([cc[0] - o.r - h, cc[1]], [cc[0] + o.r + h, cc[1]], { l: 'AXES', dash: [6, 2, 1, 2], w: 0.2 }); D.line([cc[0], cc[1] - o.r - h], [cc[0], cc[1] + o.r + h], { l: 'AXES', dash: [6, 2, 1, 2], w: 0.2 }); D.text([cc[0] + o.r * 0.8, cc[1] - o.r * 0.8], 'Ø' + fmt(2 * o.r), h); });
    D.dim([0, hh], [w, hh], h * 3, fmt(w), h); D.dim([w, 0], [w, hh], h * 3, fmt(hh), h);
    for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; if (G.dist(a, b) > Math.max(w, hh) * 0.15) { const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; D.text([mid[0], mid[1]], fmt(G.dist(a, b)), h * 0.7, { anchor: 'middle', l: 'COTES' }); } }
    const sx = w + h * 9, T = M.ext.t; D.poly([[sx, 0], [sx + T, 0], [sx + T, hh], [sx, hh]], true, { l: 'CONTOUR', w: 0.5 }); D.dim([sx, 0], [sx + T, 0], -h * 2, fmt(T), h);
    return D;
  }
  if (M.kind === 'gear') {
    const g = M.gear, d = g.m * g.z, da = d + 2 * g.m, df = d - 2.5 * g.m, h = Math.max(3, da / 40);
    const pts = gearOutline(g.z, g.m, g.alpha, 6); D.poly(pts, true, { l: 'CONTOUR', w: 0.4 });
    D.circle([0, 0], d / 2, { l: 'AXES', dash: [8, 2, 1, 2], w: 0.2 }); if (g.bore > 0) D.circle([0, 0], g.bore / 2, { l: 'CONTOUR', w: 0.5 });
    D.line([-da / 2 - h, 0], [da / 2 + h, 0], { l: 'AXES', dash: [8, 2, 1, 2], w: 0.2 }); D.line([0, -da / 2 - h], [0, da / 2 + h], { l: 'AXES', dash: [8, 2, 1, 2], w: 0.2 });
    const sx = da / 2 + h * 6; D.poly([[sx, -da / 2], [sx + g.b, -da / 2], [sx + g.b, da / 2], [sx, da / 2]], true, { l: 'CONTOUR', w: 0.5 });
    D.line([sx, -d / 2], [sx + g.b, -d / 2], { l: 'AXES', dash: [8, 2, 1, 2], w: 0.2 }); D.line([sx, df / 2], [sx + g.b, df / 2], { l: 'AXES', w: 0.2 });
    if (g.bore > 0) { D.line([sx, -g.bore / 2], [sx + g.b, -g.bore / 2], { l: 'CONTOUR', w: 0.3 }); D.line([sx, g.bore / 2], [sx + g.b, g.bore / 2], { l: 'CONTOUR', w: 0.3 }); }
    D.dim([sx + g.b, -da / 2], [sx + g.b, da / 2], -h * 3, 'Ø' + fmt(da), h); D.dim([sx, da / 2], [sx + g.b, da / 2], h * 2.5, 'b ' + fmt(g.b), h);
    const tx = sx + g.b + h * 8, rows = [['z', g.z], ['m', fmt(g.m, g.m % 1 ? 3 : 0)], ['α', fmt(g.alpha, 0) + '°'], ['d', fmt(d)], ['da', fmt(da)], ['df', fmt(df)], ['b', fmt(g.b)], [t('Alésage'), g.bore > 0 ? fmt(g.bore) : '-']];
    rows.forEach((r, i) => { D.text([tx, -da / 2 + h * 1.8 * (i + 1)], r[0], h); D.text([tx + h * 7, -da / 2 + h * 1.8 * (i + 1)], String(r[1]), h); });
    D.text([tx, -da / 2], t('Denture droite, profil développante, x = 0 (hypothèse)'), h * 0.7);
    return D;
  }
  return null;
}

// Pan / zoom du plan SVG
let pv = null;
function renderPlan() {
  const box = $('#plan2d');
  if (!S.img && planMode === 'photo') { box.innerHTML = `<div class="scroll small">${t('Aucune photo : prenez une photo dans l\'onglet Mesure.')}</div>`; lastPlan = null; return; }
  let D, title, bg = null;
  if (planMode === 'photo') {
    if (!S.Hm) { box.innerHTML = `<div class="scroll small">${t('Échelle inconnue : définissez d\'abord une échelle manuelle.')}</div>`; return; }
    D = drawingPhoto(); title = t('Relevé dimensionnel sur photo'); if ($('#cbOrtho').checked) bg = buildOrtho();
  } else {
    D = drawingPiece(); title = t('Plan de la pièce') + ' · ' + t({ rev: 'Révolution', ext: 'Extrusion', gear: 'Engrenage', hull: 'Multi-vues' }[S.model.kind]);
    if (!D) { box.innerHTML = `<div class="scroll small">${t('Modèle incomplet : renseignez les paramètres dans l\'onglet 3D.')}</div>`; lastPlan = null; return; }
  }
  const svg = toSVG(D, bg, title); lastPlan = { svg, dxf: () => toDXF(D), title };
  box.innerHTML = svg; const el = box.querySelector('svg'); el.removeAttribute('width'); el.removeAttribute('height');
  const vb = el.getAttribute('viewBox').split(' ').map(Number); pv = { el, vb, base: vb.slice() };
}
(() => {
  const box = $('#plan2d'), P = new Map(); let g = null;
  const pos = e => { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const scale = () => { const r = box.getBoundingClientRect(); return Math.max(pv.vb[2] / r.width, pv.vb[3] / r.height); };
  const set = () => pv.el.setAttribute('viewBox', pv.vb.join(' '));
  const zoomAt = (q, f) => { const s = scale(), r = box.getBoundingClientRect(); const ox = pv.vb[0] + (q[0] - (r.width - pv.vb[2] / s) / 2) * s, oy = pv.vb[1] + (q[1] - (r.height - pv.vb[3] / s) / 2) * s; pv.vb = [ox - (ox - pv.vb[0]) / f, oy - (oy - pv.vb[1]) / f, pv.vb[2] / f, pv.vb[3] / f]; set(); };
  box.addEventListener('pointerdown', e => { if (!pv) return; box.setPointerCapture(e.pointerId); P.set(e.pointerId, pos(e)); if (P.size === 2) { const [a, b] = [...P.values()]; g = { d: G.dist(a, b) }; } else g = { last: pos(e) }; });
  box.addEventListener('pointermove', e => { if (!pv || !P.has(e.pointerId)) return; P.set(e.pointerId, pos(e)); if (P.size === 2 && g.d) { const [a, b] = [...P.values()], d = G.dist(a, b); zoomAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d / g.d); g.d = d; } else if (g && g.last) { const q = pos(e), s = scale(); pv.vb[0] -= (q[0] - g.last[0]) * s; pv.vb[1] -= (q[1] - g.last[1]) * s; g.last = q; set(); } });
  const up = e => { P.delete(e.pointerId); if (!P.size) g = null; else g = { last: [...P.values()][0] }; };
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
  box.addEventListener('wheel', e => { if (!pv) return; e.preventDefault(); zoomAt(pos(e), Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  box.addEventListener('dblclick', () => { if (pv) { pv.vb = pv.base.slice(); set(); } });
})();
$('#bSvg').onclick = () => { if (lastPlan) download(baseName() + (planMode === 'photo' ? '_releve' : '_plan') + '.svg', new Blob([lastPlan.svg], { type: 'image/svg+xml' })); };
$('#bDxf').onclick = () => { if (lastPlan) download(baseName() + (planMode === 'photo' ? '_releve' : '_plan') + '.dxf', new Blob([lastPlan.dxf()], { type: 'application/dxf' })); };
$('#bPng').onclick = async () => {
  if (!lastPlan) return; const svg = lastPlan.svg, vb = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  const W = 2400, H = Math.round(W * vb[3] / vb[2]); const img = new Image();
  img.onload = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(img, 0, 0, W, H); c.toBlob(b => download(baseName() + '_plan.png', b), 'image/png'); };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/width="[^"]+mm" height="[^"]+mm"/, `width="${W}" height="${H}"`));
};

/* ---------- Modèle 3D ---------- */
function holesFor(m) {
  if (!S.model.ext.holes) return [];
  const poly = calc(m).poly, inside = p => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  return S.meas.filter(x => x.type === 'diam').map(x => calc(x)).filter(c => c.c && inside(c.c));
}
function gearOutline(z, m, alphaDeg, nf = 8) {
  const a = alphaDeg * Math.PI / 180, rp = m * z / 2, rb = rp * Math.cos(a), ra = rp + m, rf = Math.max(rp - 1.25 * m, 0.5 * rp);
  const inv = x => Math.tan(x) - x, psi = Math.PI / (2 * z) + inv(a);
  const theta = r => { if (r <= rb) return 0; const al = Math.acos(rb / r); return inv(al); };
  const rs = Math.max(rb, rf), pts = [];
  for (let i = 0; i < z; i++) {
    const c = 2 * Math.PI * i / z, P = (r, ang) => [r * Math.cos(ang), r * Math.sin(ang)];
    let tipHalf = psi - theta(ra); if (tipHalf < 0.002) tipHalf = 0.002;
    pts.push(P(rf, c - psi));
    for (let k = 0; k <= nf; k++) { const r = rs + (ra - rs) * k / nf; pts.push(P(r, c - psi + theta(r))); }
    for (let k = 1; k < 3; k++) pts.push(P(ra, c - tipHalf + 2 * tipHalf * k / 3));
    for (let k = nf; k >= 0; k--) { const r = rs + (ra - rs) * k / nf; pts.push(P(r, c + psi - theta(r))); }
    pts.push(P(rf, c + psi));
    const nx = 2 * Math.PI * (i + 1) / z - psi, span = nx - (c + psi);
    for (let k = 1; k < 4; k++) pts.push(P(rf, c + psi + span * k / 4));
  }
  return pts;
}
let r3 = null;
function init3D() {
  const host = $('#three'), renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); host.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xffffff);
  const cam = new THREE.PerspectiveCamera(35, 1, 0.1, 1e5);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb0b4bc, 1.6)); const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(1, 2, 1.5); scene.add(dl);
  const dl2 = new THREE.DirectionalLight(0xffffff, 0.6); dl2.position.set(-1.5, -0.5, -1); scene.add(dl2);
  const ctl = new OrbitControls(cam, renderer.domElement); ctl.enableDamping = true;
  const group = new THREE.Group(); scene.add(group);
  const resize = () => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  const loop = () => { requestAnimationFrame(loop); if (!$('#v-3d').classList.contains('on')) return; ctl.update(); renderer.render(scene, cam); };
  loop(); r3 = { renderer, scene, cam, ctl, group, resize, mesh: null };
}
$$('#seg3d button').forEach(b => b.onclick = () => { S.model.kind = b.dataset.k; $$('#seg3d button').forEach(x => x.classList.toggle('on', x === b)); build3D(); });

function params3D() {
  const M = S.model, k = M.kind, opts = type => allMeas().filter(x => x.m.type === type).map(({ m, i }) => `<option value="${m.id}" ${M.src[k] == m.id ? 'selected' : ''}>${S.views.length > 1 ? 'V' + (i + 1) + ' · ' : ''}${mName(m)}</option>`).join('');
  let h = '';
  if (k === 'rev') {
    h += `<label class="f">${t('Source : mesure « Profil arbre »')}<select id="pSrc"><option value="">${t('Saisie manuelle')}</option>${opts('profil')}</select></label>`;
    h += `<div class="lbl">${t('Sections (position x et Ø en mm)')}</div><table><tr><th>#</th><th>x</th><th>Ø</th><th></th></tr>` + M.rev.sections.map((s, i) => `<tr><td>${i + 1}</td><td><input data-s="${i}" data-f="x" type="number" step="0.1" value="${s.x}" style="width:80px"></td><td><input data-s="${i}" data-f="D" type="number" step="0.1" value="${s.D}" style="width:80px"></td><td><button class="btn sec small" data-rm="${i}">✕</button></td></tr>`).join('') + `</table>`;
    h += `<div class="row" style="margin-top:6px"><button class="btn sec small" id="pAdd">${t('Ajouter une section')}</button></div>`;
    h += `<label class="f">${t('Alésage traversant Ø (mm), 0 si plein')}<input id="pBore" type="number" step="0.1" value="${M.rev.bore}"></label>`;
  }
  if (k === 'ext') {
    h += `<label class="f">${t('Source : mesure « Contour »')}<select id="pSrc"><option value="">-</option>${opts('contour')}</select></label>`;
    h += `<label class="f">${t('Épaisseur (mm)')}<input id="pT" type="number" step="0.1" value="${M.ext.t}"></label>`;
    h += `<label class="small" style="display:block;margin-top:8px"><input type="checkbox" id="pHoles" ${M.ext.holes ? 'checked' : ''}> ${t('Percer les diamètres mesurés situés dans le contour')}</label>`;
  }
  if (k === 'gear') {
    const g = M.gear;
    h += `<label class="f">${t('Source : mesure « Engrenage »')}<select id="pSrc"><option value="">${t('Saisie manuelle')}</option>${opts('gear')}</select></label>`;
    h += `<div class="row">` + [['pZ', 'z', g.z, 1], ['pM', 'm (mm)', g.m, 0.125], ['pB', 'b (mm)', g.b, 0.5], ['pBo', t('Alésage Ø (mm)'), g.bore, 0.5], ['pA', 'α (°)', g.alpha, 0.5]].map(([id, l, v, st]) => `<label class="f" style="flex:1;min-width:90px">${l}<input id="${id}" type="number" step="${st}" value="${v}"></label>`).join('') + `</div>`;
    h += `<div class="small" style="margin-top:6px">d = ${fmt(g.m * g.z)} · da = ${fmt(g.m * (g.z + 2))} · df = ${fmt(g.m * (g.z - 2.5))} mm</div>`;
  }
  if (k === 'hull') {
    if (!M.hull) M.hull = { res: 110 };
    const D = hullData();
    h += `<div class="small">${t('Croise les silhouettes des vues Dessus, Face et Côté (2 vues minimum). Ajoutez des vues dans l\'onglet Mesure avec « + Vue ».')}</div>`;
    h += `<table style="margin-top:6px"><tr><th>${t('Vue')}</th><th>${t('Type de vue')}</th><th>${t('Silhouette')}</th></tr>` + S.views.map((v, i) => `<tr><td>${i + 1}</td><td>${t(ROLES[v.role])}${v.rot ? ' · ' + v.rot + '°' : ''}${v.flip ? ' · ' + t('Miroir') : ''}</td><td>${v.sil ? '◆' : '-'}</td></tr>`).join('') + `</table>`;
    if (D) { h += `<div class="small" style="margin-top:6px">${t('Encombrement')} : X ${fmt(D.ext.X)} · Y ${fmt(D.ext.Y)} · Z ${fmt(D.ext.Z)} mm · ${t('indicatif ±5 %')}</div><div class="small">${t('Prendre les vues à 80 à 100 cm avec zoom x2. Pour des cotes précises, utiliser les outils de mesure sur chaque vue.')}</div>`;
      const bad = Object.entries(D.spread).filter(([a, v]) => v > Math.max(6, 0.22 * D.ext[a])); if (bad.length) h += `<div class="warn">${t('Écart entre vues sur {a} : {v} mm. Vérifier le type, la rotation ou le miroir des vues.', { a: bad.map(b => b[0]).join(', '), v: bad.map(b => fmt(b[1])).join(' / ') })}</div>`; }
    h += `<label class="f">${t('Résolution')}<select id="pRes"><option value="80" ${M.hull.res == 80 ? 'selected' : ''}>${t('Rapide')}</option><option value="110" ${M.hull.res == 110 ? 'selected' : ''}>${t('Normale')}</option><option value="160" ${M.hull.res == 160 ? 'selected' : ''}>${t('Fine')}</option></select></label>`;
  }
  const P = $('#params3d'); P.innerHTML = h;
  const pr = $('#pRes'); if (pr) pr.onchange = () => { M.hull.res = +pr.value; build3D(); };
  const re = () => { build3D(true); };
  const src = $('#pSrc'); if (src) src.onchange = () => {
    M.src[k] = src.value || null; const f = findMeas(src.value), m = f && f.m;
    if (m && k === 'rev') M.rev.sections = inView(f.v, () => calc(m)).sections.map(s => ({ x: +s.x.toFixed(1), D: +s.D.toFixed(1) }));
    if (m && k === 'gear') { const c = inView(f.v, () => calc(m)); Object.assign(M.gear, { z: c.z, m: c.mStd, b: m.extra.b || M.gear.b }); }
    build3D();
  };
  P.querySelectorAll('[data-s]').forEach(i => i.onchange = () => { M.rev.sections[i.dataset.s][i.dataset.f] = parseFloat(i.value) || 0; M.rev.sections.sort((a, b) => a.x - b.x); re(); });
  P.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { M.rev.sections.splice(b.dataset.rm, 1); build3D(); });
  const add = $('#pAdd'); if (add) add.onclick = () => { const l = M.rev.sections[M.rev.sections.length - 1]; M.rev.sections.push({ x: l ? l.x + 20 : 0, D: l ? l.D : 50 }); build3D(); };
  const num = (id, f) => { const e = $('#' + id); if (e) e.onchange = () => { f(parseFloat(e.value) || 0); build3D(); }; };
  num('pBore', v => M.rev.bore = v); num('pT', v => M.ext.t = v); num('pZ', v => M.gear.z = Math.round(v)); num('pM', v => M.gear.m = v); num('pB', v => M.gear.b = v); num('pBo', v => M.gear.bore = v); num('pA', v => M.gear.alpha = v);
  const ho = $('#pHoles'); if (ho) ho.onchange = () => { M.ext.holes = ho.checked; build3D(); };
}
async function geometry3D() {
  const M = S.model;
  if (M.kind === 'hull') return hullGeometry((M.hull && M.hull.res) || 110);
  if (M.kind === 'rev') {
    const sec = M.rev.sections; if (sec.length < 2) return null; const rb = Math.max(0, M.rev.bore / 2);
    const pts = [new THREE.Vector2(rb, sec[0].x)]; sec.forEach(s => pts.push(new THREE.Vector2(Math.max(s.D / 2, rb + 0.01), s.x)));
    pts.push(new THREE.Vector2(rb, sec[sec.length - 1].x));
    if (rb > 0) pts.push(new THREE.Vector2(rb, sec[0].x));
    const g = new THREE.LatheGeometry(pts.reverse(), 128); g.rotateZ(-Math.PI / 2); return g;
  }
  if (M.kind === 'ext') {
    const f = findMeas(M.src.ext); if (!f) return null; const m = f.m;
    const P = inView(f.v, () => calc(m)).poly, sh = new THREE.Shape(P.map(p => new THREE.Vector2(p[0], -p[1])));
    inView(f.v, () => holesFor(m)).forEach(o => { const p = new THREE.Path(); p.absarc(o.c[0], -o.c[1], o.r, 0, Math.PI * 2, true); sh.holes.push(p); });
    return new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.1, M.ext.t), bevelEnabled: false, curveSegments: 48 });
  }
  if (M.kind === 'gear') {
    const g = M.gear; if (!(g.z >= 6 && g.m > 0 && g.b > 0)) return null;
    const sh = new THREE.Shape(gearOutline(g.z, g.m, g.alpha).map(p => new THREE.Vector2(...p)));
    if (g.bore > 0 && g.bore < g.m * (g.z - 2.5)) { const p = new THREE.Path(); p.absarc(0, 0, g.bore / 2, 0, Math.PI * 2, true); sh.holes.push(p); }
    return new THREE.ExtrudeGeometry(sh, { depth: g.b, bevelEnabled: false, curveSegments: 64 });
  }
}
async function build3D(keepParams) {
  if (!THREE && !(await load3D())) { params3D(); $('#msg3d').textContent = t('Module 3D indisponible : connexion requise au premier usage.'); return; }
  if (!r3) init3D(); if (!keepParams) params3D(); else { const s = $('#params3d').scrollTop; params3D(); $('#params3d').scrollTop = s; }
  r3.resize();
  const G3 = r3.group; while (G3.children.length) { const c = G3.children.pop(); c.geometry && c.geometry.dispose(); }
  const geo = await geometry3D(); $('#msg3d').textContent = geo ? '' : t(S.model.kind === 'hull' ? 'Il faut au moins 2 vues (Dessus, Face, Côté) avec mire et silhouette détectées.' : 'Modèle incomplet : renseignez les paramètres ci-dessous.');
  r3.mesh = null; if (!geo) return;
  geo.computeBoundingBox(); const c = new THREE.Vector3(); geo.boundingBox.getCenter(c); geo.translate(-c.x, -c.y, -c.z); geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xb9bcc2, metalness: 0.55, roughness: 0.42, side: THREE.DoubleSide }));
  G3.add(mesh); if (S.model.kind !== 'hull') G3.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), new THREE.LineBasicMaterial({ color: 0x24346C })));
  const sz = new THREE.Vector3(); geo.boundingBox.getSize(sz); const R = sz.length() / 2 || 50;
  if (!r3.fitted || r3.fitted !== S.model.kind + R.toFixed(0)) { r3.cam.position.set(R * 2.1, R * 1.6, R * 2.9); r3.ctl.target.set(0, 0, 0); r3.cam.near = R / 100; r3.cam.far = R * 100; r3.cam.updateProjectionMatrix(); r3.fitted = S.model.kind + R.toFixed(0); }
  r3.mesh = mesh; r3.R = R; r3.size = sz;
}
function meshTriangles() {
  const g = r3.mesh.geometry.index ? r3.mesh.geometry.toNonIndexed() : r3.mesh.geometry; return g.attributes.position.array;
}
$('#bStl').onclick = () => {
  if (!r3 || !r3.mesh) return toast(t('Modèle incomplet : renseignez les paramètres ci-dessous.'));
  const p = meshTriangles(), n = p.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const hdr = 'MGH Mesure STL mm'; for (let i = 0; i < hdr.length; i++) dv.setUint8(i, hdr.charCodeAt(i)); dv.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50, a = [p[i * 9], p[i * 9 + 1], p[i * 9 + 2]], b = [p[i * 9 + 3], p[i * 9 + 4], p[i * 9 + 5]], c = [p[i * 9 + 6], p[i * 9 + 7], p[i * 9 + 8]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], nn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...nn) || 1;
    [nn[0] / l, nn[1] / l, nn[2] / l, ...a, ...b, ...c].forEach((x, k) => dv.setFloat32(o + k * 4, x, true));
  }
  download(baseName() + '_' + S.model.kind + '.stl', new Blob([buf], { type: 'model/stl' }));
};
$('#bObj').onclick = () => {
  if (!r3 || !r3.mesh) return toast(t('Modèle incomplet : renseignez les paramètres ci-dessous.'));
  const p = meshTriangles(); let s = '# MGH Mesure, unités mm\no piece\n'; const n = p.length / 3;
  for (let i = 0; i < n; i++) s += `v ${p[i * 3].toFixed(4)} ${p[i * 3 + 1].toFixed(4)} ${p[i * 3 + 2].toFixed(4)}\n`;
  for (let i = 0; i < n; i += 3) s += `f ${i + 1} ${i + 2} ${i + 3}\n`;
  download(baseName() + '_' + S.model.kind + '.obj', new Blob([s], { type: 'text/plain' }));
};
$('#bIso').onclick = () => {
  if (!r3 || !r3.mesh) return toast(t('Modèle incomplet : renseignez les paramètres ci-dessous.'));
  const W = 1800, H = 1300, R = r3.R, { renderer, scene } = r3;
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -R * 10, R * 10); const d = R * 3; cam.position.set(d, d * 0.8165, d); cam.lookAt(0, 0, 0);
  const asp = W / (H - 200), half = R * 0.8; cam.left = -half * asp; cam.right = half * asp; cam.top = half; cam.bottom = -half; cam.updateProjectionMatrix();
  const old = new THREE.Vector2(); renderer.getSize(old); const pr = renderer.getPixelRatio();
  renderer.setPixelRatio(1); renderer.setSize(W, H - 200, false); renderer.render(scene, cam);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  x.drawImage(renderer.domElement, 0, 0, W, H - 200);
  renderer.setPixelRatio(pr); renderer.setSize(old.x, old.y); r3.resize();
  x.fillStyle = '#24346C'; x.fillRect(0, H - 200, W, 6);
  x.font = '700 40px Barlow, Arial'; x.fillText(t('Vue isométrique') + ' · ' + t({ rev: 'Révolution', ext: 'Extrusion', gear: 'Engrenage', hull: 'Multi-vues' }[S.model.kind]), 40, H - 135);
  x.font = '400 28px Barlow, Arial'; x.fillStyle = '#4A4C52';
  const sz = r3.size; x.fillText(t('Encombrement') + ` : ${fmt(sz.x)} × ${fmt(sz.y)} × ${fmt(sz.z)} mm`, 40, H - 88);
  x.fillText([S.dossier.client, S.dossier.site, S.dossier.ref].filter(Boolean).join(' · ') || '', 40, H - 45);
  x.textAlign = 'right'; x.fillStyle = '#24346C'; x.font = '700 30px Barlow, Arial'; x.fillText('MGH NV · MGH Industrial Gears', W - 40, H - 135);
  x.font = '600 26px Barlow, Arial'; x.fillText('24/7 +32 (0)2 753 00 40', W - 40, H - 88);
  c.toBlob(b => download(baseName() + '_iso.png', b), 'image/png');
};

/* ---------- Dossiers (IndexedDB) ---------- */
const db = new Promise((res, rej) => { const r = indexedDB.open('mgh-mesure', 1); r.onupgradeneeded = () => r.result.createObjectStore('dossiers', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const tx = async (mode, fn) => { const d = await db; return new Promise((res, rej) => { const t_ = d.transaction('dossiers', mode), st = t_.objectStore('dossiers'); const r = fn(st); t_.oncomplete = () => res(r && r.result); t_.onerror = () => rej(t_.error); }); };
['iClient', 'iSite', 'iRef'].forEach(id => $('#' + id).oninput = () => { S.dossier.client = $('#iClient').value.trim(); S.dossier.site = $('#iSite').value.trim(); S.dossier.ref = $('#iRef').value.trim(); $('#dossierName').textContent = S.dossier.ref || S.dossier.client; });
$('#iCtrl').onchange = () => { S.orthoDirty = true; computePose(); renderList(); draw(); };
$('#bSave').onclick = async () => {
  if (!S.img) return toast(t('Aucune photo : prenez une photo dans l\'onglet Mesure.'));
  stashView(); S.dossier.id = S.dossier.id || Date.now();
  const views = await Promise.all(S.views.map(async v => ({ img: await new Promise(r => v.img.toBlob(r, 'image/jpeg', 0.9)), role: v.role, rot: v.rot, flip: v.flip, Hm: v.Hm, manual: v.manual, markers: v.markers, quality: v.quality, mire: v.mire, fExif: v.fExif, meas: v.meas, sil: v.sil })));
  const rec = { id: S.dossier.id, date: new Date().toISOString(), ...S.dossier, format: 2, ctrl: $('#iCtrl').value, views, vi: S.vi, seq: S.seq, model: S.model, meas: [].concat(...views.map(v => v.meas || [])) };
  await tx('readwrite', st => st.put(rec)); toast(t('Dossier enregistré.')); listDossiers();
};
async function listDossiers() {
  const all = (await tx('readonly', st => st.getAll())) || [];
  const L = $('#dosList'); if (!all.length) { L.textContent = t('Aucun dossier.'); return; }
  L.innerHTML = '<table><tr><th>' + t('Date') + '</th><th>' + t('Dossier') + '</th><th></th></tr>' + all.sort((a, b) => b.id - a.id).map(r => `<tr><td>${new Date(r.date).toLocaleDateString(LANG === 'en' ? 'en-GB' : 'fr-BE')}</td><td>${esc([r.client, r.site, r.ref].filter(Boolean).join(' · ') || '-')}<br><span class="small">${(r.views || [0]).length} ${t('vue(s)')} · ${(r.meas || []).length} ${t('mesures')}</span></td><td style="white-space:nowrap"><button class="btn small" data-open="${r.id}">${t('Ouvrir')}</button> <button class="btn sec small" data-del="${r.id}">✕</button></td></tr>`).join('') + '</table>';
  L.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openDossier(all.find(r => r.id == b.dataset.open)));
  L.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (confirm(t('Supprimer ce dossier ?'))) { await tx('readwrite', st => st.delete(+b.dataset.del)); listDossiers(); } });
}
async function openDossier(r) {
  $('#iCtrl').value = r.ctrl || 150;
  const src = r.views || [{ img: r.img, role: 'dessus', rot: 0, flip: false, Hm: r.Hm, manual: r.manual, markers: r.markers, quality: r.quality, mire: r.mire, fExif: r.fExif, meas: r.meas, sil: null }];
  S.views = []; S.vi = -1;
  for (const d of src) { const img = await fileToCanvas(d.img); S.views.push(Object.assign({}, d, { img, W: img.width, H: img.height, imgData: null, Hi: d.Hm ? G.inv3(d.Hm) : null, mire: d.mire || 'a4', markers: d.markers || [], meas: d.meas || [], orthoDirty: true, ortho: null, view: null, pose: null, rot: d.rot || 0, flip: !!d.flip })); }
  S.views.forEach(v => inView(v, () => computePose()));
  Object.assign(S, { seq: r.seq, model: Object.assign({ hull: { res: 110 } }, r.model), cur: [] });
  S.dossier = { id: r.id, client: r.client, site: r.site, ref: r.ref };
  useView(Math.min(r.vi || 0, S.views.length - 1));
  $('#iClient').value = r.client || ''; $('#iSite').value = r.site || ''; $('#iRef').value = r.ref || '';
  $('#dossierName').textContent = r.ref || r.client || '';
  $('#empty').style.display = 'none'; $$('#seg3d button').forEach(x => x.classList.toggle('on', x.dataset.k === S.model.kind));
  $('#nav [data-v="v-mesure"]').click(); fitView(); updateChip(); renderList(); renderViews(); draw();
}


/* ---------- Sauvegardes (locale, partage OneDrive, OneDrive direct) ---------- */
const blobToURL = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
const urlToBlob = u => fetch(u).then(r => r.blob());
const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`; };
async function buildBackup() {
  const all = (await tx('readonly', st => st.getAll())) || [];
  if (!all.length) { toast(t('Aucun dossier à sauvegarder.')); return null; }
  const dossiers = await Promise.all(all.map(async r => Object.assign({}, r, { img: r.img ? await blobToURL(r.img) : null, views: r.views ? await Promise.all(r.views.map(async v => Object.assign({}, v, { img: v.img ? await blobToURL(v.img) : null }))) : undefined })));
  const name = `MGH_Mesure_sauvegarde_${stamp()}.json`;
  return { name, n: all.length, file: new File([JSON.stringify({ app: 'MGH Mesure', format: 1, version: VERSION, date: new Date().toISOString(), dossiers })], name, { type: 'application/json' }) };
}
async function restoreBackup(blob) {
  let j; try { j = JSON.parse(await blob.text()); } catch { return toast(t('Fichier de sauvegarde illisible.')); }
  if (!j || j.app !== 'MGH Mesure' || !Array.isArray(j.dossiers)) return toast(t('Ce fichier n\'est pas une sauvegarde MGH Mesure.'), 3500);
  const have = new Set(((await tx('readonly', st => st.getAllKeys())) || []).map(String));
  const rep = j.dossiers.filter(d => have.has(String(d.id))).length;
  dialog(t('Charger une sauvegarde'), `<div class="small">${t('Sauvegarde du {d} : {n} dossier(s).', { d: new Date(j.date).toLocaleString(LANG === 'en' ? 'en-GB' : 'fr-BE'), n: j.dossiers.length })}<br>${t('{n} nouveau(x), {r} remplacé(s) par la version de la sauvegarde.', { n: j.dossiers.length - rep, r: rep })}</div>`, () => {
    (async () => { for (const d of j.dossiers) { const rec = Object.assign({}, d, { img: d.img ? await urlToBlob(d.img) : null }); if (d.views) rec.views = await Promise.all(d.views.map(async v => Object.assign({}, v, { img: v.img ? await urlToBlob(v.img) : null }))); await tx('readwrite', st => st.put(rec)); }
      toast(t('{n} dossier(s) restauré(s).', { n: j.dossiers.length })); listDossiers(); })();
  });
}
$('#bBkLocal').onclick = async () => { const b = await buildBackup(); if (b) { download(b.name, b.file); toast(t('{n} dossier(s) sauvegardé(s) dans Téléchargements.', { n: b.n }), 3500); } };
$('#bBkShare').onclick = async () => {
  const b = await buildBackup(); if (!b) return;
  if (navigator.canShare && navigator.canShare({ files: [b.file] })) { try { await navigator.share({ files: [b.file], title: b.name }); } catch (e) { if (e.name !== 'AbortError') download(b.name, b.file); } }
  else { download(b.name, b.file); toast(t('Partage indisponible : fichier enregistré dans Téléchargements.'), 3500); }
};
$('#bBkLoad').onclick = () => $('#fBk').click();
$('#fBk').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) restoreBackup(f); };

// OneDrive direct (Microsoft Graph, OAuth 2.0 PKCE, sans bibliothèque)
const OD = { cid: () => { try { return (localStorage.getItem('mgh-od-cid') || '').trim(); } catch { return ''; } }, redirect: location.origin + location.pathname, folder: 'MGH Mesure', auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/', scope: 'Files.ReadWrite offline_access User.Read' };
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tok = { get: () => { try { return JSON.parse(localStorage.getItem('mgh-od-tok') || 'null'); } catch { return null; } }, set: v => { try { v ? localStorage.setItem('mgh-od-tok', JSON.stringify(v)) : localStorage.removeItem('mgh-od-tok'); } catch { } } };
async function odLogin(after) {
  if (!OD.cid()) return toast(t('Renseignez d\'abord l\'ID d\'application Azure.'), 3500);
  const ver = b64u(crypto.getRandomValues(new Uint8Array(48))), ch = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver))), state = b64u(crypto.getRandomValues(new Uint8Array(12)));
  sessionStorage.setItem('mgh-od-pkce', JSON.stringify({ ver, state, after }));
  location.href = OD.auth + 'authorize?' + new URLSearchParams({ client_id: OD.cid(), response_type: 'code', redirect_uri: OD.redirect, response_mode: 'query', scope: OD.scope, code_challenge: ch, code_challenge_method: 'S256', state, prompt: 'select_account' });
}
async function odTokenReq(params) {
  const r = await fetch(OD.auth + 'token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(Object.assign({ client_id: OD.cid(), scope: OD.scope }, params)) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error || r.status);
  tok.set({ at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000 }); return j.access_token;
}
async function odToken() {
  const v = tok.get(); if (v && v.exp > Date.now()) return v.at;
  if (v && v.rt) { try { return await odTokenReq({ grant_type: 'refresh_token', refresh_token: v.rt }); } catch { tok.set(null); } }
  return null;
}
async function odFetch(path, opt = {}) {
  const at = await odToken(); if (!at) throw Object.assign(new Error('login'), { login: true });
  const r = await fetch('https://graph.microsoft.com/v1.0' + path, Object.assign({}, opt, { headers: Object.assign({ Authorization: 'Bearer ' + at }, opt.headers || {}) }));
  if (r.status === 401) { tok.set(null); throw Object.assign(new Error('login'), { login: true }); }
  if (!r.ok) throw new Error('Graph ' + r.status); return r;
}
const odPath = n => `/me/drive/root:/${encodeURIComponent(OD.folder)}/${encodeURIComponent(n)}`;
async function odBackup() {
  try { if (!(await odToken())) return odLogin('backup'); const b = await buildBackup(); if (!b) return; toast(t('Envoi vers OneDrive…'), 4000);
    await odFetch(odPath(b.name) + ':/content', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: b.file });
    toast(t('{n} dossier(s) sauvegardé(s) sur OneDrive, dossier « MGH Mesure ».', { n: b.n }), 4000);
  } catch (e) { if (e.login) odLogin('backup'); else toast(t('Échec OneDrive : {e}', { e: e.message }), 5000); }
}
async function odRestore() {
  try { if (!(await odToken())) return odLogin('restore');
    const j = await (await odFetch(`/me/drive/root:/${encodeURIComponent(OD.folder)}:/children?$select=id,name,size,lastModifiedDateTime&$top=200`)).json();
    const files = (j.value || []).filter(f => /\.json$/i.test(f.name)).sort((a, b) => b.lastModifiedDateTime.localeCompare(a.lastModifiedDateTime));
    if (!files.length) return toast(t('Aucune sauvegarde dans OneDrive / MGH Mesure.'), 3500);
    dialog(t('Restaurer depuis OneDrive'), files.slice(0, 30).map((f, i) => `<label style="display:flex;gap:8px;padding:6px 0;border-bottom:1px solid var(--line)"><input type="radio" name="odf" value="${i}" ${i ? '' : 'checked'}><span class="small">${esc(f.name)}<br>${new Date(f.lastModifiedDateTime).toLocaleString(LANG === 'en' ? 'en-GB' : 'fr-BE')} · ${fmt(f.size / 1048576, 1)} Mo</span></label>`).join(''), d => {
      const f = files[+d.querySelector('input[name=odf]:checked').value];
      setTimeout(async () => { try { toast(t('Téléchargement…'), 4000); restoreBackup(await (await odFetch(`/me/drive/items/${f.id}/content`)).blob()); } catch (e) { toast(t('Échec OneDrive : {e}', { e: e.message }), 5000); } }, 50);
    });
  } catch (e) { if (e.login) odLogin('restore'); else toast(t('Échec OneDrive : {e}', { e: e.message }), 5000); }
}
$('#iOdCid').value = OD.cid(); $('#iOdCid').onchange = e => { try { localStorage.setItem('mgh-od-cid', e.target.value.trim()); } catch { } tok.set(null); odUi(); };
$('#bOdUp').onclick = odBackup; $('#bOdDown').onclick = odRestore; $('#bOdOut').onclick = () => { tok.set(null); odUi(); toast(t('Déconnecté de OneDrive.')); };
$('#odRedirect').textContent = OD.redirect;
function odUi() { const on = !!OD.cid(); $('#bOdUp').disabled = $('#bOdDown').disabled = !on; $('#bOdOut').style.display = tok.get() ? 'inline-block' : 'none'; }
(async () => { // retour d'authentification Microsoft
  const q = new URLSearchParams(location.search), pk = JSON.parse(sessionStorage.getItem('mgh-od-pkce') || 'null');
  if (!pk || (!q.get('code') && !q.get('error'))) return odUi();
  history.replaceState(null, '', OD.redirect); sessionStorage.removeItem('mgh-od-pkce');
  if (q.get('error') || q.get('state') !== pk.state) return toast(t('Connexion OneDrive refusée ou annulée.'), 4000);
  try { await odTokenReq({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: OD.redirect, code_verifier: pk.ver }); odUi();
    $('#nav [data-v="v-dos"]').click(); if (pk.after === 'backup') odBackup(); if (pk.after === 'restore') odRestore();
  } catch (e) { toast(t('Échec OneDrive : {e}', { e: e.message }), 5000); }
})();
$('#cbAuto').checked = autoOn(); $('#cbAuto').onchange = e => { try { localStorage.setItem('mgh-auto', e.target.checked ? '1' : '0'); } catch { } };


/* ---------- Guide d'utilisation ---------- */
function openGuide(i) {
  const g = GUIDE[LANG] || GUIDE.fr;
  $('#gTitle').textContent = g.title;
  $('#gToc').innerHTML = g.toc.map((x, k) => `<a href="#g${k}" data-k="${k}">${k + 1}. ${x}</a>`).join('');
  $('#gBody').innerHTML = g.body.map((b, k) => `<h3 id="g${k}"><span>${k + 1}</span>${g.toc[k]}</h3>${b}`).join('') + `<p class="small" style="margin-top:18px">MGH Mesure v${VERSION}</p>`;
  $('#gToc').querySelectorAll('a').forEach(a => a.onclick = e => { e.preventDefault(); $('#g' + a.dataset.k).scrollIntoView({ block: 'start' }); });
  $('#guide').style.display = 'flex'; $('#gBody').scrollTop = 0;
  if (i != null) setTimeout(() => $('#g' + i).scrollIntoView({ block: 'start' }), 30);
  try { localStorage.setItem('mgh-guide-seen', '1'); } catch { }
}
$('#bHelp').onclick = () => openGuide(); $('#bHelp2').onclick = () => openGuide();
$('#gClose').onclick = () => $('#guide').style.display = 'none';
try { if (!localStorage.getItem('mgh-guide-seen')) setTimeout(() => openGuide(), 400); } catch { }

/* ---------- Démarrage ---------- */
function refreshAll() { renderList(); updateChip(); setTool(S.tool); listDossiers(); if ($('#v-plan').classList.contains('on')) renderPlan(); if ($('#v-3d').classList.contains('on')) build3D(); }
applyLang(); resize(); listDossiers();
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));
if (location.hostname === 'localhost') window.__S = S; // tests
if (location.hostname === 'localhost') window.__hull = hullData;
if (location.hostname === 'localhost') { window.__toMM = toMM; }
