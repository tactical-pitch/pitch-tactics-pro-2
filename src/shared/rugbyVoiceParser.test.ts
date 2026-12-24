import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyVoiceEditCommand,
  compileVoicePlayToSteps,
  normalizeRugbyTranscript,
  parseRugbyVoicePlay,
} from './rugbyVoiceParser.ts';
import type { PlayStep } from './types.ts';

function makeScrumLeftStart(): PlayStep {
  return {
    id: 'start',
    label: 'Scrum Left',
    durationSec: 1,
    players: Array.from({ length: 15 }, (_, i) => {
      const j = i + 1;
      return {
        id: `home-${j}`,
        team: 'home' as const,
        jersey: j,
        x: j <= 8 ? 0.45 : j === 9 ? 0.43 : 0.39 - (j - 10) * 0.012,
        y: j <= 8 ? 0.22 + (j - 4) * 0.02 : j === 9 ? 0.24 : 0.2 + (j - 10) * 0.12,
      };
    }),
    ball: { x: 0.445, y: 0.247, carrierId: 'home-9' },
    ballTransfer: null,
    drawings: [],
  };
}

const SCRIPT_1 =
  "Scrum on the left, backline set flat, defenders drifting. 9 plays 10. 10 plays 12 who runs a short line off 10 and sets up a ruck in midfield with 6 and 8 cleaning on that ruck. Then 4, 5 and 7 come around the corner to the open side, receive the ball off 9 to set up the second ruck. Then 9 plays 10 sweeping back to the blind side, 10 plays behind the wing's back on a dummy line to 15, who hits the ball flat and wide on the blind side touchline.";

const SCRIPT_2 =
  'Scrum on the left, set deep, defenders rushing. 9 hits 4, 5 and 7 around the corner with a tip-on to 5 who crashes up for a ruck. Phase 2, 9 plays 10, 10 loops with 12, then throws a screen pass past 13 to 14, or cross-kicks to 11 on the blind side.';

test('Verification Script #1 parses cleanly into 3 chained phases with dynamic blindside resolution', () => {
  const parsed = parseRugbyVoicePlay(SCRIPT_1);

  assert.equal(parsed.setup.setPiece, 'scrum');
  assert.equal(parsed.setup.side, 'left');
  assert.equal(parsed.setup.backlineDepth, 'set_flat');
  assert.equal(parsed.setup.defence, 'def_drift');
  assert.equal(parsed.phases.length, 3, `Expected 3 phases, got ${parsed.phases.length}`);

  // Phase 1
  const p1 = parsed.phases[0];
  assert.equal(p1.inheritsFromPhase, null);
  assert.ok(p1.actions.some((a) => a.type === 'set_piece' && a.fieldSide === 'left'));
  assert.ok(p1.actions.some((a) => a.type === 'pass' && a.from === 9 && a.to === 10));
  assert.ok(p1.actions.some((a) => a.type === 'pass' && a.from === 10 && a.to === 12));
  assert.ok(p1.actions.some((a) => a.type === 'unders_line' && a.to === 12 && a.refPlayer === 10));
  assert.ok(p1.actions.some((a) => a.type === 'ruck' && a.ruckZone === 'midfield'));
  assert.ok(
    p1.actions.some(
      (a) =>
        a.type === 'clean_ruck' &&
        a.autoAssignCleaners === false &&
        a.players?.includes(6) &&
        a.players?.includes(8),
    ),
  );

  // Phase 2 inherits Phase 1 end ruck
  const p2 = parsed.phases[1];
  assert.equal(p2.inheritsFromPhase, 1);
  assert.equal(p2.startRuck.zone, p1.endRuck.zone);
  assert.ok(
    p2.actions.some(
      (a) =>
        a.type === 'around_the_corner' &&
        a.relativeSide === 'openside' &&
        a.players?.includes(4) &&
        a.players?.includes(5) &&
        a.players?.includes(7),
    ),
  );
  assert.ok(p2.actions.some((a) => a.type === 'pass' && a.from === 9));
  assert.ok(p2.actions.some((a) => a.type === 'ruck' && a.ruckIndex === 2));

  // Phase 3 dynamically resolves blindside from Phase 2 end ruck (moved right -> blindside is right!)
  const p3 = parsed.phases[2];
  assert.equal(p3.inheritsFromPhase, 2);
  assert.ok(p3.actions.some((a) => a.type === 'pass' && a.from === 9 && a.to === 10));
  const sweep = p3.actions.find((a) => a.type === 'sweep_back');
  assert.ok(sweep, 'Expected sweep_back action');
  assert.equal(sweep.relativeSide, 'blindside');
  assert.equal(sweep.fieldSide, p2.endRuck.blindsideResolved);
  const dummy = p3.actions.find((a) => a.type === 'dummy_behind_back');
  assert.ok(dummy, 'Expected dummy_behind_back action');
  assert.equal(dummy.from, 10);
  assert.equal(dummy.to, 15);
  const wide = p3.actions.find((a) => a.type === 'flat_and_wide');
  assert.ok(wide, 'Expected flat_and_wide action');
  assert.equal(wide.to, 15);
  assert.equal(wide.relativeSide, 'blindside');
  assert.equal(wide.fieldSide, p2.endRuck.blindsideResolved);

  // Compiles cleanly to animation steps with no static receiving backs
  const steps = compileVoicePlayToSteps(parsed, makeScrumLeftStart());
  assert.ok(steps.length >= 8);
});

