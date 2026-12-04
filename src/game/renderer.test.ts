import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMERA_LEAD_MAX_PX,
  CAMERA_LEAD_TIME_SEC,
  TRAIL_SPEED_REF_PX,
  cameraLeadOffset,
  trailSpeedScale,
} from './renderer';

test('camera lead is proportional to velocity and clamped in magnitude', () => {
  assert.deepEqual(cameraLeadOffset(0, 0), { x: 0, y: 0 });

  const slow = cameraLeadOffset(100, 0);
  assert.ok(Math.abs(slow.x - 100 * CAMERA_LEAD_TIME_SEC) < 1e-9, `got ${slow.x}`);
  assert.equal(slow.y, 0);

  // Fast knockback: the lead saturates at CAMERA_LEAD_MAX_PX instead of
  // whipping the camera across the arena.
  const fast = cameraLeadOffset(2000, 0);
  assert.ok(Math.abs(Math.hypot(fast.x, fast.y) - CAMERA_LEAD_MAX_PX) < 1e-9);
  assert.ok(fast.x > 0);

  const diag = cameraLeadOffset(2000, 2000);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.y) - CAMERA_LEAD_MAX_PX) < 1e-9);
  assert.ok(diag.x > 0 && diag.y > 0, 'diagonal lead keeps its direction');

  const backwards = cameraLeadOffset(-100, 50);
  assert.ok(backwards.x < 0 && backwards.y > 0, 'lead follows the velocity sign');
});

test('trail scale grows with speed and saturates at the reference speed', () => {
  const still = trailSpeedScale(0);
  const mid = trailSpeedScale(TRAIL_SPEED_REF_PX / 2);
  const full = trailSpeedScale(TRAIL_SPEED_REF_PX);
  const over = trailSpeedScale(TRAIL_SPEED_REF_PX * 3);

  assert.ok(still.widthScale < mid.widthScale && mid.widthScale < full.widthScale);
  assert.ok(still.alphaScale < mid.alphaScale && mid.alphaScale < full.alphaScale);
  assert.ok(still.lengthScale < mid.lengthScale && mid.lengthScale < full.lengthScale);
  assert.equal(full.t, 1);
  assert.deepEqual(over, full, 'beyond the reference speed the scale saturates');
});
