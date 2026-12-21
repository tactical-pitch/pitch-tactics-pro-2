import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFormationPositions } from './formations';
import { TEN_METERS_X } from './plays';
import {
  applyOffBallRugbySupport,
  generateLocalRugbyPhase,
  syncSupportForStep,
} from './rugbyEngine';
import { PITCH_BOUNDS, type PlayStep, type PlayStepPlayer } from './types';

function makeLineoutStart(): { players: PlayStepPlayer[]; ball: { x: number; y: number; carrierId: string | null } } {
  const gen = generateFormationPositions({
    twoTeams: false,
    playersPerTeam: 15,
    formation: 'lineout_left',
    zone: 'opp22',
    lineoutSize: 5,
  });
  return {
    players: gen.players.map((p) => ({
      id: p.id,
      team: p.team,
      jersey: p.jersey,
      x: p.x,
      y: p.y,
    })),
    ball: { x: gen.ballX, y: gen.ballY, carrierId: gen.ballCarrierId },
  };
}

test('local rugby engine builds lineout off-the-top with throw, #9 pass, vacuum carry +10m and 15 players', () => {
  const start = makeLineoutStart();
  const res = generateLocalRugbyPhase({
    formation: 'lineout_left',
    zone: 'opp22',
    phaseNumber: 1,
    mode: 'text',
    description: '9 receives off the top, plays 6 in the vacuum, 7 and 12 clean outside the 15.',
    autoFillUnmentioned: true,
    attackShape: '1-3-3-1',
    supportFocus: 'fold_corner',
    previousStep: start,
  });

  assert.equal(res.steps.length, 4);
  assert.equal(res.steps[0].ballTransfer?.kind, 'throw');
  assert.equal(res.steps[1].ballTransfer?.toPlayerId, 'home-9');
  assert.equal(res.steps[2].ballTransfer?.toPlayerId, 'home-6');
  assert.equal(res.steps[3].ballTransfer?.kind, 'carry');
  assert.equal(res.steps[3].ball.carrierId, null);

  // Every beat keeps all 15 attacking players within pitch bounds
  for (const step of res.steps) {
    assert.equal(step.players.length, 15);
    for (const p of step.players) {
      assert.ok(p.x >= PITCH_BOUNDS.MIN_X && p.x <= PITCH_BOUNDS.MAX_X);
      assert.ok(p.y >= PITCH_BOUNDS.MIN_Y && p.y <= PITCH_BOUNDS.MAX_Y);
    }
  }

  // Carrier #6 advances ~+10m across gainline (capped at try line)
  const catch6 = res.steps[2].players.find((p) => p.jersey === 6)!;
  const ruck6 = res.steps[3].players.find((p) => p.jersey === 6)!;
  assert.ok(ruck6.x - catch6.x >= TEN_METERS_X - 0.005);

  // Legal flat/backward pass check (#6 catch X <= #9 release X)
  const nineStep2 = res.steps[1].players.find((p) => p.jersey === 9)!;
  assert.ok(catch6.x <= nineStep2.x + 0.007);
});

test('local rugby engine handles spoken word numbers and corner wrap pathStyle', () => {
  const start = makeLineoutStart();
  const res = generateLocalRugbyPhase({
    formation: 'lineout_left',
    zone: 'halfway',
    phaseNumber: 2,
    mode: 'text',
    description: 'four, five and three come around the corner, five takes it off nine',
    autoFillUnmentioned: true,
    attackShape: '1-3-3-1',
    supportFocus: 'fold_corner',
    previousStep: {
      players: start.players,
      ball: { x: 0.55, y: 0.30, carrierId: null },
    },
  });

  assert.equal(res.steps.length, 3);
  const wrapBeat = res.steps[0];
  assert.equal(wrapBeat.players.find((p) => p.jersey === 5)?.pathStyle, 'corner');
  assert.equal(wrapBeat.players.find((p) => p.jersey === 4)?.pathStyle, 'corner');
  assert.equal(wrapBeat.players.find((p) => p.jersey === 3)?.pathStyle, 'corner');

  // Auto-appended +10m carry beat uses straight pathing
  const carryBeat = res.steps[2];
  assert.equal(carryBeat.players.find((p) => p.jersey === 5)?.pathStyle, undefined);
  assert.equal(res.steps[1].ballTransfer?.toPlayerId, 'home-5');
});

