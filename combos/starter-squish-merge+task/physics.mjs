// P-07 squish-merge physics and content checker: plain Node, no browser, no dependencies (a CI job or a jam can run it).
//
//   node elements/squish-merge/checks/physics.mjs               the shipped content: 20 seeds x up to 90 s of autoplay,
//                                                               frame pacing, a random player, content mutants and
//                                                               module mutants -> checks/physics.json
//   node elements/squish-merge/checks/physics.mjs game.html     a game built on the starter: its scripts run with a stub
//                                                               DOM (the game never boots), then GAME.tiers, GAME.specials,
//                                                               GAME.vessel and GAME.presets go through the same proof
//   --seeds N   --quick (6 seeds, no mutants)
//
// The proof per round (GameDNA_SquishMerge.selfTest): no ring point outside the vessel, no NaN, every body's area stays
// within 0.2..1.6 of its rest area (no explosion, no crush), the pile is at rest within 10 quiet seconds (bounded energy),
// every merge is two of tier k -> exactly one of k + 1 at the contact point, the autoplayer reaches tier 5 and the round
// ends in 30-90 s. pacingTest: 60 s fed as 30, 60 and 120 fps frames give the same state hash. Exit 0 = all pass.
// In the default mode every mutant must FAIL the proof.
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), EL = path.dirname(HERE);
const args = process.argv.slice(2), quick = args.includes('--quick'), si = args.indexOf('--seeds'), SEEDS = si >= 0 ? +args[si + 1] : quick ? 6 : 20;
const file = args.find((a, i) => !a.startsWith('--') && (si < 0 || i !== si + 1));
const MODULE_FILE = [path.join(EL, 'module/squish-merge.js'), path.join(HERE, 'squish-merge.js'), path.join(process.cwd(), 'squish-merge.js')].find(f => fs.existsSync(f));
const SRC = MODULE_FILE ? fs.readFileSync(MODULE_FILE, 'utf8') : null;
function load(src) { const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx); vm.runInContext(src, ctx); return ctx.GameDNA_SquishMerge; }
function stub() { const f = function () { return P; }; const P = new Proxy(f, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : P, apply: () => P, construct: () => P, set: () => true }); return P; }
function loadGame(f) {
  const html = fs.readFileSync(f, 'utf8'), scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const S = stub(), doc = { readyState: 'loading', addEventListener() {}, getElementById: () => S, querySelectorAll: () => [], createElement: () => S, documentElement: S };
  const ctx = { console, document: doc, location: { search: '' }, URLSearchParams, addEventListener() {}, matchMedia: () => ({ matches: false }), performance: { now: () => 0 }, requestAnimationFrame() {}, setTimeout() {}, navigator: {}, devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720 };
  ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
  scripts.forEach((s, i) => { try { vm.runInContext(s, ctx, { filename: 'script' + i }); } catch (e) { throw new Error('script ' + i + ': ' + e.message); } });
  if (!ctx.GAME || !ctx.GameDNA_SquishMerge) throw new Error('no GAME / GameDNA_SquishMerge in ' + f);
  return { M: ctx.GameDNA_SquishMerge, G: ctx.GAME };
}
const brief = r => ({ ok: r.ok, problems: r.problems.slice(0, 12), rounds: r.rows.length, ends: r.rows.map(x => x.end + '@' + x.sec).join(' '), best: r.rows.map(x => x.best).join(' '), worstArea: r.rows.length ? Math.min(...r.rows.map(x => x.area[0])) : null, maxRest: r.rows.length ? Math.max(...r.rows.map(x => x.rest)) : null, escaped: r.rows.reduce((a, x) => a + x.escaped, 0), merges: r.rows.reduce((a, x) => a + x.merges, 0) });
const out = { file: file || 'module/squish-merge.js', seeds: SEEDS }; let fail = false;

