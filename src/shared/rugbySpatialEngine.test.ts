import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyUserLoggedEvent,
  createSpatialMatchState,
  normToSpatial,
  spatialToNorm,
  stepSimulationTick,
  updateTacticalAnchors,
} from './rugbySpatialEngine';
import { generateFormationPositions } from './formations';
import {
  buildDronePlayTimeline,
  buildFreeSpatialTimeline,
  evaluateDroneTimelineAtTime,
} from './playEngine';
import { parseRugbyVoicePlay } from './rugbyVoiceParser';
import type { PlayStep } from './types';

function makeScrumStep(): PlayStep {
  const gen = generateFormationPositions({
    twoTeams: false,
    playersPerTeam: 15,
    formation: 'scrum_left',
    zone: 'halfway',
    lineoutSize: 5,
  });
  return {
    id: 'scrum-test',
    label: 'Scrum Left',
    durationSec: 1.0,
    players: gen.players
      .filter((p) => p.team === 'home')
      .map((p) => ({ id: p.id, team: 'home', jersey: p.jersey, x: p.x, y: p.y })),
    ball: { x: gen.ballX, y: gen.ballY, carrierId: gen.ballCarrierId },
    ballTransfer: null,
    drawings: [],
  };
}

test('spatial coordinate bridge round-trips accurately', () => {
  const pts = [
    { x: 0.1, y: 0.05 },
    { x: 0.5, y: 0.5 },
    { x: 0.9, y: 0.95 },
    { x: 0.32, y: 0.71 },
  ];
  for (const p of pts) {
    const rt = spatialToNorm(normToSpatial(p));
    assert.ok(Math.abs(rt.x - p.x) < 1e-6, `x mismatch: ${rt.x} vs ${p.x}`);
    assert.ok(Math.abs(rt.y - p.y) < 1e-6, `y mismatch: ${rt.y} vs ${p.y}`);
  }
});

test('1-3-3-1 and 2-4-2 structures assign distinct pod roles with wingers holding width', () => {
  const step = makeScrumStep();
  const s1331 = createSpatialMatchState({
    homePlayers: step.players,
    ballNorm: { x: step.ball.x, y: step.ball.y },
    attackStructure: '1-3-3-1',
    defenseSystem: 'DRIFT',
  });
  const att1 = s1331.players.filter((p) => p.team === 'A');
  assert.equal(att1.filter((p) => p.dynamicRole === 'POD_LATCH_IN').length, 2);
  assert.equal(att1.filter((p) => p.dynamicRole === 'WINGER_WIDTH').length, 2);
  assert.equal(att1.find((p) => p.jersey === 10)?.dynamicRole, 'FIRST_RECEIVER');
  assert.equal(att1.find((p) => p.jersey === 15)?.dynamicRole, 'SECOND_RECEIVER');

  const s242 = createSpatialMatchState({
    homePlayers: step.players,
    ballNorm: { x: step.ball.x, y: step.ball.y },
    attackStructure: '2-4-2',
    defenseSystem: 'BLITZ',
  });
  const att2 = s242.players.filter((p) => p.team === 'A');
  assert.equal(att2.filter((p) => p.dynamicRole === 'EDGE_FORWARD').length, 4);
  assert.equal(att2.filter((p) => p.dynamicRole === 'POD_TIP').length, 2);
});

test('backfield pendulum shifts cleanly for left, center, and right ball positions', () => {
  const step = makeScrumStep();
  const state = createSpatialMatchState({
    homePlayers: step.players,
    ballNorm: { x: step.ball.x, y: step.ball.y },
    defenseSystem: 'DRIFT',
  });

  // Ball Left (<24m)
  state.ballPos = { x: 14, y: 50 };
  updateTacticalAnchors(state);
  const defLeft = state.players.filter((p) => p.team === 'B');
  assert.equal(defLeft.find((p) => p.jersey === 11)?.dynamicRole, 'DEF_FRONTLINE');
  assert.equal(defLeft.find((p) => p.jersey === 15)?.dynamicRole, 'DEF_PENDULUM_DEEP');
  assert.equal(defLeft.find((p) => p.jersey === 14)?.dynamicRole, 'DEF_PENDULUM_MID');

  // Ball Right (>46m)
  state.ballPos = { x: 56, y: 50 };
  updateTacticalAnchors(state);
  const defRight = state.players.filter((p) => p.team === 'B');
  assert.equal(defRight.find((p) => p.jersey === 14)?.dynamicRole, 'DEF_FRONTLINE');
  assert.equal(defRight.find((p) => p.jersey === 11)?.dynamicRole, 'DEF_PENDULUM_MID');

  // Ball Center (24..46m)
  state.ballPos = { x: 35, y: 50 };
  updateTacticalAnchors(state);
  const defMid = state.players.filter((p) => p.team === 'B');
  assert.equal(defMid.find((p) => p.jersey === 11)?.dynamicRole, 'DEF_PENDULUM_MID');
  assert.equal(defMid.find((p) => p.jersey === 14)?.dynamicRole, 'DEF_PENDULUM_MID');
  assert.equal(defMid.find((p) => p.jersey === 15)?.dynamicRole, 'DEF_PENDULUM_DEEP');
});

