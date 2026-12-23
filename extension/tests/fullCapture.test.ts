import test from 'node:test';
import assert from 'node:assert/strict';
import { computeScrollSteps, planCanvasSlices } from '../src/content/fullCapture.ts';

test('planCanvasSlices returns single full slice when height fits within maxSliceHeight', () => {
  const bands = planCanvasSlices(1200, 1600, 140, 8);
  assert.deepEqual(bands, [{ sy: 0, sh: 1200 }]);
});

test('planCanvasSlices slices tall canvas with overlap and always covers the very bottom (教育经历)', () => {
  const totalHeight = 4200;
  const bands = planCanvasSlices(totalHeight, 1600, 140, 8);
  assert.ok(bands.length >= 3 && bands.length <= 8);
  assert.equal(bands[0].sy, 0);
  // Consecutive bands overlap
  for (let i = 1; i < bands.length; i++) {
    assert.ok(bands[i].sy < bands[i - 1].sy + bands[i - 1].sh, `band ${i} should overlap previous band`);
  }
  // Last band reaches the bottom pixel
  const last = bands[bands.length - 1];
  assert.equal(last.sy + last.sh, totalHeight);
});

test('planCanvasSlices guarantees bottom coverage even when capped at maxSlices', () => {
  const totalHeight = 20000;
  const bands = planCanvasSlices(totalHeight, 1600, 140, 5);
  assert.equal(bands.length, 5);
  const last = bands[bands.length - 1];
  assert.equal(last.sy + last.sh, totalHeight);
});

test('computeScrollSteps returns [0] when content fits in viewport', () => {
  assert.deepEqual(computeScrollSteps(820, 800), [0]);
});

test('computeScrollSteps walks from 0 to maxScrollTop with overlap and guarantees bottom screen', () => {
  const scrollHeight = 2400;
  const clientHeight = 800;
  const steps = computeScrollSteps(scrollHeight, clientHeight, 8, 0.18);
  assert.equal(steps[0], 0);
  assert.equal(steps[steps.length - 1], scrollHeight - clientHeight);
  // Overlap check: next top advances less than clientHeight
  for (let i = 1; i < steps.length; i++) {
    assert.ok(steps[i] > steps[i - 1]);
    assert.ok(steps[i] - steps[i - 1] < clientHeight);
  }
});
