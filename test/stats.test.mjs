// Unit tests for the statistics and the series analysis. Run: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../lib/stats.mjs';
import { analyzeSeries, onGrid } from '../lib/analyze.mjs';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }
function pricesFrom(rets, p0 = 1) { const px = [p0]; for (const x of rets) px.push(px[px.length - 1] * (1 + x)); return px; }

test('beta and r2 recover a known linear relation', () => {
  const r = rng(1), x = [], y = [];
  for (let i = 0; i < 4000; i++) { const a = gauss(r) * 0.02; x.push(a); y.push(1.5 * a + gauss(r) * 0.02); }
  assert.ok(Math.abs(S.beta(y, x) - 1.5) < 0.05);
  // var(y) = 2.25*4e-4 + 4e-4, so r2 = 0.9/1.3
  assert.ok(Math.abs(S.r2(y, x) - 0.9 / 1.3) < 0.03);
});

test('a perfect hedge removes all volatility, a zero hedge removes none', () => {
  const x = [0.01, -0.02, 0.03, -0.01, 0.02];
  const y = x.map((v) => 2 * v);
  assert.ok(Math.abs(S.volReduction(y, x, 2) - 1) < 1e-12);
  assert.equal(S.volReduction(y, x, 0), 0);
});

test('walk-forward folds never use test data to fit', () => {
  const y = Array.from({ length: 100 }, (_, i) => (i < 60 ? 0.01 * Math.sin(i) : 0.05 * Math.sin(i)));
  const x = y.map((v, i) => (i < 60 ? v : -v));
  const folds = S.walkForward(y, x, 30, 10);
  assert.equal(folds.length, 7);
  assert.equal(folds[0].start, 30);
  // The fold whose test window starts at bar 60 was fitted on bars 30-59 only, where y == x.
  const f = folds.find((k) => k.start === 60);
  assert.ok(Math.abs(f.beta - 1) < 1e-9);
  assert.ok(f.reduction < 0, 'the sign flip after the fit window makes that fold worse');
});

test('grade bands follow the 25th percentile score', () => {
  const mk = (v) => Array.from({ length: 8 }, () => ({ beta: 1, reduction: v }));
  assert.equal(S.grade(mk(0.5)).band.key, 'mostly');
  assert.equal(S.grade(mk(0.25)).band.key, 'partly');
  assert.equal(S.grade(mk(0.1)).band.key, 'barely');
  assert.equal(S.grade(mk(0.01)).band.key, 'none');
  assert.equal(S.grade(mk(0.5).slice(0, 3)).score, null, 'needs at least 4 folds');
});

test('effective bets: identical coins count as one bet, independent ones as N', () => {
  const r = rng(7), a = Array.from({ length: 3000 }, () => gauss(r) * 0.03);
  assert.ok(Math.abs(S.effectiveBets([a, a, a], [1 / 3, 1 / 3, 1 / 3]) - 1) < 1e-9);
  const ind = [0, 1, 2, 3].map(() => Array.from({ length: 3000 }, () => gauss(r) * 0.03));
  assert.ok(Math.abs(S.effectiveBets(ind, [0.25, 0.25, 0.25, 0.25]) - 4) < 0.4);
});

test('risk shares sum to one', () => {
  const r = rng(3), s = [0, 1, 2].map(() => Array.from({ length: 500 }, () => gauss(r) * 0.02));
  const sum = S.riskShares(s, [0.5, 0.3, 0.2]).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('onGrid forward-fills and counts missing bars', () => {
  const { px, gaps, first } = onGrid([1, 2, 3, 4, 5], [[2, 10], [4, 12]]);
  assert.deepEqual(px, [null, 10, 10, 12, 12]);
  assert.equal(gaps, 2);
  assert.equal(first, 2);
});

test('analyzeSeries: a coin that is 1.2x SOL plus noise, with SOL held directly', () => {
  const r = rng(11), n = 541;
  const solR = Array.from({ length: n - 1 }, () => gauss(r) * 0.02);
  const coinR = solR.map((x) => 1.2 * x + gauss(r) * 0.015);
  const res = analyzeSeries({ assets: [{ key: 'C', value: 7000, px: pricesFrom(coinR) }], sol: pricesFrom(solR, 100), solDirect: 3000, solPrice: 100 });
  assert.ok(res.justSol > 0.6 && res.justSol < 0.95);
  assert.ok(Math.abs(res.exposure.hiddenSol - 7000 * 1.2) < 600);
  assert.equal(res.hedge.swapUsd, Math.min(res.hedge.targetUsd, 3000 - 0.02 * 100));
  assert.ok(Math.abs(res.hedge.swapUsd + res.hedge.perpUsd - res.hedge.targetUsd) < 1e-6);
  assert.ok(['mostly', 'partly'].includes(res.grade.band.key));
  assert.equal(res.folds.length, 8);
  assert.ok(res.worst.raw <= res.best.raw);
});

test('analyzeSeries: a coin unrelated to SOL grades as Hardly SOL', () => {
  const r = rng(5), n = 541;
  const solR = Array.from({ length: n - 1 }, () => gauss(r) * 0.02);
  const coinR = Array.from({ length: n - 1 }, () => gauss(r) * 0.05);
  const res = analyzeSeries({ assets: [{ key: 'C', value: 1000, px: pricesFrom(coinR) }], sol: pricesFrom(solR, 100), solDirect: 0, solPrice: 100 });
  assert.equal(res.grade.band.key, 'none');
  assert.ok(res.justSol < 0.05);
  assert.equal(res.hedge.swapUsd, 0);
});

test('analyzeSeries: a SOL-only wallet is all SOL and needs no perp', () => {
  const r = rng(9), n = 541;
  const solR = Array.from({ length: n - 1 }, () => gauss(r) * 0.02);
  const res = analyzeSeries({ assets: [], sol: pricesFrom(solR, 100), solDirect: 5000, solPrice: 100 });
  assert.ok(Math.abs(res.justSol - 1) < 1e-9);
  assert.ok(Math.abs(res.hedge.targetUsd - 5000) < 1e-6);
  assert.equal(res.hedge.swapUsd, 5000 - 2);
  assert.ok(res.hedge.perpUsd <= 2 + 1e-9);
  assert.ok(Math.abs(res.maxRemovable - 1) < 1e-6);
});

test('onGrid seeds a quiet first bar with the last close before the window', () => {
  const { px, gaps } = onGrid([10, 11, 12], [[5, 1.5], [11, 2]]);
  assert.deepEqual(px, [1.5, 2, 2]);
  assert.equal(gaps, 2);
});
