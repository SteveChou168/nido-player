// The player works like the app's: same areas, same distances, same limits (ui/player/PlayerShell.kt).
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const D = JSON.parse($('#data').textContent), T = D.player, root = document.documentElement;
const still = matchMedia('(prefers-reduced-motion: reduce)'), phone = matchMedia('(max-width: 700px)');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, k) => a + (b - a) * k, soft = (k) => k * k * (3 - 2 * k);
const clock = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const put = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
const icon = (k) => $('#icons').content.querySelector('[data-k=' + k + ']').innerHTML;
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } } };

const stage = $('#stage'), screen = $('#screen'), video = $('#video'), seek = $('#seek'), hud = $('#hud'), toast = $('#toast'), cue = $('#cue');
const S = { film: 0, live: false, bright: 0.5, volume: 1, rate: 1, zoom: 1, x: 0, y: 0, cc: true, fill: true, seen: {}, size: 1, style: 1 };
let at = store.get('nido.at', {}), ghost = false;

/* ---------- Sound: past 100% the page amplifies, with a limiter behind it ---------- */
let ctx, gain;
function sound() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    gain = ctx.createGain(); gain.gain.value = S.volume;
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -2; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.002; limit.release.value = 0.12;
    ctx.createMediaElementSource(video).connect(gain).connect(limit).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
}

