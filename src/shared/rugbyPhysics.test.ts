import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDecoyHesitationFactor,
  computeLeadIntercept,
  computePassFlightDuration,
  DEFENDER_DECOY_HESITATION_SEC,
  distMeters,
  evaluateBallArcZ,
  evaluateGrubberProgress,
  getPlayerSpeedProfile,
  KICK_PROFILES,
  metersToNormX,
  metersToNormY,
  PASS_SPEED_MPS,
  RUCK_TEMPO_SECONDS,
} from './rugbyPhysics';
import { PITCH_BOUNDS } from './types';

test('rugbyPhysics: true 100m x 70m pitch scale matches field markings', () => {
  assert.ok(Math.abs(metersToNormX(100) - (PITCH_BOUNDS.TRY_RIGHT - PITCH_BOUNDS.TRY_LEFT)) < 1e-6);
  assert.ok(Math.abs(metersToNormY(70) - (PITCH_BOUNDS.TOUCH_BOTTOM - PITCH_BOUNDS.TOUCH_TOP)) < 1e-6);
  assert.ok(Math.abs(distMeters({ x: PITCH_BOUNDS.TRY_LEFT, y: 0.5 }, { x: PITCH_BOUNDS.HALFWAY, y: 0.5 }) - 50) < 0.01);
});

test('rugbyPhysics: positional speed profiles match real rugby GPS bands', () => {
  for (const j of [1, 2, 3, 4, 5]) {
    const p = getPlayerSpeedProfile(j);
    assert.ok(p.maxSpeedMps >= 5.2 && p.maxSpeedMps <= 6.0, `#${j} tight five speed out of band: ${p.maxSpeedMps}`);
  }
  for (const j of [6, 7, 8]) {
    const p = getPlayerSpeedProfile(j);
    assert.ok(p.maxSpeedMps >= 6.8 && p.maxSpeedMps <= 7.6, `#${j} loose trio speed out of band: ${p.maxSpeedMps}`);
  }
  for (const j of [9, 10]) {
    const p = getPlayerSpeedProfile(j);
    assert.ok(p.maxSpeedMps >= 7.4 && p.maxSpeedMps <= 8.0, `#${j} halfback speed out of band: ${p.maxSpeedMps}`);
  }
  for (const j of [12, 13]) {
    const p = getPlayerSpeedProfile(j);
    assert.ok(p.maxSpeedMps >= 7.8 && p.maxSpeedMps <= 8.4, `#${j} centre speed out of band: ${p.maxSpeedMps}`);
  }
  for (const j of [11, 14, 15]) {
    const p = getPlayerSpeedProfile(j);
    assert.ok(p.maxSpeedMps >= 8.4 && p.maxSpeedMps <= 9.2, `#${j} back three speed out of band: ${p.maxSpeedMps}`);
  }
});

test('rugbyPhysics: ball speeds, kick hang times, and ruck tempo match spec', () => {
  assert.ok(PASS_SPEED_MPS.spin_pass >= 15 && PASS_SPEED_MPS.spin_pass <= 18);
  assert.ok(PASS_SPEED_MPS.skip_pass >= 15 && PASS_SPEED_MPS.skip_pass <= 18);
  assert.ok(PASS_SPEED_MPS.pop_pass >= 9 && PASS_SPEED_MPS.pop_pass <= 12);
  assert.ok(PASS_SPEED_MPS.tip_on >= 9 && PASS_SPEED_MPS.tip_on <= 12);
  assert.ok(PASS_SPEED_MPS.dummy_pullback >= 9 && PASS_SPEED_MPS.dummy_pullback <= 12);

  assert.equal(KICK_PROFILES.box_kick.hangTimeSec, 3.2);
  assert.equal(KICK_PROFILES.cross_kick.hangTimeSec, 2.6);
  assert.equal(KICK_PROFILES.chip_kick.hangTimeSec, 1.4);
  assert.equal(KICK_PROFILES.grubber.groundBounce, true);

  assert.equal(RUCK_TEMPO_SECONDS.quick, 2.0);
  assert.equal(RUCK_TEMPO_SECONDS.normal, 3.0);
  assert.equal(RUCK_TEMPO_SECONDS.slow, 4.5);

  const grubMid = evaluateGrubberProgress(0.5);
  assert.ok(grubMid > 0.65, 'grubber should decelerate along turf (more distance early)');
  assert.ok(evaluateBallArcZ(0.5, 'box_kick') > 0.9, 'box kick should reach high airborne peak');
  assert.ok(evaluateBallArcZ(0.5, 'grubber') < 0.15, 'grubber should stay low on turf');

  const shortPop = computePassFlightDuration({ x: 0.4, y: 0.4 }, { x: 0.4, y: 0.4 + metersToNormY(4) }, 'pop_pass');
  assert.ok(shortPop > 0.25 && shortPop < 0.6);
});

test('rugbyPhysics: lead-intercept aims ahead of moving receiver and decoy hesitation lasts 0.25s', () => {
  const passer = { x: 0.4, y: 0.4 };
  const sampleReceiver = (t: number) => ({
    x: 0.39 + metersToNormX(t * 6.5),
    y: 0.4 + metersToNormY(10),
  });
  const res = computeLeadIntercept(passer, sampleReceiver, 0, 'spin_pass', 0.5);
  const posAtLaunch = sampleReceiver(0);
  assert.ok(res.targetPos.x > posAtLaunch.x, 'lead-intercept must target ahead of moving receiver');
  assert.ok(res.flightDurationSec > 0.3 && res.catchTimeSec > 0.3);

  assert.equal(DEFENDER_DECOY_HESITATION_SEC, 0.25);
  assert.equal(computeDecoyHesitationFactor(0.1), 0, 'defender holds bite at 0.10s');
  assert.equal(computeDecoyHesitationFactor(0.24), 0, 'defender still hesitating at 0.24s');
  assert.ok(computeDecoyHesitationFactor(0.4) > 0, 'defender recovers after 0.25s');
});
