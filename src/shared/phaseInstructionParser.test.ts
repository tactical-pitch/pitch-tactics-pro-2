import assert from 'node:assert/strict';
import test from 'node:test';
import { applyManualPhaseInstructions } from './phaseInstructionParser.ts';
import type { PlayStep } from './types.ts';

function makeBaseStep(): PlayStep {
  return {
    id: 'start',
    label: 'Start',
    durationSec: 1,
    players: Array.from({ length: 15 }, (_, i) => {
      const j = i + 1;
      return {
        id: `home-${j}`,
        team: 'home' as const,
        jersey: j,
        x: 0.45 - (j >= 10 ? 0.04 : 0),
        y: 0.1 + i * 0.055,
      };
    }),
    ball: {
      x: 0.465,
      y: 0.1 + 8 * 0.055 + 0.007,
      carrierId: 'home-9',
    },
    ballTransfer: null,
    drawings: [],
  };
}

test('pass chain moves ball flat/backward across beats and leaves unmentioned players untouched', () => {
  const prev = makeBaseStep();
  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '9 passes to 10, 10 plays 12, 12 runs 10m forward',
    prevStep: prev,
  });

  assert.equal(res.steps.length, 3);
  assert.equal(res.steps[0].ballTransfer?.kind, 'pass');
  assert.equal(res.steps[0].ballTransfer?.fromPlayerId, 'home-9');
  assert.equal(res.steps[0].ballTransfer?.toPlayerId, 'home-10');
  assert.equal(res.steps[1].ballTransfer?.fromPlayerId, 'home-10');
  assert.equal(res.steps[1].ballTransfer?.toPlayerId, 'home-12');

  // Strict zero-forward-pass verification
  const s0 = res.steps[0];
  assert.ok(
    s0.players.find((p) => p.jersey === 10)!.x <= s0.players.find((p) => p.jersey === 9)!.x,
    'Pass #9->#10 must be flat or backward',
  );
  const s1 = res.steps[1];
  assert.ok(
    s1.players.find((p) => p.jersey === 12)!.x <= s1.players.find((p) => p.jersey === 10)!.x,
    'Pass #10->#12 must be flat or backward',
  );

  const final = res.steps[res.steps.length - 1];
  const p12Start = prev.players.find((p) => p.jersey === 12)!;
  const p12End = final.players.find((p) => p.jersey === 12)!;
  assert.ok(p12End.x > p12Start.x + 0.05, '#12 should advance forward');
  assert.equal(final.ball.carrierId, 'home-12');

  // Unmentioned players (#1..#8, #11, #13, #14, #15) MUST stay exactly where they started
  for (const j of [1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 14, 15]) {
    const before = prev.players.find((p) => p.jersey === j)!;
    const after = final.players.find((p) => p.jersey === j)!;
    assert.equal(after.x, before.x, `#${j} x must not move`);
    assert.equal(after.y, before.y, `#${j} y must not move`);
  }
});

test('prevents illegal forward passes when receiver started ahead of passer', () => {
  const prev = makeBaseStep();
  // Force #6 ahead of #9
  prev.players.find((p) => p.jersey === 6)!.x = 0.55;
  prev.players.find((p) => p.jersey === 9)!.x = 0.45;

  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '9 passes to 6',
    prevStep: prev,
  });

  const s = res.steps[0];
  const p9 = s.players.find((p) => p.jersey === 9)!;
  const p6 = s.players.find((p) => p.jersey === 6)!;
  assert.ok(p6.x <= p9.x - 0.008, 'Receiver must catch flat/behind passer');
  assert.ok(res.summary.includes('flat'), 'Summary should explain forward-pass correction');
});

test('ruck cleanout creates carry, sets ball on ground, enters cleaners through gate, and reloads #9', () => {
  const prev = makeBaseStep();
  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: 'scrum-half passes to six, seven and twelve clean, four and five come around the corner',
    prevStep: prev,
  });

  assert.ok(res.steps.length >= 2);
  const passBeat = res.steps[0];
  const ruckBeat = res.steps[res.steps.length - 1];

  // Early ball-in-the-air flow: #7 & #12 already start closing toward #6 during pass beat
  const p7Start = prev.players.find((p) => p.jersey === 7)!;
  const p7DuringPass = passBeat.players.find((p) => p.jersey === 7)!;
  assert.notEqual(
    Math.hypot(p7DuringPass.x - p7Start.x, p7DuringPass.y - p7Start.y),
    0,
    'Cleaners should start moving early during the pass beat',
  );

  // Ruck beat: ball is placed on the ground (ruck), cleaners are BEHIND the ball (through the gate), #9 reloads behind ruck
  assert.equal(ruckBeat.ball.carrierId, null, 'Ruck must place ball on the ground');
  const p6Ruck = ruckBeat.players.find((p) => p.jersey === 6)!;
  assert.ok(p6Ruck.x > passBeat.players.find((p) => p.jersey === 6)!.x, '#6 carried past gainline');

  const p7Ruck = ruckBeat.players.find((p) => p.jersey === 7)!;
  const p12Ruck = ruckBeat.players.find((p) => p.jersey === 12)!;
  assert.ok(p7Ruck.x < ruckBeat.ball.x, '#7 must enter through the gate behind the ball');
  assert.ok(p12Ruck.x < ruckBeat.ball.x, '#12 must enter through the gate behind the ball');

  const p9Ruck = ruckBeat.players.find((p) => p.jersey === 9)!;
  assert.ok(p9Ruck.x < ruckBeat.ball.x, '#9 must reload behind the new ruck');

  // Unmentioned backs stay put
  const p15Before = prev.players.find((p) => p.jersey === 15)!;
  const p15After = ruckBeat.players.find((p) => p.jersey === 15)!;
  assert.equal(p15After.x, p15Before.x);
  assert.equal(p15After.y, p15Before.y);
});

