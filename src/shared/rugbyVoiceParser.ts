import {
  findPitchLineByText,
  getPitchLocationContext,
  type PitchLineId,
} from './pitchMemoryBank';
import { clampPitchX, clampPitchY, DEFAULT_TRANSFER_PEAK_Z } from './plays';
import {
  PITCH_BOUNDS,
  type BallTransfer,
  type PlayStep,
  type PlayStepBall,
  type PlayStepPlayer,
} from './types';

export type RugbyActionType =
  | 'set_piece'
  | 'set_deep'
  | 'set_flat'
  | 'def_hold'
  | 'def_drift'
  | 'def_rush'
  | 'pass'
  | 'unders_line'
  | 'overs_line'
  | 'play_wide'
  | 'drift'
  | 'switch'
  | 'pop_pass'
  | 'dummy_behind_back'
  | 'screen_skip_pass'
  | 'loop_wrap'
  | 'tip_on'
  | 'crash_carry'
  | 'flat_and_wide'
  | 'around_the_corner'
  | 'ruck'
  | 'clean_ruck'
  | 'sweep_back'
  | 'box_kick'
  | 'grubber'
  | 'cross_kick'
  | 'chip_kick';

export type SideLabel = 'left' | 'middle' | 'right';
export type RelativeSide = 'blindside' | 'openside';
export type RuckZone = 'midfield' | 'blindside' | 'openside' | '22m' | 'channel';
export type DefenceBehavior = 'def_hold' | 'def_drift' | 'def_rush';
export type BacklineDepth = 'set_flat' | 'set_deep';

export interface RugbyAction {
  id: string;
  type: RugbyActionType;
  label: string;
  /** Short 1-line summary of the move's tactical meaning */
  detail: string;
  from?: number;
  to?: number;
  players?: number[];
  /** Reference player (e.g. off 10, behind wing, past 13) */
  refPlayer?: number;
  /** Optional named wing descriptor when no jersey number was spoken */
  refRole?: string;
  /** Resolved field side ('left' | 'middle' | 'right') */
  fieldSide?: SideLabel;
  /** Relative rugby side ('blindside' | 'openside') */
  relativeSide?: RelativeSide;
  /** Set piece type when type === 'set_piece' */
  setPiece?: 'scrum' | 'lineout' | 'restart' | 'open_play';
  /** Target ruck zone when type === 'ruck' */
  ruckZone?: RuckZone;
  /** Explicit ruck sequence number (1, 2, 3...) */
  ruckIndex?: number;
  /** True when clean_ruck had no explicit cleaner jerseys spoken */
  autoAssignCleaners?: boolean;
  /** Kicker jersey for kick actions */
  kicker?: number;
  /** Target landing zone for kicks */
  targetZone?: string;
  /** Automatic chaser jersey IDs for kicks */
  chaserIds?: number[];
  /** Optional alternative branch flag ("or cross-kicks to 11") */
  optional?: boolean;
}

export interface RuckAnchor {
  /** Normalized field length coordinate (0 own goal -> 1 opp try line) */
  pitchX: number;
  /** Normalized field width coordinate (0 left/top touchline -> 1 right/bottom touchline) */
  lateralX: number;
  zone: RuckZone | SideLabel;
  /** Exact nearest pitch line ID from the Play Designer memory bank */
  lineId?: PitchLineId;
  blindsideResolved: 'left' | 'right';
  opensideResolved: 'left' | 'right';
}

export interface ParsedVoicePhase {
  phaseNumber: number;
  inheritsFromPhase: number | null;
  startRuck: RuckAnchor;
  endRuck: RuckAnchor;
  backlineDepth: BacklineDepth;
  defence: DefenceBehavior;
  actions: RugbyAction[];
}

export interface VoiceParsedPlay {
  rawTranscript: string;
  normalizedTranscript: string;
  corrections: string[];
  setup: {
    setPiece: 'scrum' | 'lineout' | 'restart' | 'open_play';
    side: SideLabel;
    backlineDepth: BacklineDepth;
    defence: DefenceBehavior;
  };
  phases: ParsedVoicePhase[];
  activeBallCarrier: number | null;
  warnings: string[];
}

export interface VoiceEditResult {
  applied: boolean;
  command: string;
  summary: string;
  play: VoiceParsedPlay;
  isUndo?: boolean;
}

export const RUGBY_ACTION_DEFINITIONS: Record<RugbyActionType, string> = {
  set_piece: 'Starting set-piece setup on chosen side of pitch.',
  set_deep: 'Backline aligns deeper behind the ball before release.',
  set_flat: 'Backline aligns flat near the gainline before release.',
  def_hold: 'Defenders hold spacing and stay square.',
  def_drift: 'Defenders slide laterally to cover outside channels.',
  def_rush: 'Defenders blitz up hard to shut down time and space.',
  pass: 'Ball moves laterally flat or backward to the receiver.',
  unders_line: 'Receiver cuts sharply back inside off the passer’s near shoulder onto a short hard line.',
  overs_line: 'Receiver arcs outward off the passer’s outside shoulder into wider space.',
  play_wide: 'Rapid ball movement toward the openside touchline into the 5m/15m channel.',
  drift: 'Carrier and support drift laterally at an angle to stretch defenders before releasing.',
  switch: 'Carrier angles slightly outward, then pops inside to the runner cutting across behind them.',
  pop_pass: 'Short, soft close-range pass just before contact to a teammate tight on the carrier’s hip.',
  dummy_behind_back: 'Support runs a hard flat decoy line; carrier passes BEHIND the decoy to the deeper/wider receiver.',
  screen_skip_pass: 'Support runs a hard line in front; carrier passes IN FRONT OF the runner past him to the wider receiver.',
  loop_wrap: 'Passer releases, then immediately curves behind the receiver to take a return pass outside.',
  tip_on: 'Forward in a pod receives and immediately pops a short pass before contact to the teammate on his outside shoulder.',
  crash_carry: 'Direct straight carry hard over the gainline to set up a quick ruck.',
  flat_and_wide: 'Receiver accelerates flat at high speed near the target touchline (blindside or openside).',
  around_the_corner: 'Named forwards fold tightly around the ruck toward the openside as a connected pod onto a pass from #9.',
  ruck: 'Target breakdown zone where the ball is presented on the ground.',
  clean_ruck: 'Cleaners enter through the gate behind the ball to secure the ruck.',
  sweep_back: 'Sweeps back toward the dynamically resolved blindside or openside from the prior ruck.',
  box_kick: 'High contestable kick from #9 along the touchline channel with wing/15 chasing.',
  grubber: 'Low bouncing kick behind the defensive line for outside backs to chase.',
  cross_kick: 'Long attacking cross-field kick toward the opposite wing with chasers.',
  chip_kick: 'Short tactical chip over rushing defenders for carrier/support to regather.',
};

function makeId(prefix: string, idx: number): string {
  return `${prefix}-${idx}`;
}

function resolveSidesFromLateral(lateralX: number): {
  blindsideResolved: 'left' | 'right';
  opensideResolved: 'left' | 'right';
} {
  // Shorter distance to touchline (0.0 left vs 1.0 right) is ALWAYS the blindside
  if (lateralX <= 0.5) {
    return { blindsideResolved: 'left', opensideResolved: 'right' };
  }
  return { blindsideResolved: 'right', opensideResolved: 'left' };
}

function makeRuckAnchor(
  pitchX: number,
  lateralX: number,
  zone: RuckZone | SideLabel,
): RuckAnchor {
  const clampedLat = Math.round(Math.max(0.06, Math.min(0.94, lateralX)) * 1000) / 1000;
  const clampedX = Math.round(clampPitchX(pitchX) * 1000) / 1000;
  const loc = getPitchLocationContext(clampedX, clampedLat);
  return {
    pitchX: clampedX,
    lateralX: clampedLat,
    zone,
    lineId: loc.nearestLine.id,
    ...resolveSidesFromLateral(clampedLat),
  };
}

function getWingForSide(side: 'left' | 'right'): number {
  return side === 'left' ? 11 : 14;
}

function dedupeNumbers(nums: number[]): number[] {
  const out: number[] = [];
  for (const n of nums) {
    if (n >= 1 && n <= 15 && !out.includes(n)) out.push(n);
  }
  return out;
}

function formatJerseyList(nums: number[] | undefined): string {
  if (!nums || nums.length === 0) return '';
  return nums.join(', ');
}

/**
 * 100% local speech-to-text cleanup and rugby dictionary normalization.
 * Runs entirely in the browser with zero paid AI calls.
 */