test('Verification Script #2 parses cleanly into 2 phases with tip-on, loop, screen pass, and cross-kick', () => {
  const parsed = parseRugbyVoicePlay(SCRIPT_2);

  assert.equal(parsed.setup.setPiece, 'scrum');
  assert.equal(parsed.setup.side, 'left');
  assert.equal(parsed.setup.backlineDepth, 'set_deep');
  assert.equal(parsed.setup.defence, 'def_rush');
  assert.ok(parsed.phases.length >= 2, `Expected >=2 phases, got ${parsed.phases.length}`);

  const p1 = parsed.phases[0];
  assert.ok(p1.actions.some((a) => a.type === 'around_the_corner' && a.players?.includes(4)));
  assert.ok(p1.actions.some((a) => a.type === 'tip_on' && a.to === 5));
  assert.ok(p1.actions.some((a) => a.type === 'crash_carry' && a.from === 5));
  assert.ok(p1.actions.some((a) => a.type === 'ruck'));
  assert.ok(p1.actions.some((a) => a.type === 'clean_ruck' && a.autoAssignCleaners === true));

  const p2AllActions = parsed.phases.slice(1).flatMap((ph) => ph.actions);
  assert.ok(p2AllActions.some((a) => a.type === 'pass' && a.from === 9 && a.to === 10));
  assert.ok(p2AllActions.some((a) => a.type === 'loop_wrap' && a.from === 10 && a.to === 12));
  assert.ok(
    p2AllActions.some((a) => a.type === 'screen_skip_pass' && a.refPlayer === 13 && a.to === 14),
  );
  const kick = p2AllActions.find((a) => a.type === 'cross_kick');
  assert.ok(kick, 'Expected cross_kick action');
  assert.equal(kick.to, 11);
  assert.equal(kick.relativeSide, 'blindside');
  assert.ok(kick.chaserIds && kick.chaserIds.includes(11) && kick.chaserIds.includes(15));
});

test('Normalization handles phone STT typos, fillers, and duplicate connectors', () => {
  const { text } = normalizeRugbyTranscript(
    'um scrum off plays with the 9 and with the 10 sweeping back, boxcake and grabber into the rock, rap around',
  );
  assert.ok(!/\bum\b/i.test(text));
  assert.ok(text.includes('box_kick'));
  assert.ok(text.includes('grubber'));
  assert.ok(text.includes('ruck'));
  assert.ok(text.includes('loop_wrap'));
});

test('Live voice edit commands modify parsed play and support undo', () => {
  const base = parseRugbyVoicePlay(SCRIPT_1);
  const history = [base];

  const swapRes = applyVoiceEditCommand(base, 'change 12 to 13', history);
  assert.ok(swapRes?.applied);
  assert.ok(swapRes.play.phases[0].actions.some((a) => a.type === 'pass' && a.to === 13));

  const dummyRes = applyVoiceEditCommand(swapRes.play, 'change the dummy to a screen pass', [
    ...history,
    swapRes.play,
  ]);
  assert.ok(dummyRes?.applied);
  assert.ok(dummyRes.play.phases[2].actions.some((a) => a.type === 'screen_skip_pass'));

  const deepRes = applyVoiceEditCommand(dummyRes.play, 'set backline deeper', history);
  assert.ok(deepRes?.applied);
  assert.equal(deepRes.play.setup.backlineDepth, 'set_deep');

  const wideRes = applyVoiceEditCommand(deepRes.play, 'move the ruck wider', history);
  assert.ok(wideRes?.applied);

  const rushRes = applyVoiceEditCommand(wideRes.play, 'make defenders rush', history);
  assert.ok(rushRes?.applied);
  assert.equal(rushRes.play.setup.defence, 'def_rush');

  const tipRes = applyVoiceEditCommand(rushRes.play, 'add a tip-on to 5', history);
  assert.ok(tipRes?.applied);
  assert.ok(tipRes.play.phases[2].actions.some((a) => a.type === 'tip_on' && a.to === 5));

  const undoRes = applyVoiceEditCommand(tipRes.play, 'undo last step', [base]);
  assert.ok(undoRes?.applied && undoRes.isUndo);
  assert.equal(undoRes.play.setup.defence, 'def_drift');
});