/* ---------- What the screen says ---------- */
let hudTimer, toastTimer;
function show(kind, part, text, hot) {
  $('#hudicon').innerHTML = kind ? icon(kind) : ''; $('#hudbar').style.width = part * 100 + '%'; $('#hudnum').textContent = text;
  hud.classList.toggle('plain', !kind); hud.classList.toggle('hot', !!hot); hud.classList.add('on'); toast.classList.remove('on');
  clearTimeout(hudTimer); hudTimer = setTimeout(() => hud.classList.remove('on'), 1100);
}
function say(text) { toast.textContent = text; toast.classList.add('on'); hud.classList.remove('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('on'), 2200); }
function setBright(v, quiet) { S.bright = clamp(v, 0, 1); video.style.filter = 'brightness(' + (S.bright <= 0.5 ? 0.15 + S.bright * 1.7 : 1 + (S.bright - 0.5) * 3.2).toFixed(3) + ')'; if (!quiet) show('bright', S.bright, Math.round(S.bright * 100) + '%'); }
function setVolume(v, quiet) { S.volume = clamp(v, 0, 2); if (gain) gain.gain.setTargetAtTime(S.volume, ctx.currentTime, 0.02); if (!quiet) show('volume', S.volume / 2, Math.round(S.volume * 100) + '%', S.volume > 1.004); }
function setRate(r) { S.rate = r; video.playbackRate = r; $('#rate').textContent = r + '×'; $('#rate').classList.toggle('lit', r !== 1); $$('#speeds button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.speed === r))); }
/* On an upright phone the picture is cropped at the sides, so the view follows the story: [second, centre of interest]. */
const EYE = [[0, 0.3], [4.4, 0.32], [7.4, 0.84], [9, 0.84], [9.3, 0.16], [12, 0.2], [14.4, 0.7], [19, 0.7], [19.3, 0.44], [28, 0.42], [28.3, 0.76], [31, 0.74], [34.6, 0.36], [36, 0.36], [36.3, 0.4], [46, 0.4]];
function aim() {
  const [bw, , w] = base(); S.off = 0;
  if (!S.fill || bw < w + 2 || !film().lines || !S.live) { video.style.objectPosition = ''; return; }
  const t = video.currentTime, i = Math.max(1, EYE.findIndex(([a]) => a > t)), [a, x] = EYE[i - 1], [b, y] = EYE[i], room = (bw - w) / 2;
  S.off = clamp((0.5 - mix(x, y, soft(clamp((t - a) / (b - a), 0, 1)))) * bw, -room, room); video.style.objectPosition = (0.5 - S.off / room / 2) * 100 + '% 50%';
}
/* The size of the picture before zooming. */
function base() { const w = screen.clientWidth, h = screen.clientHeight, r = (video.videoWidth || 16) / (video.videoHeight || 9), s = S.fill ? Math.max(w / r, h) : Math.min(w / r, h); return [s * r, s, w, h]; }
function setZoom(z, x, y, quiet) {
  const [bw, bh, w, h] = base(); S.zoom = clamp(z, 1, 5); if (S.zoom < 1.01) { S.zoom = 1; x = y = 0; }
  const mx = Math.max(0, (Math.min(bw, w) * S.zoom - w) / 2), my = Math.max(0, (Math.min(bh, h) * S.zoom - h) / 2); S.x = clamp(x, -mx, mx); S.y = clamp(y, -my, my);
  video.style.transform = S.zoom === 1 ? '' : 'translate(' + S.x + 'px,' + S.y + 'px) scale(' + S.zoom + ')';
  if (!quiet) show('', 0, Math.round(S.zoom * 100) + '%');
}
function setFill(f) { S.fill = f; stage.classList.toggle('whole', !f); setZoom(1, 0, 0, true); }

/* ---------- Playing ---------- */
const film = () => D.films[S.film];
const long = () => video.duration || film().len;
const asset = (f) => (/^https/.test(f.src) ? f.src : new URL(f.src, location.href).href);
function begin() { sound(); stage.classList.add('live'); S.live = true; $('#head').hidden = true; $('#snap').hidden = true; const p = video.play(); if (p) p.catch(() => {}); wake(); }
function toggle() { if (video.paused) begin(); else { video.pause(); wake(); } }
function load(i, play) {
  keep(); S.film = (i + D.films.length) % D.films.length; const f = film(); S.seen = {};
  if (video.src !== asset(f)) { video.src = f.src; if (S.film) video.removeAttribute('poster'); }
  setFill(!!f.fill); setRate(1); cue.hidden = true; $('#line').hidden = true;
  $('#file').textContent = f.name + '.mp4'; $('#len').textContent = clock(f.len); seek.max = f.len * 10; $('#cc').classList.toggle('lit', !!f.lines && S.cc);
  const t = at[f.id]; if (t > 2 && t < f.len - 2) { video.currentTime = t; if (play) say(put(T.from, { t: clock(t) })); }
  $$('.card').forEach((c) => c.classList.toggle('on', +c.dataset.film === S.film));
  if (play) begin();
  tick();
}
function go(t) { video.currentTime = clamp(t, 0, long() - 0.05); if (video.ended || !S.live) S.live = true; $('#head').hidden = true; stage.classList.add('live'); tick(); }
/* Remembered like in the app: per film, unless incognito is on. */
function keep() { if (ghost || !S.live) return; const t = video.currentTime; if (t > 2 && t < long() - 2) at[film().id] = Math.round(t * 10) / 10; else delete at[film().id]; store.set('nido.at', at); marks(); }
function marks() { D.films.forEach((f, i) => { const c = $('[data-film="' + i + '"]'), t = ghost ? 0 : at[f.id] || 0; c.style.setProperty('--at', t / f.len); $('small', c).textContent = t ? put(D.shelf.at, { t: clock(t) }) : c.dataset.note; }); }

const CUES = [['bright', 10.4, 13.9], ['zoom', 14.2, 18.2], ['volume', 20.4, 26], ['shot', 32.4, 35.8]];
let saved = 0;
function tick() {
  const t = video.currentTime, f = film();
  if (document.activeElement !== seek || !seek.matches(':active')) seek.value = t * 10;
  seek.style.setProperty('--p', t / long() * 100 + '%'); seek.setAttribute('aria-valuetext', clock(t)); $('#now').textContent = clock(t);
  aim();
  const line = S.live && S.cc && f.lines && f.lines.find(([a, b]) => t >= a && t < b), box = $('#line');
  box.hidden = !line; if (line && box.textContent !== line[2]) box.firstChild.textContent = line[2];
  const c = S.live && f.lines && !video.paused && CUES.find(([k, a, b]) => t >= a && t < b && !S.seen[k]);
  cue.hidden = !c; if (c && cue.dataset.k !== c[0]) { cue.dataset.k = c[0]; cue.textContent = T.cues[c[0]]; }
  if (S.found === 'there' && t < 19) boat(S.zoom, true);
  if (S.found && t >= 19) { S.found = false; ease(500, (k) => setZoom(mix(S.zoom, 1, k), S.x * (1 - k), S.y * (1 - k), true)); }
  if (!video.paused && Math.abs(t - saved) > 1) { saved = t; keep(); }
}
let frame; const loop = () => { tick(); frame = requestAnimationFrame(loop); };
video.addEventListener('play', () => { stage.classList.add('playing'); $('#toggle').innerHTML = icon('pause'); $('#toggle').setAttribute('aria-label', T.pause); cancelAnimationFrame(frame); loop(); });
video.addEventListener('pause', () => { stage.classList.remove('playing'); $('#toggle').innerHTML = icon('play'); $('#toggle').setAttribute('aria-label', T.play); cancelAnimationFrame(frame); tick(); keep(); wake(); });
video.addEventListener('ended', () => { delete at[film().id]; if (!ghost) store.set('nido.at', at); marks(); setBright(0.5, true); setZoom(1, 0, 0, true); if (!S.film) { S.live = false; stage.classList.remove('live', 'quiet'); $('#head').hidden = false; video.load(); tick(); } });
video.addEventListener('loadedmetadata', () => { video.playbackRate = S.rate; });
video.addEventListener('error', () => { if (S.live) { say(T.lost); stage.classList.remove('playing'); } });

/* Controls fade while the film runs. */
/* Keeps the boat in the middle: the same camera move as in film/film.html, shot s2. */
function boat(n, quiet) {
  const q = soft(clamp((video.currentTime - 9) / 10.6, 0, 1)), z = mix(1.03, 1.12, q), edge = 0.5 / z, [bw, bh] = base();
  setZoom(n, -((0.683 - clamp(mix(0.40, 0.55, q), edge, 1 - edge)) * z * bw + (S.off || 0)) * n, -(0.567 - clamp(mix(0.50, 0.54, q), edge, 1 - edge)) * z * bh * n, quiet);
}
let idle; function wake() { stage.classList.remove('quiet'); clearTimeout(idle); if (!video.paused) idle = setTimeout(rest, 2600); }
function rest() { if (!video.paused && !(g && g.mode === 'speed') && $('#ccbox').hidden && !stage.matches(':focus-within:has(:focus-visible)')) { stage.classList.add('quiet'); $('#speeds').hidden = true; $('#rate').setAttribute('aria-expanded', 'false'); } }
stage.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') wake(); }); stage.addEventListener('keydown', wake); $('#ctl').addEventListener('pointerdown', wake);

function ease(ms, step, done) { if (still.matches) { step(1); if (done) done(); return; } const t0 = performance.now(); const run = (n) => { const k = clamp((n - t0) / ms, 0, 1); step(soft(k)); if (k < 1) requestAnimationFrame(run); else if (done) done(); }; requestAnimationFrame(run); }

/* The suggestions in the film are buttons: pressing one makes the gesture for you. */
cue.addEventListener('click', () => {
  const k = cue.dataset.k; S.seen[k] = true; cue.hidden = true;
  if (k === 'bright') { const a = S.bright; ease(900, (e) => setBright(mix(a, 0.95, e))); }
  if (k === 'volume') { const a = S.volume; ease(900, (e) => setVolume(mix(a, 2, e))); }
  if (k === 'shot') shoot();
  if (k === 'zoom') {
    S.found = 'on the way'; ease(1100, (e) => boat(mix(1, 3.2, e)), () => { S.found = 'there'; });
  }
});

/* ---------- Gestures ---------- */
const hands = new Map(); let g = null, tap = null, holdTimer;
const zoneOf = (x) => (x < 1 / 5 ? 'left' : x > 4 / 5 ? 'right' : 'middle');
function step(side) { const n = performance.now(); if (tap && tap.combo && tap.side === side && n - tap.t < 700) tap.goal += side * 10; else tap = { combo: true, side, from: video.currentTime, goal: video.currentTime + side * 10 }; tap.t = n; tap.goal = clamp(tap.goal, 0, long() - 0.1); go(tap.goal); const d = Math.round(tap.goal - tap.from); show('', 0, clock(tap.goal) + '  ' + (d < 0 ? '−' : '+') + Math.abs(d)); }
screen.addEventListener('pointerdown', (e) => {
  if (e.button) return; S.found = false;
  if (!S.live) { begin(); return; }
  try { screen.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  const r = screen.getBoundingClientRect(); hands.set(e.pointerId, [e.clientX, e.clientY]);
  if (hands.size === 2) { clearTimeout(holdTimer); const [a, b] = [...hands.values()]; g = { mode: 'pinch', d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: S.zoom, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2, x: S.x, y: S.y }; return; }
  g = { mode: '', x0: e.clientX, y0: e.clientY, zone: zoneOf((e.clientX - r.left) / r.width), side: e.clientX - r.left < r.width / 2 ? -1 : 1, w: r.width, h: r.height, touch: e.pointerType !== 'mouse', px: S.x, py: S.y };
  clearTimeout(holdTimer); holdTimer = setTimeout(() => { if (g && !g.mode) { g.mode = 'speed'; g.before = S.rate; if (S.rate === 1) setRate(2); g.level = D.speeds.indexOf(S.rate); $('#speeds').hidden = false; stage.classList.remove('quiet'); if (navigator.vibrate) navigator.vibrate(12); } }, 420);
});
screen.addEventListener('pointermove', (e) => {
  if (!hands.has(e.pointerId) || !g) return; hands.set(e.pointerId, [e.clientX, e.clientY]);
  if (g.mode === 'pinch') { if (hands.size < 2) return; const [a, b] = [...hands.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); setZoom(g.z * d / g.d, g.x + (a[0] + b[0]) / 2 - g.mx, g.y + (a[1] + b[1]) / 2 - g.my); S.seen.zoom = true; return; }
  const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
  if (g.mode === 'speed') { const n = clamp(g.level + Math.round(dx / (g.w / 13)), 0, D.speeds.length - 1); if (Math.abs(dx) > 10) g.lock = D.speeds[n] !== 1; if (D.speeds[n] !== S.rate) setRate(D.speeds[n]); return; }
  if (!g.mode) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return; clearTimeout(holdTimer);
    // A mouse has one pointer, so a zoomed picture is dragged with it; two fingers do that on a phone.
    if (!g.touch && S.zoom > 1) g.mode = 'pan'; else if (Math.abs(dx) > Math.abs(dy)) { g.mode = 'seek'; g.t = video.currentTime; } else if (g.zone === 'middle') g.mode = 'swap'; else { g.mode = g.zone; g.v = g.zone === 'left' ? S.bright : S.volume; g.y0 = e.clientY; }
  }
  if (g.mode === 'pan') setZoom(S.zoom, g.px + dx, g.py + dy, true);
  if (g.mode === 'seek') { const t = clamp(g.t + dx / g.w * 90, 0, long() - 0.1), d = Math.round(t - g.t); video.currentTime = t; tick(); show('', 0, clock(t) + '  ' + (d < 0 ? '−' : '+') + Math.abs(d)); }
  if (g.mode === 'left') { S.seen.bright = true; setBright(g.v - (e.clientY - g.y0) / (g.h * 0.7)); }
  if (g.mode === 'right') { S.seen.volume = true; setVolume(g.v - (e.clientY - g.y0) / (g.h * 0.7)); }
  if (g.mode === 'swap' && !g.done && Math.abs(dy) > g.h * 0.12) { g.done = true; load(S.film + (dy < 0 ? 1 : -1), true); say(film().name + '.mp4'); }
});
function lift(e) {
  if (!hands.delete(e.pointerId) || !g) return; clearTimeout(holdTimer);
  if (g.mode === 'pinch') { if (!hands.size) g = null; return; }
  if (g.mode === 'speed') { if (!g.lock) { setRate(g.before === S.rate || g.before === 1 ? 1 : g.before); $('#speeds').hidden = true; } wake(); }
  if (!g.mode && e.type === 'pointerup') {
    const n = performance.now(), again = tap && n - tap.t < 330 && tap.side === g.side;
    if (again) { if (!tap.combo && tap.mouse) toggle(); step(g.side); } else { const quiet = stage.classList.contains('quiet'); tap = { t: n, side: g.side, mouse: !g.touch }; if (tap.mouse) toggle(); else if (quiet || video.paused) wake(); else { clearTimeout(idle); rest(); } }
    $('#ccbox').hidden = true; $('#cc').setAttribute('aria-expanded', 'false');
  }
  g = null;
}
screen.addEventListener('pointerup', lift); screen.addEventListener('pointercancel', lift); screen.addEventListener('contextmenu', (e) => { if (S.live) e.preventDefault(); });
screen.addEventListener('wheel', (e) => { if (!e.ctrlKey || !S.live) return; e.preventDefault(); const r = screen.getBoundingClientRect(), cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2, n = clamp(S.zoom * Math.exp(-e.deltaY / 220), 1, 5), k = n / S.zoom; S.seen.zoom = true; setZoom(n, cx - (cx - S.x) * k, cy - (cy - S.y) * k); }, { passive: false });
stage.addEventListener('keydown', (e) => {
  if (e.target.closest('button, input')) return;
  const move = { ' ': toggle, ArrowLeft: () => step(-1), ArrowRight: () => step(1), ArrowUp: () => (e.shiftKey ? setBright(S.bright + 0.05) : setVolume(S.volume + 0.1)), ArrowDown: () => (e.shiftKey ? setBright(S.bright - 0.05) : setVolume(S.volume - 0.1)), '+': () => setZoom(S.zoom + 0.25, S.x, S.y), '=': () => setZoom(S.zoom + 0.25, S.x, S.y), '-': () => setZoom(S.zoom - 0.25, S.x, S.y) }[e.key];
  if (move) { e.preventDefault(); move(); }
});
screen.tabIndex = 0; screen.setAttribute('role', 'group'); screen.setAttribute('aria-label', T.label);

/* ---------- Buttons ---------- */
$('#big').addEventListener('click', begin); $('#toggle').addEventListener('click', toggle);
$('#prev').addEventListener('click', () => load(S.film - 1, true)); $('#next').addEventListener('click', () => load(S.film + 1, true));
seek.addEventListener('input', () => go(seek.value / 10));
$('#rate').addEventListener('click', () => { const s = $('#speeds'); s.hidden = !s.hidden; $('#rate').setAttribute('aria-expanded', String(!s.hidden)); });
$('#speeds').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { setRate(+b.dataset.speed); wake(); } });
$('#fit').addEventListener('click', () => { setFill(!S.fill); say(T.fits[S.fill ? 0 : 1]); });
$('#full').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {}); else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); });
$('#cc').addEventListener('click', () => { if (!film().lines) { say(T.none); return; } const b = $('#ccbox'); b.hidden = !b.hidden; $('#cc').setAttribute('aria-expanded', String(!b.hidden)); });
$('#ccbox').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return; $$('button', b.parentNode).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  if (b.dataset.cc) { S.cc = b.dataset.cc === '1'; $('#cc').classList.toggle('lit', S.cc); } if (b.dataset.size) stage.dataset.size = b.dataset.size; if (b.dataset.style) stage.dataset.style = b.dataset.style; tick();
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#ccbox, #cc')) { $('#ccbox').hidden = true; $('#cc').setAttribute('aria-expanded', 'false'); } });
let shotUrl;
function shoot() {
  if (!video.videoWidth) return; const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight; c.getContext('2d').drawImage(video, 0, 0);
  stage.classList.remove('flash'); void stage.offsetWidth; stage.classList.add('flash');
  c.toBlob((b) => { if (!b) return; URL.revokeObjectURL(shotUrl); shotUrl = URL.createObjectURL(b); const box = $('#snap'), t = clock(video.currentTime).replace(':', '-'); $('img', box).src = shotUrl; $('a', box).href = shotUrl; $('a', box).download = film().name + '_' + t + '.jpg'; box.hidden = false; clearTimeout(box.timer); box.timer = setTimeout(() => { box.hidden = true; }, 7000); }, 'image/jpeg', 0.92);
}
$('#shot').addEventListener('click', shoot);