export function normalizeRugbyTranscript(raw: string): {
  text: string;
  corrections: string[];
} {
  const corrections: string[] = [];
  let text = raw.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return { text, corrections };

  const apply = (pattern: RegExp, replacement: string, note?: string) => {
    const before = text;
    text = text.replace(pattern, replacement);
    if (text !== before && note && !corrections.includes(note)) {
      corrections.push(note);
    }
  };

  // Strip speech fillers and duplicate connectors
  apply(/\b(?:uh+|um+|er+|ah+|you\s+know|basically|sort\s+of|okay\s+so|alright\s+so)\b/gi, ' ');
  apply(/\bwith\s+the\s+(\d{1,2})\s+and\s+with\s+the\s+(\d{1,2})\b/gi, '$1 and $2', 'Cleaned duplicate connector');
  apply(/\bthe\s+(?=\d{1,2}\b)/gi, '');

  // Typos & phone speech-to-text mishearings (rugby dictionary)
  apply(/\bscrum[\s-]?off\b/gi, '9', '"scrum off" → "9"');
  apply(/\bscrum[\s-]?half\b/gi, '9', '"scrumhalf" → "9"');
  apply(/\bfly[\s-]?half\b|\bfirst[\s-]?five\b|\bstand[\s-]?off\b/gi, '10', '"flyhalf" → "10"');
  apply(/\bleft\s+wing(?:er)?\b/gi, '11');
  apply(/\binside\s+cent(?:er|re)\b/gi, '12');
  apply(/\boutside\s+cent(?:er|re)\b/gi, '13');
  apply(/\bright\s+wing(?:er)?\b/gi, '14');
  apply(/\bfull[\s-]?back\b/gi, '15');
  apply(/\bloose[\s-]?head(?:\s+prop)?\b/gi, '1');
  apply(/\bhooker\b/gi, '2');
  apply(/\btight[\s-]?head(?:\s+prop)?\b/gi, '3');
  apply(/\bnumber\s*(?:8|eight|ate)\b|\bno\.?\s*(?:8|ate)\b/gi, '8');

  // Word numbers -> jersey digits
  const wordNums: Array<[RegExp, string]> = [
    [/\bfifteen\b/gi, '15'],
    [/\bfourteen\b/gi, '14'],
    [/\bthirteen\b/gi, '13'],
    [/\btwelve\b/gi, '12'],
    [/\beleven\b/gi, '11'],
    [/\bten\b/gi, '10'],
    [/\bnine\b/gi, '9'],
    [/\beight\b|\bate\b/gi, '8'],
    [/\bseven\b/gi, '7'],
    [/\bsix\b/gi, '6'],
    [/\bfive\b/gi, '5'],
    [/\bfour\b/gi, '4'],
    [/\bthree\b/gi, '3'],
    [/\btwo\b/gi, '2'],
    [/\bone\b/gi, '1'],
  ];
  // Protect "one" in "one more" / "first" / "second" phrases
  text = text.replace(/\bsecond\s+(?:ruck|rock|wreck|rug)\b/gi, '2nd ruck');
  text = text.replace(/\bfirst\s+(?:ruck|rock|wreck|rug)\b/gi, '1st ruck');
  text = text.replace(/\bthird\s+(?:ruck|rock|wreck|rug)\b/gi, '3rd ruck');
  for (const [re, digit] of wordNums) {
    text = text.replace(re, digit);
  }
  // Protect "for 5" or "for a ruck" while allowing "4, 5 and 7"
  apply(/\bfor(?=\s*,\s*\d{1,2}\b|\s+and\s+\d{1,2}\b)/gi, '4', '"for" → "4"');
  apply(/\b(\d{1,2})\s+too\s+(\d{1,2})\b/gi, '$1 to $2', '"too" → "to"');
  apply(
    /(?<!,\s*)\bthen(?=\s+(?:plays?|passes?|gives?|feeds?|hits?|kicks?|loops?|switches?|pops?|tips?|runs?|carries?)\b)/gi,
    '10',
    '"then" → "10"',
  );

  // Ruck / clean / kick / move typos
  apply(/\b(?:rock|wreck|rug)\b/gi, 'ruck', 'rock/wreck/rug → "ruck"');
  apply(/\bbox[\s-]?cake\b|\bbox[\s-]?kicks?\b/gi, 'box_kick', '"box kick" → box_kick');
  apply(/\b(?:grabber|gruber|grub\s+her|grubbers?)\b/gi, 'grubber', '→ grubber');
  apply(/\bcross[\s-]?(?:field\s+)?kicks?\b/gi, 'cross_kick', '→ cross_kick');
  apply(/\bchip(?:\s+kick)?s?\b/gi, 'chip_kick', '→ chip_kick');

  // Tactical side terms
  apply(/\b(?:opposite\s+side|blind[\s-]+side|short[\s-]+side)\b/gi, 'blindside');
  apply(/\bopen[\s-]+side\b/gi, 'openside');

  // Line & move canonicalization
  apply(/\bunder\s+this\s+line\b|\bunder\s+line\b|\bunders\b|\bshort\s+play\b|\bplaying\s+short\b/gi, 'unders_line');
  apply(/\bshort\s+line\s+(?:of|off\s+of|off)\s+(\d{1,2})\b/gi, 'short line off $1');
  apply(/\bshort\s+line\b/gi, 'unders_line');
  apply(/\bover\s+line\b|\bovers\b/gi, 'overs_line');
  apply(/\b(?:around|round)\s+the\s+corner\b|\bfolding\b/gi, 'around_the_corner');
  apply(/\bsweeping\s+back\b|\bsweeps\s+back\b|\bloops\s+back\b/gi, 'sweep_back');
  apply(/\bflat\s+and\s+wide\b/gi, 'flat_and_wide');
  apply(/\bdrift\s+defence\b|\bdefenders\s+drifting?\b/gi, 'def_drift');
  apply(/\bplaying\s+on\s+a\s+drift\b/gi, 'drift');
  apply(/\bdefenders\s+hold(?:ing)?\b|\bhold\s+defence\b|\bdefence\s+holds?\b/gi, 'def_hold');
  apply(/\bdefenders\s+rush(?:ing)?\b|\brush\s+defence\b|\bblitz(?:ing)?\b/gi, 'def_rush');
  apply(/\bset(?:s|ting)?\s+(?:the\s+)?(?:backline\s+)?deep(?:er)?\b|\bbackline\s+(?:set\s+)?deep(?:er)?\b/gi, 'set_deep');
  apply(/\bset(?:s|ting)?\s+(?:the\s+)?(?:backline\s+)?flat(?:ter)?\b|\bbackline\s+(?:set\s+)?flat(?:ter)?\b/gi, 'set_flat');
  apply(/\bscissors?\b|\bswitches?\b/gi, 'switch');
  apply(/\bbehind\s+(?:the\s+)?wing'?s?\s+back\b/gi, 'behind_wing_back');
  apply(/\bbehind\s+(?:his|a\s+player'?s?|the\s+player'?s?|their)\s+back\b/gi, 'behind_back');
  apply(/\bdummy\s+line\b|\bdummy\b/gi, 'dummy_behind_back');
  apply(/\bscreen\s+pass\b|\bskip\s+pass\b/gi, 'screen_skip_pass');
  apply(/\btip[\s-]+on\b|\btap[\s-]+on\b/gi, 'tip_on');
  apply(/\bcrash\s+ball\b|\bcarry\s+hard\b|\bcrashes?\s+up\b|\bhit\s+it\s+up\b|\bcrash(?:es|ing)?\b/gi, 'crash_carry');
  apply(/\brap\b/gi, 'loop_wrap', '"rap" → "loop_wrap"');
  apply(/\bwrap\s+around\b|\bloops?\b|\bwraps?\b/gi, 'loop_wrap');
  apply(/\bpopping\s+the\s+ball\b|\bpop\s+pass\b|\bpops?\b/gi, 'pop_pass');
  apply(/\bclean(?:ing)?\s+out\b|\bclear(?:ing)?\s+out\b|\bsecuring\b|\bcleaning\b|\bcleans?\b/gi, 'clean_ruck');
  apply(/\b(?:play|plays|playing)\s+wide\b/gi, 'play_wide');

  // Fix "forward pod" default to 4, 5 and 7 when no jerseys are adjacent
  apply(/\b(?:the\s+)?forward\s+pod\b/gi, '4, 5 and 7', '"forward pod" → 4, 5 and 7');

  // Normalize pass verbs
  apply(/\b(?:plays?|gives?|feeds?|passes?\s+to|passes?|hits?)\b(?=\s+(?:the\s+)?(?:\d{1,2}\b|wing\b|blindside\s+wing\b|openside\s+wing\b|behind_wing_back|behind_back|screen_skip_pass|dummy_behind_back|pop_pass|tip_on|flat_and_wide))/gi, 'pass');

  // Normalize # prefixes and spacing
  text = text.replace(/#/g, '').replace(/\s+/g, ' ').trim();
  return { text, corrections };
}

function extractNumbers(chunk: string): number[] {
  const matches = chunk.match(/\b([1-9]|1[0-5])\b/g) ?? [];
  return dedupeNumbers(matches.map((n) => Number(n)));
}

function buildActionLabel(action: Omit<RugbyAction, 'id' | 'label' | 'detail'>): string {
  switch (action.type) {
    case 'set_piece': {
      const name =
        action.setPiece === 'lineout'
          ? 'Lineout'
          : action.setPiece === 'restart'
            ? 'Restart'
            : action.setPiece === 'open_play'
              ? 'Open Play'
              : 'Scrum';
      const side =
        action.fieldSide === 'left' ? 'Left' : action.fieldSide === 'right' ? 'Right' : 'Middle';
      return `${name}: ${side}`;
    }
    case 'set_deep':
      return 'Backline: Deep';
    case 'set_flat':
      return 'Backline: Flat';
    case 'def_hold':
      return 'Defence: Hold';
    case 'def_drift':
      return 'Defence: Drift';
    case 'def_rush':
      return 'Defence: Rush';
    case 'pass':
      return `${action.from ?? '?'} → ${action.to ?? '?'}`;
    case 'unders_line':
      return `${action.to ?? action.players?.[0] ?? '?'} Unders${action.refPlayer ? ` off ${action.refPlayer}` : ''}`;
    case 'overs_line':
      return `${action.to ?? action.players?.[0] ?? '?'} Overs${action.refPlayer ? ` off ${action.refPlayer}` : ''}`;
    case 'play_wide':
      return `Play Wide${action.relativeSide ? ` (${action.relativeSide})` : ''}`;
    case 'drift':
      return `Drift${action.players?.length ? ` (${formatJerseyList(action.players)})` : ''}`;
    case 'switch':
      return `Switch ${action.from ?? '?'} ↔ ${action.to ?? '?'}`;
    case 'pop_pass':
      return `Pop ${action.from ?? '?'} → ${action.to ?? '?'}`;
    case 'dummy_behind_back':
      return `${action.from ?? '?'} → ${action.to ?? '?'} Dummy Behind ${
        action.refPlayer ? `#${action.refPlayer}` : action.refRole ?? 'decoy'
      }`;
    case 'screen_skip_pass':
      return `${action.from ?? '?'} → ${action.to ?? '?'} Screen Past ${
        action.refPlayer ? `#${action.refPlayer}` : action.refRole ?? 'runner'
      }`;
    case 'loop_wrap':
      return `Loop ${action.from ?? '?'} around ${action.to ?? action.refPlayer ?? '?'}`;
    case 'tip_on':
      return `Tip-on ${action.from ?? '?'} → ${action.to ?? '?'}`;
    case 'crash_carry':
      return `${action.from ?? action.players?.[0] ?? '?'} Crash Carry`;
    case 'flat_and_wide':
      return `${action.to ?? action.players?.[0] ?? '?'} Flat & Wide${
        action.relativeSide ? ` (${action.relativeSide === 'blindside' ? 'Blind' : 'Open'})` : ''
      }`;
    case 'around_the_corner':
      return `Corner Pod: ${formatJerseyList(action.players)}${
        action.relativeSide ? ` → ${action.relativeSide === 'openside' ? 'Open' : 'Blind'}` : ''
      }`;
    case 'ruck': {
      const z = action.ruckZone
        ? action.ruckZone === '22m'
          ? '22m'
          : action.ruckZone.charAt(0).toUpperCase() + action.ruckZone.slice(1)
        : 'Channel';
      return `${action.ruckIndex && action.ruckIndex > 1 ? `Ruck #${action.ruckIndex}` : 'Ruck'}: ${z}`;
    }
    case 'clean_ruck':
      return action.autoAssignCleaners
        ? 'Clean: Auto'
        : `Clean: ${formatJerseyList(action.players)}`;
    case 'sweep_back':
      return `${action.players?.length ? formatJerseyList(action.players) : action.from ?? '?'} Sweep Back → ${
        action.relativeSide === 'openside' ? 'Open' : 'Blind'
      }${action.fieldSide && action.fieldSide !== 'middle' ? ` (${action.fieldSide})` : ''}`;
    case 'box_kick':
      return `Box Kick #${action.kicker ?? 9}${action.to ? ` → #${action.to}` : ''}`;
    case 'grubber':
      return `Grubber #${action.kicker ?? 10}${action.to ? ` → #${action.to}` : ''}`;
    case 'cross_kick':
      return `${action.optional ? 'Or ' : ''}Cross-Kick #${action.kicker ?? 10} → #${action.to ?? '?'}${
        action.relativeSide ? ` (${action.relativeSide === 'blindside' ? 'Blind' : 'Open'})` : ''
      }`;
    case 'chip_kick':
      return `Chip #${action.kicker ?? 10}${action.to ? ` → #${action.to}` : ''}`;
  }
}

export function createAction(
  id: string,
  base: Omit<RugbyAction, 'id' | 'label' | 'detail'>,
): RugbyAction {
  return {
    id,
    ...base,
    label: buildActionLabel(base),
    detail: RUGBY_ACTION_DEFINITIONS[base.type],
  };
}

/**
 * Splits a normalized rugby voice script into ordered phase strings using natural cues:
 * - "Phase 2" / "Phase 3"
 * - "Then ..." after a ruck cue
 * - "sets up a ruck" / "second ruck" boundaries
 */
function splitIntoPhaseSegments(normalized: string): string[] {
  const marked = normalized
    .replace(/\bphase\s+\d+\s*[,.:;-]?\s*/gi, ' ||PHASE|| ')
    .replace(/\.\s*then\s+/gi, ' ||PHASE|| ')
    .replace(/,\s*then\s+(?=\d{1,2}\b|4,\s*5)/gi, ' ||PHASE|| ')
    .replace(/\bthen\s+(?=\d{1,2}\b)/gi, ' ||PHASE|| ')
    // Split right after "...sets up a/the (2nd) ruck (with X cleaning)?" when followed by another sentence
    .replace(/(\b(?:sets?\s+up|creates?|forms?)\s+(?:a|the)?\s*(?:\d+(?:st|nd|rd|th)\s+)?ruck(?:\s+in\s+[a-z0-9]+)?(?:\s+with\s+[^.,]+?\s+clean_ruck(?:\s+on\s+that\s+ruck)?)?)\s*[.,;]\s*/gi, '$1 ||PHASE|| ');

  return marked
    .split('||PHASE||')
    .map((s) => s.trim().replace(/^[.,;:\s]+|[.,;:\s]+$/g, ''))
    .filter((s) => s.length > 0);
}

/**
 * Parses a natural spoken or typed rugby play into strictly structured, phase-grouped JSON actions.
 * 100% deterministic, client-side, zero AI API calls.
 */
export function parseRugbyVoicePlay(rawTranscript: string): VoiceParsedPlay {
  const { text: normalizedTranscript, corrections } = normalizeRugbyTranscript(rawTranscript);
  const warnings: string[] = [];

  if (!normalizedTranscript) {
    return {
      rawTranscript,
      normalizedTranscript: '',
      corrections,
      setup: {
        setPiece: 'scrum',
        side: 'left',
        backlineDepth: 'set_flat',
        defence: 'def_drift',
      },
      phases: [],
      activeBallCarrier: 9,
      warnings: ['No voice or text instruction provided yet.'],
    };
  }

  // Detect global initial setup from the full opening text
  let initialSetPiece: 'scrum' | 'lineout' | 'restart' | 'open_play' = 'scrum';
  if (/\blineout\b/i.test(normalizedTranscript)) initialSetPiece = 'lineout';
  else if (/\bkick[\s-]?off\b|\bdropout\b|\brestart\b/i.test(normalizedTranscript)) {
    initialSetPiece = 'restart';
  } else if (/\bopen\s+play\b/i.test(normalizedTranscript)) {
    initialSetPiece = 'open_play';
  }

  let initialSide: SideLabel = 'left';
  if (/\b(?:scrum|lineout|open\s+play)\s+(?:on\s+)?(?:the\s+)?right\b/i.test(normalizedTranscript)) {
    initialSide = 'right';
  } else if (/\b(?:scrum|lineout|open\s+play)\s+(?:on\s+)?(?:the\s+)?(?:middle|center|centre)\b/i.test(normalizedTranscript)) {
    initialSide = 'middle';
  } else if (/\b(?:scrum|lineout|open\s+play)\s+(?:on\s+)?(?:the\s+)?left\b/i.test(normalizedTranscript)) {
    initialSide = 'left';
  }

  let currentDepth: BacklineDepth = /\bset_deep\b/i.test(normalizedTranscript.slice(0, 120))
    ? 'set_deep'
    : 'set_flat';
  let currentDefence: DefenceBehavior = /\bdef_rush\b/i.test(normalizedTranscript.slice(0, 120))
    ? 'def_rush'
    : /\bdef_hold\b/i.test(normalizedTranscript.slice(0, 120))
      ? 'def_hold'
      : 'def_drift';

  const startLateral = initialSide === 'left' ? 0.22 : initialSide === 'right' ? 0.78 : 0.48;
  const openingClause = normalizedTranscript.slice(0, 120);
  const openingLine = findPitchLineByText(openingClause);
  const startPitchX = openingLine ? openingLine.normX : 0.45;
  let prevEndRuck = makeRuckAnchor(startPitchX, startLateral, initialSide);
  let activeBallCarrier: number | null = initialSetPiece === 'lineout' ? 2 : 9;
  let ruckCount = 0;

  const rawSegments = splitIntoPhaseSegments(normalizedTranscript);
  const phases: ParsedVoicePhase[] = [];

  for (let pIdx = 0; pIdx < rawSegments.length; pIdx++) {
    const seg = rawSegments[pIdx];
    const phaseNumber = pIdx + 1;
    const startRuck = { ...prevEndRuck };
    let endRuck = { ...prevEndRuck };
    const actions: RugbyAction[] = [];
    let actIdx = 1;
    const nextId = () => makeId(`p${phaseNumber}-a`, actIdx++);

    // Split segment into ordered clauses by punctuation & key transitions while preserving "or ..."
    const subClauses = seg
      .replace(/,\s*(?=or\s+)/gi, ' |SPLIT| ')
      .replace(/,\s*(?=then\s+)/gi, ' |SPLIT| ')
      .replace(/,\s*(?=\d{1,2}\s+(?:pass|loop_wrap|switch|pop_pass|tip_on|crash_carry|unders_line|overs_line|around_the_corner|clean_ruck|cross_kick|box_kick|grubber|chip_kick))/gi, ' |SPLIT| ')
      .replace(/,\s*(?=who\s+(?:hits|runs|carries|sets|crash_carry|flat_and_wide|unders_line|overs_line|receives))/gi, ' |SPLIT| ')
      .replace(/,\s*(?=receive\s+the\s+ball)/gi, ' |SPLIT| ')
      .replace(/[.;]+/g, ' |SPLIT| ')
      .replace(/\s+\b(?:and\s+)?set_deep\b/gi, ' |SPLIT| set_deep')
      .replace(/\s+\b(?:and\s+)?set_flat\b/gi, ' |SPLIT| set_flat')
      .replace(/,\s*(?=(?:scrum|lineout|open\s+play|restart)\b)/gi, ' |SPLIT| ')
      .replace(/\s+\b(?:def_rush|def_drift|def_hold)\b/gi, (m) => ` |SPLIT| ${m.trim()}`)
      .split('|SPLIT|')
      .map((s) => s.trim().replace(/^,\s*|\s*,$/g, ''))
      .filter((s) => s.length > 0);

    // Phase 1 setup chips
    if (pIdx === 0) {
      actions.push(
        createAction(nextId(), {
          type: 'set_piece',
          setPiece: initialSetPiece,
          fieldSide: initialSide,
          players: initialSetPiece === 'scrum' ? [9] : undefined,
        }),
      );
      actions.push(createAction(nextId(), { type: currentDepth }));
      actions.push(createAction(nextId(), { type: currentDefence }));
    }

    let lastPod: number[] = [];
    let lastPasser: number | null = null;
    let hasExplicitCleanerInPhase = false;
    let phaseHasRuck = false;

    for (const clause of subClauses) {
      const lower = clause.toLowerCase();
      const isOptional = /^or\b/.test(lower);

      // Skip already-emitted Phase 1 opening setup tokens
      if (
        pIdx === 0 &&
        /^(?:scrum|lineout|open\s+play|restart)(?:\s+on\s+the\s+(?:left|right|middle|center|centre))?$/i.test(
          clause,
        )
      ) {
        continue;
      }
      if (/^(?:set_deep|set_flat)$/i.test(clause)) {
        const d: BacklineDepth = /deep/i.test(clause) ? 'set_deep' : 'set_flat';
        currentDepth = d;
        if (pIdx > 0) actions.push(createAction(nextId(), { type: d }));
        continue;
      }
      if (/^(?:def_hold|def_drift|def_rush)$/i.test(clause)) {
        const def = clause.toLowerCase() as DefenceBehavior;
        currentDefence = def;
        if (pIdx > 0) actions.push(createAction(nextId(), { type: def }));
        continue;
      }

      // 1. Kicks: cross_kick, box_kick, grubber, chip_kick
      const kickMatch = clause.match(
        /\b(cross_kick|box_kick|grubber|chip_kick)(?:\s+(?:to|at))?(?:\s+(\d{1,2}))?(?:\s+on\s+the\s+(blindside|openside))?/i,
      );
      if (kickMatch) {
        const kickType = kickMatch[1].toLowerCase() as
          | 'box_kick'
          | 'grubber'
          | 'cross_kick'
          | 'chip_kick';
        const kicker = isOptional
          ? (lastPasser ?? activeBallCarrier ?? (kickType === 'box_kick' ? 9 : 10))
          : (activeBallCarrier ?? (kickType === 'box_kick' ? 9 : 10));
        const relSide = (kickMatch[3]?.toLowerCase() as RelativeSide | undefined) ??
          (/\bblindside\b/i.test(clause)
            ? 'blindside'
            : /\bopenside\b/i.test(clause)
              ? 'openside'
              : undefined);
        const targetPlayer = kickMatch[2]
          ? Number(kickMatch[2])
          : kickType === 'cross_kick' && relSide
            ? getWingForSide(
                relSide === 'blindside' ? endRuck.blindsideResolved : endRuck.opensideResolved,
              )
            : undefined;
        const chaserIds = dedupeNumbers(
          targetPlayer
            ? [targetPlayer, 15]
            : kickType === 'box_kick'
              ? [11, 14, 15]
              : [11, 14],
        );
        actions.push(
          createAction(nextId(), {
            type: kickType,
            kicker,
            ...(targetPlayer ? { to: targetPlayer } : {}),
            ...(relSide
              ? {
                  relativeSide: relSide,
                  fieldSide:
                    relSide === 'blindside' ? endRuck.blindsideResolved : endRuck.opensideResolved,
                }
              : {}),
            targetZone: relSide
              ? `${relSide}_touchline`
              : kickType === 'box_kick'
                ? 'contest_channel'
                : 'behind_defence',
            chaserIds,
            ...(isOptional ? { optional: true } : {}),
          }),
        );
        if (targetPlayer && !isOptional) activeBallCarrier = targetPlayer;
        continue;
      }

      // 2. Screen / Skip pass past X to Y
      const screenMatch = clause.match(
        /\b(?:throws?\s+a\s+|pass\s+(?:a\s+)?)?screen_skip_pass(?:\s+(?:past|in\s+front\s+of|over))?\s+(\d{1,2})\s+to\s+(\d{1,2})\b/i,
      );
      if (screenMatch) {
        const from = activeBallCarrier ?? 10;
        const refPlayer = Number(screenMatch[1]);
        const to = Number(screenMatch[2]);
        actions.push(
          createAction(nextId(), {
            type: 'screen_skip_pass',
            from,
            to,
            refPlayer,
          }),
        );
        lastPasser = from;
        activeBallCarrier = to;
        continue;
      }

      // 3. Dummy line behind wing's / player's back to Y
      if (/\bbehind_wing_back\b|\bbehind_back\b|\bdummy_behind_back\b/i.test(clause)) {
        const passPair = clause.match(/\b(\d{1,2})\s+pass\b/i);
        const from = passPair ? Number(passPair[1]) : (activeBallCarrier ?? 10);
        const toMatch = clause.match(/\bto\s+(\d{1,2})\b/i);
        const to = toMatch ? Number(toMatch[1]) : 15;
        const refNumMatch = clause.match(/\bbehind\s+(\d{1,2})\b/i);
        const refPlayer = refNumMatch ? Number(refNumMatch[1]) : undefined;
        const refRole = !refPlayer && /\bbehind_wing_back\b|\bwing\b/i.test(clause)
          ? `${endRuck.blindsideResolved === 'left' ? 'left' : 'right'} wing`
          : undefined;
        const resolvedRef =
          refPlayer ??
          (refRole ? getWingForSide(endRuck.blindsideResolved) : undefined);

        actions.push(
          createAction(nextId(), {
            type: 'dummy_behind_back',
            from,
            to,
            ...(resolvedRef ? { refPlayer: resolvedRef } : {}),
            ...(refRole ? { refRole } : {}),
          }),
        );
        lastPasser = from;
        activeBallCarrier = to;
        continue;
      }

      // 4. Loop / wrap: "10 loop_wrap with 12"
      const loopMatch = clause.match(
        /\b(\d{1,2})\s+loop_wrap(?:\s+(?:with|around|round))?\s+(\d{1,2})\b/i,
      );
      if (loopMatch) {
        const from = Number(loopMatch[1]);
        const pivot = Number(loopMatch[2]);
        actions.push(
          createAction(nextId(), {
            type: 'loop_wrap',
            from,
            to: pivot,
            refPlayer: pivot,
          }),
        );
        activeBallCarrier = from;
        continue;
      }

      // 5. Switch / scissors
      const switchMatch = clause.match(
        /\b(\d{1,2})\s+switch(?:\s+with)?\s+(\d{1,2})\b/i,
      );
      if (switchMatch) {
        const from = Number(switchMatch[1]);
        const to = Number(switchMatch[2]);
        actions.push(
          createAction(nextId(), {
            type: 'switch',
            from,
            to,
          }),
        );
        activeBallCarrier = to;
        continue;
      }

      // 6. Around the corner pod (e.g. "4, 5 and 7 around_the_corner to the openside" or "9 pass 4, 5 and 7 around_the_corner with a tip_on to 5")
      if (/\baround_the_corner\b/i.test(clause)) {
        const passFromMatch = clause.match(/\b(\d{1,2})\s+pass\b/i);
        const cornerIdx = clause.toLowerCase().indexOf('around_the_corner');
        const beforeCorner = clause.slice(0, cornerIdx);
        const podNums = extractNumbers(
          passFromMatch ? beforeCorner.replace(passFromMatch[0], '') : beforeCorner,
        );
        const pod = podNums.length > 0 ? podNums : [4, 5, 7];
        lastPod = pod;

        const relSide: RelativeSide = /\bblindside\b/i.test(clause) ? 'blindside' : 'openside';
        const resolvedSide =
          relSide === 'blindside' ? endRuck.blindsideResolved : endRuck.opensideResolved;

        actions.push(
          createAction(nextId(), {
            type: 'around_the_corner',
            players: pod,
            relativeSide: relSide,
            fieldSide: resolvedSide,
            from: passFromMatch ? Number(passFromMatch[1]) : 9,
          }),
        );

        if (passFromMatch) {
          const from = Number(passFromMatch[1]);
          actions.push(
            createAction(nextId(), {
              type: 'pass',
              from,
              to: pod[0],
            }),
          );
          activeBallCarrier = pod[0];
        }

        // Check inline "with a tip_on to 5"
        const tipMatch = clause.match(/\btip_on(?:\s+to)?\s+(\d{1,2})\b/i);
        if (tipMatch) {
          const tipTo = Number(tipMatch[1]);
          actions.push(
            createAction(nextId(), {
              type: 'tip_on',
              from: activeBallCarrier ?? pod[0],
              to: tipTo,
            }),
          );
          activeBallCarrier = tipTo;
        }

        // Check inline "crash_carry" and/or "ruck"
        if (/\bcrash_carry\b/i.test(clause)) {
          actions.push(
            createAction(nextId(), {
              type: 'crash_carry',
              from: activeBallCarrier ?? pod[0],
              players: [activeBallCarrier ?? pod[0]],
            }),
          );
        }
        if (/\bruck\b/i.test(clause)) {
          ruckCount++;
          const newLat = resolvedSide === 'right' ? 0.68 : 0.32;
          endRuck = makeRuckAnchor(Math.min(0.92, endRuck.pitchX + 0.065), newLat, relSide);
          actions.push(
            createAction(nextId(), {
              type: 'ruck',
              ruckZone: relSide,
              ruckIndex: ruckCount,
              fieldSide: resolvedSide,
            }),
          );
          phaseHasRuck = true;
          activeBallCarrier = 9;
        }
        continue;
      }

      // 7. Receive ball off #9 + optional second ruck
      const recOffMatch = clause.match(/\breceive(?:\s+the\s+ball)?\s+(?:off|from)\s+(\d{1,2})\b/i);
      if (recOffMatch) {
        const from = Number(recOffMatch[1]);
        const to = lastPod[0] ?? 4;
        actions.push(
          createAction(nextId(), {
            type: 'pass',
            from,
            to,
          }),
        );
        activeBallCarrier = to;

        if (/\bruck\b/i.test(clause)) {
          ruckCount++;
          const isSecond = /\b2nd\s+ruck\b/i.test(clause);
          const cornerAct = [...actions].reverse().find((a) => a.type === 'around_the_corner');
          const rSide: RelativeSide = cornerAct?.relativeSide ?? 'openside';
          const resolvedSide =
            rSide === 'blindside' ? endRuck.blindsideResolved : endRuck.opensideResolved;
          const nextLat =
            resolvedSide === 'right'
              ? Math.min(0.84, endRuck.lateralX + 0.2)
              : Math.max(0.16, endRuck.lateralX - 0.2);
          endRuck = makeRuckAnchor(Math.min(0.92, endRuck.pitchX + 0.065), nextLat, rSide);
          actions.push(
            createAction(nextId(), {
              type: 'ruck',
              ruckZone: rSide,
              ruckIndex: isSecond ? 2 : ruckCount,
              fieldSide: resolvedSide,
            }),
          );
          phaseHasRuck = true;
          activeBallCarrier = 9;
        }
        continue;
      }

      // 8. Flat and wide (e.g. "who hits the ball flat_and_wide on the blindside touchline")
      if (/\bflat_and_wide\b/i.test(clause)) {
        const relSide: RelativeSide = /\bblindside\b/i.test(clause)
          ? 'blindside'
          : /\bopenside\b/i.test(clause)
            ? 'openside'
            : 'blindside';
        const resolvedSide =
          relSide === 'blindside' ? endRuck.blindsideResolved : endRuck.opensideResolved;
        const explicitNum = extractNumbers(clause)[0];
        const runner: number = explicitNum ?? activeBallCarrier ?? 15;
        actions.push(
          createAction(nextId(), {
            type: 'flat_and_wide',
            to: runner,
            players: [runner],
            relativeSide: relSide,
            fieldSide: resolvedSide,
          }),
        );
        activeBallCarrier = runner;
        continue;
      }

      // 9. Standard pass (with optional sweep_back / unders_line / overs_line / pop_pass / tip_on / ruck / clean_ruck)
      const passMatch = clause.match(/\b(\d{1,2})\s+pass\s+(?:the\s+ball\s+)?(\d{1,2})\b/i);
      if (passMatch) {
        const from = Number(passMatch[1]);
        const to = Number(passMatch[2]);
        actions.push(createAction(nextId(), { type: 'pass', from, to }));
        activeBallCarrier = to;

        if (/\bsweep_back\b/i.test(clause)) {
          const relSide: RelativeSide = /\bopenside\b/i.test(clause) ? 'openside' : 'blindside';
          const resolvedSide =
            relSide === 'blindside' ? endRuck.blindsideResolved : endRuck.opensideResolved;
          actions.push(
            createAction(nextId(), {
              type: 'sweep_back',
              from,
              to,
              players: [to],
              relativeSide: relSide,
              fieldSide: resolvedSide,
            }),
          );
        }

        const shortOffMatch = clause.match(/\bshort\s+line\s+off\s+(\d{1,2})\b/i);
        if (shortOffMatch || /\bunders_line\b/i.test(clause)) {
          actions.push(
            createAction(nextId(), {
              type: 'unders_line',
              to,
              players: [to],
              refPlayer: shortOffMatch ? Number(shortOffMatch[1]) : from,
            }),
          );
        } else if (/\bovers_line\b/i.test(clause)) {
          actions.push(
            createAction(nextId(), {
              type: 'overs_line',
              to,
              players: [to],
              refPlayer: from,
            }),
          );
        }

        if (/\bpop_pass\b/i.test(clause)) {
          actions.push(createAction(nextId(), { type: 'pop_pass', from, to }));
        }
        if (/\bdrift\b/i.test(clause)) {
          actions.push(createAction(nextId(), { type: 'drift', players: [from, to] }));
        }
        if (/\bplay_wide\b/i.test(clause)) {
          actions.push(
            createAction(nextId(), {
              type: 'play_wide',
              relativeSide: 'openside',
              fieldSide: endRuck.opensideResolved,
              players: [to],
            }),
          );
        }

        if (/\bruck\b/i.test(clause)) {
          ruckCount++;
          const zone: RuckZone = /\bmidfield\b/i.test(clause)
            ? 'midfield'
            : /\b22\b/i.test(clause)
              ? '22m'
              : /\bblindside\b/i.test(clause)
                ? 'blindside'
                : /\bopenside\b/i.test(clause)
                  ? 'openside'
                  : 'channel';
          const nextLat =
            zone === 'midfield'
              ? 0.48
              : zone === 'blindside'
                ? endRuck.blindsideResolved === 'left'
                  ? 0.2
                  : 0.8
                : zone === 'openside'
                  ? endRuck.opensideResolved === 'left'
                    ? 0.2
                    : 0.8
                  : endRuck.lateralX;
          const matchedRuckLine = findPitchLineByText(clause);
          const nextPitchX = matchedRuckLine
            ? matchedRuckLine.normX
            : Math.min(0.92, endRuck.pitchX + 0.065);
          endRuck = makeRuckAnchor(nextPitchX, nextLat, zone);
          actions.push(
            createAction(nextId(), {
              type: 'ruck',
              ruckZone: zone,
              ruckIndex: ruckCount,
              fieldSide: endRuck.blindsideResolved === 'left' ? 'left' : 'right',
            }),
          );
          phaseHasRuck = true;
          activeBallCarrier = 9;
        }

        if (/\bclean_ruck\b/i.test(clause)) {
          const afterRuck = clause.split(/\bruck\b/i)[1] ?? clause;
          const cleaners = extractNumbers(afterRuck);
          hasExplicitCleanerInPhase = cleaners.length > 0;
          actions.push(
            createAction(nextId(), {
              type: 'clean_ruck',
              players: cleaners,
              autoAssignCleaners: cleaners.length === 0,
            }),
          );
        }
        continue;
      }

      // 10. Standalone sweep_back / unders_line / overs_line / crash_carry / tip_on / pop_pass / drift / play_wide / ruck / clean_ruck
      if (/\bsweep_back\b/i.test(clause)) {
        const relSide: RelativeSide = /\bopenside\b/i.test(clause) ? 'openside' : 'blindside';
        const resolvedSide =
          relSide === 'blindside' ? endRuck.blindsideResolved : endRuck.opensideResolved;
        const nums = extractNumbers(clause);
        actions.push(
          createAction(nextId(), {
            type: 'sweep_back',
            players: nums.length > 0 ? nums : activeBallCarrier ? [activeBallCarrier] : [10],
            relativeSide: relSide,
            fieldSide: resolvedSide,
          }),
        );
        continue;
      }

      if (/\btip_on\b/i.test(clause)) {
        const nums = extractNumbers(clause);
        const to = nums[0] ?? 5;
        actions.push(
          createAction(nextId(), {
            type: 'tip_on',
            from: activeBallCarrier ?? 4,
            to,
          }),
        );
        activeBallCarrier = to;
        continue;
      }

      if (/\bpop_pass\b/i.test(clause)) {
        const nums = extractNumbers(clause);
        const to = nums[0] ?? 12;
        actions.push(
          createAction(nextId(), {
            type: 'pop_pass',
            from: activeBallCarrier ?? 10,
            to,
          }),
        );
        activeBallCarrier = to;
        continue;
      }

      if (/\bcrash_carry\b/i.test(clause)) {
        const carrier: number = extractNumbers(clause)[0] ?? activeBallCarrier ?? 8;
        actions.push(
          createAction(nextId(), {
            type: 'crash_carry',
            from: carrier,
            players: [carrier],
          }),
        );
        activeBallCarrier = carrier;
        continue;
      }

      if (/\bdrift\b/i.test(clause)) {
        const nums = extractNumbers(clause);
        actions.push(
          createAction(nextId(), {
            type: 'drift',
            players: nums.length > 0 ? nums : [10, 12, 13],
          }),
        );
        continue;
      }

      if (/\bplay_wide\b/i.test(clause)) {
        actions.push(
          createAction(nextId(), {
            type: 'play_wide',
            relativeSide: 'openside',
            fieldSide: endRuck.opensideResolved,
            players: extractNumbers(clause),
          }),
        );
        continue;
      }

      if (/\bruck\b/i.test(clause) || /\bclean_ruck\b/i.test(clause)) {
        if (/\bruck\b/i.test(clause) && !phaseHasRuck) {
          ruckCount++;
          const zone: RuckZone = /\bmidfield\b/i.test(clause)
            ? 'midfield'
            : /\b22\b/i.test(clause)
              ? '22m'
              : /\bblindside\b/i.test(clause)
                ? 'blindside'
                : /\bopenside\b/i.test(clause)
                  ? 'openside'
                  : 'channel';
          const nextLat =
            zone === 'midfield'
              ? 0.48
              : zone === 'blindside'
                ? endRuck.blindsideResolved === 'left'
                  ? 0.2
                  : 0.8
                : endRuck.lateralX;
          endRuck = makeRuckAnchor(Math.min(0.92, endRuck.pitchX + 0.065), nextLat, zone);
          actions.push(
            createAction(nextId(), {
              type: 'ruck',
              ruckZone: zone,
              ruckIndex: ruckCount,
              fieldSide: endRuck.blindsideResolved === 'left' ? 'left' : 'right',
            }),
          );
          phaseHasRuck = true;
          activeBallCarrier = 9;
        }
        if (/\bclean_ruck\b/i.test(clause)) {
          const cleaners = extractNumbers(clause);
          hasExplicitCleanerInPhase = cleaners.length > 0;
          actions.push(
            createAction(nextId(), {
              type: 'clean_ruck',
              players: cleaners,
              autoAssignCleaners: cleaners.length === 0,
            }),
          );
        }
        continue;
      }

      if (clause.length > 3) {
        warnings.push(`Skipped unrecognized phrase: "${clause}"`);
      }
    }

    // If a phase created a ruck with no cleaners explicitly named, auto-flag clean_ruck
    if (phaseHasRuck && !hasExplicitCleanerInPhase && !actions.some((a) => a.type === 'clean_ruck')) {
      actions.push(
        createAction(nextId(), {
          type: 'clean_ruck',
          players: [],
          autoAssignCleaners: true,
        }),
      );
    }

    prevEndRuck = endRuck;

    if (actions.length > 0) {
      phases.push({
        phaseNumber,
        inheritsFromPhase: pIdx === 0 ? null : pIdx,
        startRuck,
        endRuck,
        backlineDepth: currentDepth,
        defence: currentDefence,
        actions,
      });
    }
  }

  return {
    rawTranscript,
    normalizedTranscript,
    corrections,
    setup: {
      setPiece: initialSetPiece,
      side: initialSide,
      backlineDepth: phases[0]?.backlineDepth ?? currentDepth,
      defence: phases[0]?.defence ?? currentDefence,
    },
    phases,
    activeBallCarrier,
    warnings,
  };
}

/**
 * Supports live voice edits to an already-parsed play without starting over:
 * - "change 12 to 13"
 * - "change the dummy to a screen pass"
 * - "set backline deeper" / "set backline flatter"
 * - "move the ruck wider"
 * - "make defenders rush" / "drift" / "hold"
 * - "add a tip-on to 5"
 * - "undo last step"
 */
export function applyVoiceEditCommand(
  currentPlay: VoiceParsedPlay,
  rawCommand: string,
  historyStack: VoiceParsedPlay[],
): VoiceEditResult | null {
  const { text: norm } = normalizeRugbyTranscript(rawCommand);
  const lower = norm.toLowerCase().trim();

  if (/\bundo(?:\s+last\s+(?:step|action|edit|phase))?\b/.test(lower)) {
    if (historyStack.length > 0) {
      const prev = historyStack[historyStack.length - 1];
      return {
        applied: true,
        command: rawCommand,
        summary: 'Undid last change.',
        play: prev,
        isUndo: true,
      };
    }
    const clone: VoiceParsedPlay = JSON.parse(JSON.stringify(currentPlay));
    const lastPhase = clone.phases[clone.phases.length - 1];
    if (lastPhase && lastPhase.actions.length > 1) {
      const removed = lastPhase.actions.pop()!;
      return {
        applied: true,
        command: rawCommand,
        summary: `Removed "${removed.label}".`,
        play: clone,
        isUndo: true,
      };
    }
    return null;
  }

  const clone: VoiceParsedPlay = JSON.parse(JSON.stringify(currentPlay));

  // "change 12 to 13"
  const swapMatch = lower.match(/\b(?:change|swap|replace)\s+(\d{1,2})\s+(?:to|with|for)\s+(\d{1,2})\b/);
  if (swapMatch) {
    const oldJ = Number(swapMatch[1]);
    const newJ = Number(swapMatch[2]);
    let count = 0;
    for (const phase of clone.phases) {
      phase.actions = phase.actions.map((a) => {
        let changed = false;
        const next = { ...a };
        if (next.from === oldJ) {
          next.from = newJ;
          changed = true;
        }
        if (next.to === oldJ) {
          next.to = newJ;
          changed = true;
        }
        if (next.refPlayer === oldJ) {
          next.refPlayer = newJ;
          changed = true;
        }
        if (next.kicker === oldJ) {
          next.kicker = newJ;
          changed = true;
        }
        if (next.players?.includes(oldJ)) {
          next.players = next.players.map((p) => (p === oldJ ? newJ : p));
          changed = true;
        }
        if (changed) {
          count++;
          return createAction(next.id, { ...next });
        }
        return a;
      });
    }
    if (clone.activeBallCarrier === oldJ) clone.activeBallCarrier = newJ;
    if (count > 0) {
      return {
        applied: true,
        command: rawCommand,
        summary: `Changed #${oldJ} → #${newJ} across ${count} action${count === 1 ? '' : 's'}.`,
        play: clone,
      };
    }
  }

  // "change the dummy to a screen pass" / "change screen to dummy"
  if (/\b(?:change|switch|turn)\b.*\bdummy_behind_back\b.*\bscreen_skip_pass\b/.test(lower)) {
    let swapped = false;
    for (const phase of clone.phases) {
      phase.actions = phase.actions.map((a) => {
        if (a.type === 'dummy_behind_back') {
          swapped = true;
          return createAction(a.id, { ...a, type: 'screen_skip_pass' });
        }
        return a;
      });
    }
    if (swapped) {
      return {
        applied: true,
        command: rawCommand,
        summary: 'Changed dummy pass behind back → screen/skip pass in front.',
        play: clone,
      };
    }
  }
  if (/\b(?:change|switch|turn)\b.*\bscreen_skip_pass\b.*\bdummy_behind_back\b/.test(lower)) {
    let swapped = false;
    for (const phase of clone.phases) {
      phase.actions = phase.actions.map((a) => {
        if (a.type === 'screen_skip_pass') {
          swapped = true;
          return createAction(a.id, { ...a, type: 'dummy_behind_back' });
        }
        return a;
      });
    }
    if (swapped) {
      return {
        applied: true,
        command: rawCommand,
        summary: 'Changed screen/skip pass → dummy pass behind back.',
        play: clone,
      };
    }
  }

  // "set backline deeper" / "set backline flatter"
  if (/\b(?:set_deep|deeper)\b/.test(lower) && clone.phases.length > 0) {
    clone.setup.backlineDepth = 'set_deep';
    clone.phases[0].backlineDepth = 'set_deep';
    clone.phases[0].actions = clone.phases[0].actions.map((a) =>
      a.type === 'set_flat' ? createAction(a.id, { type: 'set_deep' }) : a,
    );
    return {
      applied: true,
      command: rawCommand,
      summary: 'Backline alignment updated to Deeper.',
      play: clone,
    };
  }
  if (/\b(?:set_flat|flatter)\b/.test(lower) && clone.phases.length > 0) {
    clone.setup.backlineDepth = 'set_flat';
    clone.phases[0].backlineDepth = 'set_flat';
    clone.phases[0].actions = clone.phases[0].actions.map((a) =>
      a.type === 'set_deep' ? createAction(a.id, { type: 'set_flat' }) : a,
    );
    return {
      applied: true,
      command: rawCommand,
      summary: 'Backline alignment updated to Flat.',
      play: clone,
    };
  }

  // "move the ruck wider"
  if (/\bmove\b.*\bruck\b.*\bwider?\b/.test(lower)) {
    const lastRuckPhase = [...clone.phases]
      .reverse()
      .find((ph) => ph.actions.some((a) => a.type === 'ruck'));
    if (lastRuckPhase) {
      const side = lastRuckPhase.endRuck.opensideResolved;
      const nextLat = side === 'right' ? 0.8 : 0.2;
      lastRuckPhase.endRuck = makeRuckAnchor(lastRuckPhase.endRuck.pitchX, nextLat, 'openside');
      lastRuckPhase.actions = lastRuckPhase.actions.map((a) =>
        a.type === 'ruck'
          ? createAction(a.id, { ...a, ruckZone: 'openside', fieldSide: side })
          : a,
      );
      return {
        applied: true,
        command: rawCommand,
        summary: `Moved ruck wider to the openside (${side}).`,
        play: clone,
      };
    }
  }

  // "make defenders rush/drift/hold"
  if (/\b(?:make\s+)?(?:def_rush|def_drift|def_hold)\b/.test(lower) && clone.phases.length > 0) {
    const def: DefenceBehavior = /def_rush/.test(lower)
      ? 'def_rush'
      : /def_hold/.test(lower)
        ? 'def_hold'
        : 'def_drift';
    clone.setup.defence = def;
    for (const ph of clone.phases) {
      ph.defence = def;
      ph.actions = ph.actions.map((a) =>
        a.type === 'def_hold' || a.type === 'def_drift' || a.type === 'def_rush'
          ? createAction(a.id, { type: def })
          : a,
      );
    }
    return {
      applied: true,
      command: rawCommand,
      summary: `Defenders set to ${def === 'def_rush' ? 'Rush / Blitz' : def === 'def_hold' ? 'Hold' : 'Drift'}.`,
      play: clone,
    };
  }

  // "add a tip-on to 5"
  const addTipMatch = lower.match(/\badd\b.*\btip_on\b(?:\s+to)?\s+(\d{1,2})\b/);
  if (addTipMatch && clone.phases.length > 0) {
    const to = Number(addTipMatch[1]);
    const lastPhase = clone.phases[clone.phases.length - 1];
    const newAct = createAction(makeId(`p${lastPhase.phaseNumber}-edit`, Date.now() % 1000), {
      type: 'tip_on',
      from: clone.activeBallCarrier ?? 4,
      to,
    });
    lastPhase.actions.push(newAct);
    clone.activeBallCarrier = to;
    return {
      applied: true,
      command: rawCommand,
      summary: `Added tip-on → #${to} to Phase ${lastPhase.phaseNumber}.`,
      play: clone,
    };
  }

  return null;
}

/**
 * Compiles a structured VoiceParsedPlay directly into animated PlayStep[] frames
 * inheriting the coach's existing starting step and moving the attacking backline
 * forward in unison while keeping every pass flat/backward.
 */
export function compileVoicePlayToSteps(
  parsed: VoiceParsedPlay,
  startingStep: PlayStep,
): PlayStep[] {
  const clonePlayers = (list: PlayStepPlayer[]): PlayStepPlayer[] =>
    list.map((p) => ({ ...p, ...(p.pathStyle ? { pathStyle: p.pathStyle } : {}) }));
  const getHome = (list: PlayStepPlayer[], jersey: number) =>
    list.find((p) => p.team === 'home' && p.jersey === jersey);
  const setHome = (
    list: PlayStepPlayer[],
    jersey: number,
    x: number,
    y: number,
    pathStyle?: 'corner',
  ) => {
    const idx = list.findIndex((p) => p.team === 'home' && p.jersey === jersey);
    if (idx === -1) return;
    const next: PlayStepPlayer = {
      ...list[idx],
      x: clampPitchX(x),
      y: clampPitchY(y),
    };
    if (pathStyle) next.pathStyle = pathStyle;
    else delete next.pathStyle;
    list[idx] = next;
  };
  const ballOn = (list: PlayStepPlayer[], jersey: number): PlayStepBall => {
    const p = getHome(list, jersey);
    if (!p) return { x: 0.5, y: 0.5, carrierId: null };
    return {
      x: clampPitchX(p.x + 0.015),
      y: clampPitchY(p.y + 0.007),
      carrierId: p.id,
    };
  };

  let currentPlayers = clonePlayers(startingStep.players);
  let currentBall: PlayStepBall = { ...startingStep.ball };
  const steps: PlayStep[] = [];

  const advanceLine = (fromJ: number, toJ: number, skip?: Set<number>) => {
    const touched = new Set<number>([fromJ, toJ, ...(skip ?? [])]);
    const fp = getHome(currentPlayers, fromJ);
    if (fp) setHome(currentPlayers, fromJ, fp.x + 0.022, fp.y);
    const tp = getHome(currentPlayers, toJ);
    if (tp && !skip?.has(toJ)) setHome(currentPlayers, toJ, tp.x + 0.03, tp.y);
    for (let j = 10; j <= 15; j++) {
      if (touched.has(j)) continue;
      const bp = getHome(currentPlayers, j);
      if (bp) setHome(currentPlayers, j, bp.x + 0.025, bp.y);
    }
    const updF = getHome(currentPlayers, fromJ);
    const updT = getHome(currentPlayers, toJ);
    if (updF && updT && updT.x > updF.x - 0.008) {
      setHome(currentPlayers, toJ, updF.x - 0.012, updT.y);
    }
  };

  const pushStep = (label: string, transfer: BallTransfer | null, durationSec: number) => {
    steps.push({
      id: `vp-${steps.length + 1}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label: label.length > 64 ? `${label.slice(0, 61)}…` : label,
      durationSec,
      players: clonePlayers(currentPlayers),
      ball: { ...currentBall },
      ballTransfer: transfer,
      drawings: [],
    });
    currentPlayers = currentPlayers.map((p) => {
      if (!p.pathStyle) return p;
      const c = { ...p };
      delete c.pathStyle;
      return c;
    });
  };

  for (const phase of parsed.phases) {
    // Apply opening backline depth alignment once
    if (phase.phaseNumber === 1) {
      const shiftX = phase.backlineDepth === 'set_deep' ? -0.035 : 0.022;
      for (let j = 10; j <= 15; j++) {
        const bp = getHome(currentPlayers, j);
        if (bp) setHome(currentPlayers, j, bp.x + shiftX, bp.y);
      }
    }

    for (const action of phase.actions) {
      if (action.optional) continue;
      const dirForSide = (s?: 'left' | 'right'): -1 | 1 => (s === 'left' ? -1 : 1);

      switch (action.type) {
        case 'pass':
        case 'pop_pass':
        case 'tip_on': {
          const from = action.from ?? 9;
          const to = action.to ?? 10;
          advanceLine(from, to);
          currentBall = ballOn(currentPlayers, to);
          pushStep(
            `P${phase.phaseNumber}: ${action.label}`,
            {
              kind: 'pass',
              fromPlayerId: `home-${from}`,
              toPlayerId: `home-${to}`,
              peakZ: action.type === 'pass' ? DEFAULT_TRANSFER_PEAK_Z.pass : 0.14,
            },
            0.95,
          );
          break;
        }
        case 'unders_line': {
          const runner = action.to ?? action.players?.[0] ?? 12;
          const ref = getHome(currentPlayers, action.refPlayer ?? 10);
          const rp = getHome(currentPlayers, runner);
          if (ref && rp) {
            const towardBall = ref.y >= rp.y ? 1 : -1;
            setHome(currentPlayers, runner, ref.x + 0.048, rp.y + towardBall * 0.04);
            if (currentBall.carrierId === `home-${runner}`) currentBall = ballOn(currentPlayers, runner);
            pushStep(
              `P${phase.phaseNumber}: ${action.label}`,
              { kind: 'carry', fromPlayerId: `home-${runner}`, toPlayerId: `home-${runner}`, peakZ: 0 },
              0.9,
            );
          }
          break;
        }
        case 'overs_line': {
          const runner = action.to ?? action.players?.[0] ?? 13;
          const rp = getHome(currentPlayers, runner);
          if (rp) {
            const openDir = currentBall.y <= 0.5 ? 1 : -1;
            setHome(currentPlayers, runner, rp.x + 0.05, rp.y + openDir * 0.08);
            if (currentBall.carrierId === `home-${runner}`) currentBall = ballOn(currentPlayers, runner);
            pushStep(`P${phase.phaseNumber}: ${action.label}`, null, 0.9);
          }
          break;
        }
        case 'around_the_corner': {
          const pod = action.players ?? [4, 5, 7];
          const d = dirForSide(action.fieldSide === 'left' ? 'left' : 'right');
          pod.forEach((j, idx) => {
            setHome(
              currentPlayers,
              j,
              currentBall.x - 0.025 + idx * 0.008,
              currentBall.y + d * (0.085 + idx * 0.052),
              'corner',
            );
          });
          pushStep(`P${phase.phaseNumber}: ${action.label}`, null, 1.0);
          break;
        }
        case 'sweep_back': {
          const d = dirForSide(action.fieldSide === 'left' ? 'left' : 'right');
          const runners = action.players ?? [action.to ?? 10];
          runners.forEach((j, idx) => {
            const p = getHome(currentPlayers, j);
            if (p) setHome(currentPlayers, j, p.x + 0.01, currentBall.y + d * (0.08 + idx * 0.05), 'corner');
          });
          if (currentBall.carrierId && runners.some((j) => currentBall.carrierId === `home-${j}`)) {
            currentBall = ballOn(currentPlayers, runners[0]);
          }
          pushStep(`P${phase.phaseNumber}: ${action.label}`, null, 0.95);
          break;
        }
        case 'dummy_behind_back':
        case 'screen_skip_pass': {
          const from = action.from ?? 10;
          const to = action.to ?? 15;
          const refJ = action.refPlayer;
          if (refJ) {
            const rp = getHome(currentPlayers, refJ);
            if (rp) {
              setHome(currentPlayers, refJ, rp.x + 0.055, rp.y);
            }
          }
          const fp = getHome(currentPlayers, from);
          const tp = getHome(currentPlayers, to);
          if (fp && tp) {
            const d = action.relativeSide
              ? dirForSide(action.fieldSide === 'left' ? 'left' : 'right')
              : tp.y >= fp.y
                ? 1
                : -1;
            const catchX =
              action.type === 'dummy_behind_back' ? fp.x - 0.022 : fp.x - 0.012;
            setHome(currentPlayers, to, catchX, tp.y + d * 0.055);
          }
          advanceLine(from, to, new Set(refJ ? [refJ, to] : [to]));
          currentBall = ballOn(currentPlayers, to);
          pushStep(
            `P${phase.phaseNumber}: ${action.label}`,
            { kind: 'pass', fromPlayerId: `home-${from}`, toPlayerId: `home-${to}`, peakZ: 0.16 },
            1.0,
          );
          break;
        }
        case 'loop_wrap': {
          const looper = action.from ?? 10;
          const pivot = action.to ?? action.refPlayer ?? 12;
          advanceLine(looper, pivot);
          currentBall = ballOn(currentPlayers, pivot);
          pushStep(
            `P${phase.phaseNumber}: #${looper} → #${pivot}`,
            { kind: 'pass', fromPlayerId: `home-${looper}`, toPlayerId: `home-${pivot}`, peakZ: 0.18 },
            0.85,
          );
          const curPivot = getHome(currentPlayers, pivot);
          if (curPivot) {
            const openDir = curPivot.y <= 0.5 ? 1 : -1;
            setHome(currentPlayers, looper, curPivot.x - 0.012, curPivot.y + openDir * 0.09, 'corner');
            currentBall = ballOn(currentPlayers, looper);
            pushStep(
              `P${phase.phaseNumber}: ${action.label}`,
              { kind: 'pass', fromPlayerId: `home-${pivot}`, toPlayerId: `home-${looper}`, peakZ: 0.18 },
              1.05,
            );
          }
          break;
        }
        case 'switch': {
          const a = action.from ?? 10;
          const b = action.to ?? 12;
          const pa = getHome(currentPlayers, a);
          if (pa) {
            const openDir = pa.y <= 0.5 ? 1 : -1;
            setHome(currentPlayers, a, pa.x + 0.032, pa.y + openDir * 0.048);
            setHome(currentPlayers, b, pa.x + 0.014, pa.y + openDir * 0.018, 'corner');
            advanceLine(a, b, new Set([a, b]));
            currentBall = ballOn(currentPlayers, b);
            pushStep(
              `P${phase.phaseNumber}: ${action.label}`,
              { kind: 'pass', fromPlayerId: `home-${a}`, toPlayerId: `home-${b}`, peakZ: 0.14 },
              1.0,
            );
          }
          break;
        }
        case 'crash_carry': {
          const carrier = action.from ?? action.players?.[0] ?? 8;
          const cp = getHome(currentPlayers, carrier);
          if (cp) {
            setHome(currentPlayers, carrier, cp.x + 0.06, cp.y);
            currentBall = ballOn(currentPlayers, carrier);
            pushStep(
              `P${phase.phaseNumber}: ${action.label}`,
              { kind: 'carry', fromPlayerId: `home-${carrier}`, toPlayerId: `home-${carrier}`, peakZ: 0 },
              0.95,
            );
          }
          break;
        }
        case 'flat_and_wide': {
          const runner = action.to ?? action.players?.[0] ?? 15;
          const rp = getHome(currentPlayers, runner);
          if (rp) {
            const targetY = action.fieldSide === 'left' ? 0.11 : 0.89;
            setHome(currentPlayers, runner, rp.x + 0.08, targetY);
            currentBall = ballOn(currentPlayers, runner);
            pushStep(
              `P${phase.phaseNumber}: ${action.label}`,
              { kind: 'carry', fromPlayerId: `home-${runner}`, toPlayerId: `home-${runner}`, peakZ: 0 },
              1.1,
            );
          }
          break;
        }
        case 'ruck': {
          const targetX = clampPitchX(phase.endRuck.pitchX);
          const targetY = clampPitchY(phase.endRuck.lateralX);
          const carrierNum = currentBall.carrierId
            ? Number(currentBall.carrierId.replace('home-', ''))
            : null;
          if (carrierNum) {
            setHome(currentPlayers, carrierNum, targetX, targetY);
          }
          currentBall = { x: clampPitchX(targetX + 0.01), y: targetY, carrierId: null };
          const p9 = getHome(currentPlayers, 9);
          if (p9 && carrierNum !== 9) {
            setHome(currentPlayers, 9, targetX - 0.038, targetY + (targetY <= 0.5 ? 0.01 : -0.01));
          }
          pushStep(
            `P${phase.phaseNumber}: ${action.label}`,
            carrierNum
              ? { kind: 'carry', fromPlayerId: `home-${carrierNum}`, toPlayerId: `home-${carrierNum}`, peakZ: 0 }
              : null,
            0.95,
          );
          break;
        }
        case 'clean_ruck': {
          const cleaners =
            action.players && action.players.length > 0
              ? action.players
              : currentPlayers
                  .filter((p) => p.team === 'home' && p.jersey <= 8)
                  .sort(
                    (a, b) =>
                      Math.hypot(a.x - currentBall.x, a.y - currentBall.y) -
                      Math.hypot(b.x - currentBall.x, b.y - currentBall.y),
                  )
                  .slice(0, 2)
                  .map((p) => p.jersey);
          cleaners.forEach((j, idx) => {
            const side = idx % 2 === 0 ? 1 : -1;
            setHome(currentPlayers, j, currentBall.x - 0.018 - (idx >= 2 ? 0.014 : 0), currentBall.y + side * 0.024);
          });
          pushStep(`P${phase.phaseNumber}: ${action.label}`, null, 0.85);
          break;
        }
        case 'box_kick':
        case 'grubber':
        case 'cross_kick':
        case 'chip_kick': {
          const kicker = action.kicker ?? 10;
          const kp = getHome(currentPlayers, kicker);
          const to = action.to;
          if (kp) {
            const targetP = to ? getHome(currentPlayers, to) : null;
            const tx = targetP ? targetP.x + 0.05 : kp.x + 0.16;
            const ty = targetP
              ? targetP.y
              : action.fieldSide === 'left'
                ? 0.14
                : action.fieldSide === 'right'
                  ? 0.86
                  : kp.y;
            currentBall = { x: clampPitchX(tx), y: clampPitchY(ty), carrierId: to ? `home-${to}` : null };
            (action.chaserIds ?? []).forEach((cj) => {
              const cp = getHome(currentPlayers, cj);
              if (cp) setHome(currentPlayers, cj, cp.x + 0.08, cp.y);
            });
            pushStep(
              `P${phase.phaseNumber}: ${action.label}`,
              {
                kind: 'kick',
                fromPlayerId: `home-${kicker}`,
                toPlayerId: to ? `home-${to}` : null,
                peakZ: DEFAULT_TRANSFER_PEAK_Z.kick,
              },
              1.35,
            );
          }
          break;
        }
        default:
          break;
      }
    }
  }

  return steps;
}