test('BLITZ shoots outer edge defenders forward in PHASE_PLAY', () => {
  const step = makeScrumStep();
  const state = createSpatialMatchState({
    homePlayers: step.players,
    ballNorm: { x: step.ball.x, y: step.ball.y },
    defenseSystem: 'BLITZ',
    phase: 'PHASE_PLAY',
  });
  state.ballPos = { x: 20, y: 50 };
  state.gainlineY = 50;
  updateTacticalAnchors(state);
  const blitzers = state.players.filter((p) => p.team === 'B' && p.dynamicRole === 'DEF_BLITZ_EDGE');
  assert.ok(blitzers.length >= 2, 'Expected outer edge blitz defenders');
  // At least one frontline blitz edge must shoot ahead (lower y for team B facing -1)
  assert.ok(
    blitzers.some((b) => b.anchor.y < state.gainlineY),
    'Expected blitz edge anchor ahead of gainline',
  );
});

test('RUCK locks carrier & tackler for 2.0s, LINE_BREAK pursues, TURNOVER flips possession, and userLocked is protected', () => {
  const step = makeScrumStep();
  const state = createSpatialMatchState({
    homePlayers: step.players,
    ballNorm: { x: step.ball.x, y: step.ball.y },
  });

  // Protect a userLocked attacker
  const p12 = state.players.find((p) => p.id === 'home-12')!;
  p12.userLocked = true;
  p12.pos = { x: 33, y: 51 };
  p12.anchor = { x: 60, y: 80 };
  stepSimulationTick(state, 0.2);
  assert.equal(p12.pos.x, 33, 'userLocked player must not be overwritten');
  assert.equal(p12.pos.y, 51, 'userLocked player must not be overwritten');

  // RUCK event
  applyUserLoggedEvent(state, {
    type: 'RUCK',
    pos: { x: 30, y: 52 },
    carrierId: 'home-8',
    tacklerId: 'away-7',
  });
  const carrier = state.players.find((p) => p.id === 'home-8')!;
  const tackler = state.players.find((p) => p.id === 'away-7')!;
  assert.equal(carrier.lockTimer, 2.0);
  assert.equal(tackler.lockTimer, 2.0);
  assert.equal(state.players.filter((p) => p.team === 'A' && p.dynamicRole === 'RUCK_CLEANOUT').length, 2);
  assert.equal(state.players.filter((p) => p.team === 'B' && p.dynamicRole === 'DEF_RUCK_CONTEST').length, 1);

  // TURNOVER event
  applyUserLoggedEvent(state, {
    type: 'TURNOVER',
    newPossession: 'B',
    ballPos: { x: 30, y: 52 },
  });
  assert.equal(state.possession, 'B');
  assert.equal(state.attackDir, -1);

  // LINE_BREAK event
  applyUserLoggedEvent(state, {
    type: 'LINE_BREAK',
    carrierId: 'away-13',
    ballPos: { x: 32, y: 40 },
  });
  assert.equal(state.phase, 'LINE_BREAK');
});

test('playEngine exposes full 15v15 defenders, roles, free spatial sim, and timed events', () => {
  const step = makeScrumStep();
  const parsed = parseRugbyVoicePlay('Scrum on the left. 9 plays 10. 10 hits 12 on an unders line.');
  const tl = buildDronePlayTimeline(parsed, step, {
    attackStructure: '2-4-2',
    defenceMode: 'blitz',
    loggedEvents: [{ id: 'ev-1', timeSec: 1.5, type: 'LINE_BREAK' }],
  });
  const fStart = evaluateDroneTimelineAtTime(tl, 0.2, { defenceMode: 'blitz' });
  assert.equal(fStart.players.length, 15);
  assert.equal(fStart.defenders.length, 15, 'Expected full 15 defenders from spatial engine');
  assert.ok(fStart.players.every((p) => Boolean(p.dynamicRole)));

  const fAfterBreak = evaluateDroneTimelineAtTime(tl, 1.8, { defenceMode: 'blitz' });
  assert.equal(fAfterBreak.gamePhase, 'LINE_BREAK');

  const freeTl = buildFreeSpatialTimeline(step, { attackStructure: '1-3-3-1', defenceMode: 'drift' });
  const freeFrame = evaluateDroneTimelineAtTime(freeTl, 0.8, { defenceMode: 'drift' });
  assert.equal(freeFrame.players.length, 15);
  assert.equal(freeFrame.defenders.length, 15);
});