/* ---------- The library ---------- */
$$('.card').forEach((c) => { c.dataset.note = $('small', c).textContent; c.addEventListener('click', () => { load(+c.dataset.film, true); stage.scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth', block: 'end' }); scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' }); }); });
$('#filter').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); let n = 0; $$('.card').forEach((c) => { const hit = $('b', c).textContent.toLowerCase().includes(q); c.hidden = !hit; n += hit; }); $('#shelfsay').textContent = n ? '' : put(D.shelf.none, { q: e.target.value.trim() }); });
$('#ghost').addEventListener('change', (e) => { ghost = e.target.checked; $('#shelfsay').textContent = ghost ? D.shelf.offP : ''; marks(); });

/* ---------- The gesture map ---------- */
const map = $('#map'), pic = $('.map__pic img'), fingers = $$('.finger'), mh = $('.hud', map), next = $('.map__next'); let act = 0;
function sayMap(kind, part, text, hot) { $('span', mh).innerHTML = kind ? icon(kind) : ''; $('b', mh).style.width = part * 100 + '%'; $('em', mh).textContent = text; mh.classList.toggle('plain', !kind); mh.classList.toggle('hot', !!hot); mh.classList.add('on'); }
const finger = (i, x, y, o) => { fingers[i].style.transform = 'translate(' + x * map.clientWidth + 'px,' + y * map.clientHeight + 'px)'; fingers[i].style.opacity = o; };
const MOVES = {
  bright: [2200, (k) => { finger(0, 0.1, mix(0.66, 0.24, k), 1); pic.style.filter = 'brightness(' + mix(0.8, 2.5, k) + ')'; sayMap('bright', mix(0.3, 0.95, k), Math.round(mix(30, 95, k)) + '%'); }],
  volume: [2200, (k) => { finger(0, 0.9, mix(0.66, 0.24, k), 1); const v = mix(0.6, 2, k); sayMap('volume', v / 2, Math.round(v * 100) + '%', v > 1); }],
  swap: [1500, (k) => { finger(0, 0.5, mix(0.7, 0.3, k), 1); pic.style.transform = 'translateY(' + -k * 100 + '%)'; next.style.transform = 'translateY(' + (1 - k) * 100 + '%)'; }],
  seek: [2200, (k) => { finger(0, mix(0.3, 0.72, k), 0.5, 1); const t = 12 + k * 28; sayMap('', 0, clock(t) + '  +' + Math.round(k * 28)); pic.style.transform = 'scale(1.15) translateX(' + mix(4, -4, k) + '%)'; }],
  tap: [1500, (k) => { const n = Math.min(3, Math.floor(k * 3.99)); finger(0, 0.76, 0.5, (k * 4) % 1 < 0.55 ? 1 : 0.2); sayMap('', 0, n ? '+' + n * 10 : '+0'); }],
  speed: [2400, (k) => { finger(0, mix(0.45, 0.68, clamp(k * 1.6 - 0.6, 0, 1)), 0.52, 1); sayMap('', 0, D.speeds[Math.round(mix(4, 6, clamp(k * 1.6 - 0.6, 0, 1)))] + '×'); }],
  zoom: [2600, (k) => { const s = mix(1, 5, k), d = mix(0.05, 0.2, k); finger(0, 0.6 - d, 0.55 + d * 0.8, 1); finger(1, 0.6 + d, 0.55 - d * 0.8, 1); pic.style.transformOrigin = '71% ' + (map.clientHeight > map.clientWidth ? 57 : 56.500) + '%'; pic.style.filter = 'brightness(' + mix(1, 1.7, k) + ')'; pic.style.transform = 'scale(' + s + ')'; sayMap('', 0, Math.round(s * 100) + '%'); }],
  exit: [1300, (k) => { const o = (k * 2.6) % 1 < 0.5 ? 1 : 0.15; finger(0, 0.44, 0.5, o); finger(1, 0.56, 0.46, o); pic.style.opacity = k > 0.75 ? mix(1, 0, (k - 0.75) * 4) : 1; }],
};
function demo(k) {
  const id = ++act, [ms, run] = MOVES[k]; clearTimeout(map.timer); mh.classList.remove('on'); pic.removeAttribute('style'); next.removeAttribute('style'); fingers.forEach((f) => { f.style.opacity = 0; }); $$('[data-move]').forEach((b) => b.classList.toggle('on', b.dataset.move === k));
  ease(ms, (e) => { if (id === act) run(e); }, () => { if (id !== act) return; fingers.forEach((f) => { f.style.opacity = 0; }); map.timer = setTimeout(() => { if (id === act) { mh.classList.remove('on'); pic.style.transition = 'transform .5s, filter .5s, opacity .5s'; pic.style.transform = pic.style.filter = pic.style.opacity = ''; next.style.transition = 'transform .5s'; next.style.transform = ''; $$('[data-move]').forEach((b) => b.classList.remove('on')); } }, 1300); });
}
$$('[data-move]').forEach((b) => b.addEventListener('click', () => { demo(b.dataset.move); if (phone.matches && b.closest('.moves__list')) map.scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth', block: 'center' }); }));
new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); if (!still.matches) demo('bright'); } }, { threshold: 0.6 }).observe(map);