test('straight lineout throw keeps receiver inline with hooker', () => {
  const prev = makeBaseStep();
  prev.players.find((p) => p.jersey === 2)!.x = 0.72;
  prev.players.find((p) => p.jersey === 2)!.y = 0.05;
  prev.players.find((p) => p.jersey === 5)!.x = 0.75; // slightly crooked
  prev.players.find((p) => p.jersey === 5)!.y = 0.20;
  prev.ball = { x: 0.72, y: 0.05, carrierId: 'home-2' };

  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '2 throws to 5',
    prevStep: prev,
    lineoutOrder: [1, 3, 4, 5, 7],
  });

  const s = res.steps[0];
  assert.equal(s.ballTransfer?.kind, 'throw');
  assert.equal(
    s.players.find((p) => p.jersey === 5)!.x,
    s.players.find((p) => p.jersey === 2)!.x,
    'Lineout throw must stay straight down the channel',
  );
});

test('switch and loop create legal passes and curved lines', () => {
  const prev = makeBaseStep();
  prev.ball = { x: 0.425, y: prev.players.find((p) => p.jersey === 10)!.y, carrierId: 'home-10' };

  const sw = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '10 switches with 12',
    prevStep: prev,
  });
  assert.equal(sw.steps.length, 1);
  const swS = sw.steps[0];
  assert.ok(
    swS.players.find((p) => p.jersey === 12)!.x < swS.players.find((p) => p.jersey === 10)!.x,
    'Switch receiver must cut back behind passer',
  );

  const lp = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '10 loops around 12',
    prevStep: prev,
  });
  assert.equal(lp.steps.length, 2);
  assert.equal(lp.steps[1].players.find((p) => p.jersey === 10)?.pathStyle, 'corner');
  assert.equal(lp.steps[1].ball.carrierId, 'home-10');
});

test('comma-separated player list shares action verb cleanly', () => {
  const prev = makeBaseStep();
  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '4, 5 and 3 come around the corner',
    prevStep: prev,
  });

  assert.equal(res.steps.length, 1);
  assert.deepEqual(res.movedJerseys, [3, 4, 5]);
  assert.equal(res.steps[0].players.find((p) => p.jersey === 3)?.pathStyle, 'corner');
  assert.equal(res.steps[0].players.find((p) => p.jersey === 4)?.pathStyle, 'corner');
  assert.equal(res.steps[0].players.find((p) => p.jersey === 5)?.pathStyle, 'corner');
});

test('By Player instructions move only players with notes and support relative positioning', () => {
  const prev = makeBaseStep();
  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '',
    playerInstructions: {
      10: 'runs 5m forward',
      14: 'shifts wide right',
      15: 'behind 10',
    },
    prevStep: prev,
  });

  assert.equal(res.steps.length, 1);
  assert.deepEqual(res.movedJerseys, [10, 14, 15]);
  const s = res.steps[0];
  const p10 = s.players.find((p) => p.jersey === 10)!;
  const p14 = s.players.find((p) => p.jersey === 14)!;
  const p15 = s.players.find((p) => p.jersey === 15)!;
  const p14Prev = prev.players.find((p) => p.jersey === 14)!;

  assert.ok(p10.x > prev.players.find((p) => p.jersey === 10)!.x);
  assert.ok(p14.y > p14Prev.y);
  assert.ok(p15.x < p10.x);

  for (const j of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13]) {
    assert.equal(s.players.find((p) => p.jersey === j)!.x, prev.players.find((p) => p.jersey === j)!.x);
    assert.equal(s.players.find((p) => p.jersey === j)!.y, prev.players.find((p) => p.jersey === j)!.y);
  }
});

test('kick instruction sends ball forward with kick transfer', () => {
  const prev = makeBaseStep();
  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: '9 box kicks 20m forward',
    prevStep: prev,
  });

  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].ballTransfer?.kind, 'kick');
  assert.equal(res.steps[0].ballTransfer?.fromPlayerId, 'home-9');
  assert.ok(res.steps[0].ball.x > prev.ball.x + 0.1);
});

test('unmatched text leaves every player untouched and gives helpful warning', () => {
  const prev = makeBaseStep();
  const res = applyManualPhaseInstructions({
    phaseNumber: 1,
    description: 'try something clever',
    prevStep: prev,
  });

  assert.equal(res.steps.length, 1);
  assert.equal(res.movedJerseys.length, 0);
  assert.ok(res.warning);
  for (const p of res.steps[0].players) {
    const before = prev.players.find((bp) => bp.jersey === p.jersey)!;
    assert.equal(p.x, before.x);
    assert.equal(p.y, before.y);
  }
});