test('local rugby engine respects static lock when autoFillUnmentioned is false in By Player mode', () => {
  const start = makeLineoutStart();
  const orig14 = start.players.find((p) => p.jersey === 14)!;
  const res = generateLocalRugbyPhase({
    formation: 'open_play_center',
    zone: 'halfway',
    phaseNumber: 2,
    mode: 'players',
    description: '',
    playerInstructions: {
      '6': 'carries hard off 9',
    },
    autoFillUnmentioned: false,
    previousStep: {
      players: start.players,
      ball: { x: 0.5, y: 0.5, carrierId: null },
    },
  });

  const after14 = res.steps[res.steps.length - 1].players.find((p) => p.jersey === 14)!;
  assert.equal(after14.x, orig14.x);
  assert.equal(after14.y, orig14.y);
});

test('local rugby engine builds pull-back decoy screen and blindside sweep from Quick Action preset alone', () => {
  const start = makeLineoutStart();
  const pullBack = generateLocalRugbyPhase({
    formation: 'open_play_center',
    zone: 'halfway',
    phaseNumber: 2,
    mode: 'text',
    description: '',
    actionPreset: 'pull_back',
    autoFillUnmentioned: true,
    previousStep: {
      players: start.players,
      ball: { x: 0.5, y: 0.45, carrierId: null },
    },
  });
  assert.ok(pullBack.steps.length >= 1);
  assert.equal(pullBack.steps[pullBack.steps.length - 1].ballTransfer?.kind, 'pass');

  const blind = generateLocalRugbyPhase({
    formation: 'open_play_left',
    zone: 'halfway',
    phaseNumber: 2,
    mode: 'text',
    description: '',
    actionPreset: 'blind_sweep',
    autoFillUnmentioned: true,
    previousStep: {
      players: start.players,
      ball: { x: 0.5, y: 0.30, carrierId: null },
    },
  });
  assert.equal(blind.steps.length, 2);
  assert.equal(blind.steps[1].ballTransfer?.toPlayerId, 'home-11');
});

test('syncSupportForStep keeps carrier fixed and repositions cleaners, #9, and backfield pendulum', () => {
  const start = makeLineoutStart();
  const step: PlayStep = {
    id: 'test-sync',
    label: 'Custom drag',
    durationSec: 1.2,
    players: start.players.map((p) =>
      p.jersey === 8 ? { ...p, x: 0.62, y: 0.28 } : p,
    ),
    ball: { x: 0.635, y: 0.287, carrierId: 'home-8' },
    ballTransfer: null,
    drawings: [],
  };

  const synced = syncSupportForStep({
    step,
    attackShape: '2-4-2',
    supportFocus: 'pendulum_cover',
  });

  const carrier = synced.players.find((p) => p.jersey === 8)!;
  assert.equal(carrier.x, 0.62);
  assert.equal(carrier.y, 0.28);

  const nine = synced.players.find((p) => p.jersey === 9)!;
  assert.ok(nine.x < carrier.x, '#9 should track behind the ball carrier');

  const fb = synced.players.find((p) => p.jersey === 15)!;
  assert.ok(fb.x < carrier.x - 0.12, '#15 should sit deep in pendulum cover');

  // Verify applyOffBallRugbySupport keeps explicit cleaners tightly near ruck
  const customSupport = applyOffBallRugbySupport({
    basePlayers: start.players,
    prevPlayers: start.players,
    anchorX: 0.60,
    anchorY: 0.40,
    carrierJersey: 6,
    ballOnGround: true,
    lockedJerseys: new Set([6]),
    explicitCleaners: [7, 12],
  });
  const c7 = customSupport.find((p) => p.jersey === 7)!;
  const c12 = customSupport.find((p) => p.jersey === 12)!;
  assert.ok(Math.hypot(c7.x - 0.60, c7.y - 0.40) < 0.05);
  assert.ok(Math.hypot(c12.x - 0.60, c12.y - 0.40) < 0.05);
});