/* ---------- Looks ---------- */
const sysDark = matchMedia('(prefers-color-scheme: dark)'), pickIn = (n, v) => $('input[name=' + n + '][value=' + v + ']');
let look = store.get('nido.look', {});
function paint() { const m = look.look || 'system'; root.dataset.look = m === 'system' ? (sysDark.matches ? 'dark' : 'light') : m; root.dataset.accent = look.accent || 'amber'; $('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--bg').trim(); }
for (const n of ['look', 'accent']) { const p = pickIn(n, look[n] || (n === 'look' ? 'system' : 'amber')); if (p) p.checked = true; $$('input[name=' + n + ']').forEach((i) => i.addEventListener('change', () => { look[n] = i.value; store.set('nido.look', look); paint(); })); }
sysDark.addEventListener('change', paint); paint();

/* ---------- The rest ---------- */
$('.menu').addEventListener('click', (e) => { if (e.target.closest('a')) $('.menu').open = false; });
document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) $('.menu').open = false; });
new IntersectionObserver(([e]) => $('.dock').classList.toggle('on', !e.isIntersecting && e.boundingClientRect.top < 0)).observe($('#take'));
document.addEventListener('visibilitychange', () => { if (document.hidden) { keep(); video.pause(); } }); addEventListener('pagehide', keep);
addEventListener('resize', () => setZoom(S.zoom, S.x, S.y, true));
S.live = false; load(0, false); marks();
if (at.lantern > 2) { $('#big').setAttribute('aria-label', put(T.resume, { t: clock(at.lantern) })); say(put(T.resume, { t: clock(at.lantern) })); }