if (file && /\.html?$/.test(file)) {
  const { M, G } = loadGame(file), c = { tiers: G.tiers, specials: G.specials, vessel: G.vessel, presets: G.presets, params: G.params };
  out.shipped = G.shipped; out.tiers = G.tiers.map(t => t.id); out.specials = G.specials.map(t => t.id);
  out.content = G.check(); if (!out.content.ok) fail = true;
  if (out.content.ok) { const r = M.selfTest(Object.assign({ seeds: SEEDS }, c)); out.rounds = brief(r); out.seen = [...new Set(r.rows.flatMap(x => x.seen))]; if (!r.ok) fail = true;
    const p = M.pacingTest(Object.assign({ seconds: 30, seeds: [1, 2, 3] }, c)); out.pacing = p; if (!p.ok) fail = true;
    out.newTiers = out.tiers.filter(t => !G.shipped.tiers.includes(t)); out.newSpecials = out.specials.filter(t => !G.shipped.specials.includes(t)); out.newSeen = out.newTiers.concat(out.newSpecials).filter(t => out.seen.includes(t) || r.rows.some(x => x.best > 0 && G.tiers[x.best - 1] && G.tiers.slice(0, x.best).some(q => q.id === t))); }
} else {
  if (!SRC) throw new Error('module/squish-merge.js not found: give a game .html');
  const M = load(SRC), t0 = Date.now();
  out.content = M.checkContent(); if (!out.content.ok) fail = true;
  const r = M.selfTest({ seeds: SEEDS }); out.rounds = brief(r); out.rows = r.rows.map(x => ({ seed: x.seed, softness: x.softness, end: x.end, sec: x.sec, best: x.best, score: x.score, merges: x.merges, rest: x.rest, settle: x.settle, area: x.area, escaped: x.escaped, hash: x.hash })); if (!r.ok) fail = true;
  const p = M.pacingTest({ seconds: 60, seeds: [1, 2, 3] }); out.pacing = p; if (!p.ok) fail = true;
  // the tide line ends rounds: a random player overflows well before the clock in most rounds
  { let over = 0; const ends = []; for (let s = 1; s <= 12; s++) { let e = null; const g = M.create({ seed: s, softness: ['firm', 'soft', 'runny'][s % 3], auto: 'random', onEvent: ev => { if (ev.kind === 'end') e = ev; } }); for (let f = 0; f < 120 * 100 && !e; f++) g.step(); ends.push(e.reason + '@' + Math.round(g.state().ms / 1000)); if (e.reason === 'overflow') over++; }
    out.random = { overflow: over, of: 12, ends: ends.join(' '), ok: over >= 8 }; if (!out.random.ok) fail = true; }
  // softness changes play: the pile of the same drops sits lower when it is runnier (it fills gaps) and the firm one is roundest
  { const hs = {}; for (const k of ['firm', 'soft', 'runny']) { const g = M.create({ seed: 5, softness: k, auto: false, params: { roundSec: 0, overSec: 1e6 } }); g.step(); const xs = [70, 120, 180, 240, 290, 100, 150, 210, 260, 180]; xs.forEach((x, i) => { g.spawn(['puffnub', 'budkin', 'glowpot'][i % 3], x, 150); g.step(90); }); g.step(600);
      const B = g.raw(); let round = 0; B.forEach(b => { let lo = 1e9, hi = 0; for (let j = 0; j < b.n; j++) { const d = Math.hypot(b.px[j] - b.cx, b.py[j] - b.cy); lo = Math.min(lo, d); hi = Math.max(hi, d); } round += lo / hi; }); hs[k] = { top: Math.round(Math.min(...B.map(b => b.top))), roundness: Math.round(100 * round / B.length) / 100 }; }
    out.softness = Object.assign(hs, { ok: hs.firm.roundness > hs.soft.roundness && hs.soft.roundness > hs.runny.roundness && hs.runny.top >= hs.firm.top }); if (!out.softness.ok) fail = true; }
  if (!quick) {
    // content mutants: each must be refused by checkContent
    const T = M.TIERS, V = M.VESSEL, cm = {
      'vessel not convex': { vessel: Object.assign({}, V, { wall: V.wall.map((p, i) => i === 6 ? [p[0] + 60, p[1]] : p) }) },
      'tier sizes not growing': { tiers: T.map((t, i) => i === 3 ? Object.assign({}, t, { r: 20 }) : t) },
      'pressure out of range': { presets: { wild: Object.assign({}, M.SOFTNESS.soft, { pressure: 4 }) } },
      'tide line above the walls': { vessel: Object.assign({}, V, { line: 40 }) } };
    out.contentMutants = {}; for (const k in cm) { const c = M.checkContent(cm[k]); out.contentMutants[k] = { refused: !c.ok, why: c.problems[0] }; if (c.ok) fail = true; }
    // module mutants: string edits of the module source; each must FAIL the proof
    const MUT = {
      'tunnelling wall (a wall only stops points within 1.2 px of it)': ['if (d < 0) {', 'if (d < 0 && d > -1.2) {'],
      'pressure constant that explodes': ['lam = clamp(lam, -cap, cap);', 'lam = lam * 60;'],
      'a merge that makes two': ['S.bodies.push(nb); made.push(nb);', 'S.bodies.push(nb); made.push(nb); var nb2 = makeBody(\'tier\', k + 1, x, y - 6, 0.62); nb2.landed = true; S.bodies.push(nb2); made.push(nb2);'],
      'a merge of unequal kinds': ['m[0].idx === m[1].idx && !m[0].dead', 'Math.abs(m[0].idx - m[1].idx) <= 1 && !m[0].dead', "B.kind !== 'tier' || A.idx !== B.idx) return;", "B.kind !== 'tier') return;"],
      'frame-rate dependent step (dt scales gravity)': ['S.accUs += Math.round(dtMs * 1000); var n = 0; while (S.accUs >= STEP_US && n < 24) { S.accUs -= STEP_US; step(); n++; }', 'var n = 1; P.gravity = 1500 * dtMs / 8.333; step();'] };
    out.mutants = {};
    for (const k in MUT) { const e = MUT[k]; let src = SRC, missing = false; for (let i = 0; i < e.length; i += 2) { if (!src.includes(e[i])) missing = true; src = src.replace(e[i], e[i + 1]); }
      if (missing) { out.mutants[k] = { failed: false, why: 'ANCHOR MISSING' }; fail = true; continue; }
      const X = load(src); let res;
      if (k.startsWith('frame-rate')) { const p2 = X.pacingTest({ seconds: 20, seeds: [1] }); res = { ok: p2.ok, problems: p2.ok ? [] : ['hashes differ across frame pacings'] }; }
      else res = X.selfTest({ seeds: 3, reach: 0 });
      out.mutants[k] = { failed: !res.ok, why: res.problems[0] || null }; if (res.ok) fail = true; }
  }
  out.ms = Date.now() - t0;
}
out.ok = !fail;
if (!file) fs.writeFileSync(path.join(HERE, 'physics.json'), JSON.stringify(out, null, 1));
const show = Object.assign({}, out); delete show.rows; console.log(JSON.stringify(show, null, 1));
process.exit(fail ? 1 : 0);
