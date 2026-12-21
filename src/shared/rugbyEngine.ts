import {
  clampPitchX,
  clampPitchY,
  DEFAULT_TRANSFER_PEAK_Z,
  enforceNoForwardPass,
  enforceTenMeterCarryGain,
  isFormationLineout,
  isFormationScrum,
  TEN_METERS_X,
} from './plays';
import {
  PITCH_BOUNDS,
  type BallTransfer,
  type FieldZone,
  type FormationType,
  type PlayStep,
  type PlayStepBall,
  type PlayStepPlayer,
  type TelestratorDrawing,
} from './types';

export type AttackShape = '1-3-3-1' | '2-4-2' | 'tight_pods' | 'wide_strike';
export type SupportFocus = 'fold_corner' | 'reload_pods' | 'hold_width' | 'pendulum_cover';
export type PhaseActionPreset =
  | 'auto'
  | 'off_the_top'
  | 'around_corner'
  | 'crash_vacuum'
  | 'short_unders'
  | 'pull_back'
  | 'tip_on'
  | 'blind_sweep'
  | 'wide_miss'
  | 'kick_chase'
  | 'pick_and_go';

export const ATTACK_SHAPE_OPTIONS: Array<{ value: AttackShape; label: string }> = [
  { value: '1-3-3-1', label: '1-3-3-1' },
  { value: '2-4-2', label: '2-4-2' },
  { value: 'tight_pods', label: 'Tight Pods' },
  { value: 'wide_strike', label: 'Wide Strike' },
];

export const SUPPORT_FOCUS_OPTIONS: Array<{ value: SupportFocus; label: string }> = [
  { value: 'fold_corner', label: 'Fold Corner' },
  { value: 'reload_pods', label: 'Reload Pods' },
  { value: 'hold_width', label: 'Hold Width' },
  { value: 'pendulum_cover', label: 'Pendulum' },
];

export const PHASE_ACTION_PRESETS: Array<{ value: PhaseActionPreset; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'off_the_top', label: 'Off Top' },
  { value: 'around_corner', label: 'Corner Wrap' },
  { value: 'crash_vacuum', label: 'Vacuum Carry' },
  { value: 'short_unders', label: 'Short / Unders' },
  { value: 'pull_back', label: 'Pull-Back' },
  { value: 'tip_on', label: 'Tip-On' },
  { value: 'blind_sweep', label: 'Blind Sweep' },
  { value: 'wide_miss', label: 'Wide / Miss' },
  { value: 'pick_and_go', label: 'Pick & Go' },
  { value: 'kick_chase', label: 'Kick Chase' },
];

export interface LocalPhaseRequest {
  formation: FormationType;
  zone: FieldZone;
  lineoutOrder?: number[];
  phaseNumber: number;
  mode: 'text' | 'players';
  description: string;
  playerInstructions?: Record<string, string>;
  autoFillUnmentioned: boolean;
  attackShape?: AttackShape;
  supportFocus?: SupportFocus;
  actionPreset?: PhaseActionPreset;
  previousStep: {
    players: PlayStepPlayer[];
    ball: PlayStepBall;
    label?: string;
    ballTransfer?: BallTransfer | null;
  };
}

export interface LocalPhaseResponse {
  steps: PlayStep[];
  rationale: string;
  corrections: string[];
}

interface ParsedIntent {
  action: Exclude<PhaseActionPreset, 'auto'>;
  mentionedJerseys: number[];
  cleaners: number[];
  wrapForwards: number[];
  shortRunners: number[];
  passPairs: Array<{ from: number; to: number }>;
  decoyJersey: number | null;
  receiverJersey: number | null;
  explicitPasser: number | null;
  wantsRuck: boolean;
  wantsCorner: boolean;
  wantsVacuum: boolean;
  wantsOutside15: boolean;
  wantsBlind: boolean;
  wantsWide: boolean;
  wantsKick: boolean;
  wantsPullBack: boolean;
  wantsTipOn: boolean;
  wantsOffTheTop: boolean;
  wantsPickAndGo: boolean;
  wantsShort: boolean;
  wantsLineoutThrow: boolean;
}

const FORWARD_JERSEYS = new Set([1, 2, 3, 4, 5, 6, 7, 8]);

const WORD_NUMBERS: Array<[RegExp, number]> = [
  [/\bloose\s*head\b/gi, 1],
  [/\bhooker\b/gi, 2],
  [/\btight\s*head\b/gi, 3],
  [/\bblind\s*side\s*flanker\b/gi, 6],
  [/\bopen\s*side\s*flanker\b/gi, 7],
  [/\bnumber\s*(?:8|eight)\b|\bno\.?\s*8\b|\beight\s*man\b/gi, 8],
  [/\bscrum[\s-]?half\b|\bhalf[\s-]?back\b/gi, 9],
  [/\bfly[\s-]?half\b|\bfirst[\s-]?five\b|\bstand[\s-]?off\b|\bpivot\b/gi, 10],
  [/\bleft\s*wing(?:er)?\b/gi, 11],
  [/\binside\s*cent(?:er|re)\b/gi, 12],
  [/\boutside\s*cent(?:er|re)\b/gi, 13],
  [/\bright\s*wing(?:er)?\b/gi, 14],
  [/\bfull[\s-]?back\b/gi, 15],
  [/\bfifteen\b/gi, 15],
  [/\bfourteen\b/gi, 14],
  [/\bthirteen\b/gi, 13],
  [/\btwelve\b/gi, 12],
  [/\beleven\b/gi, 11],
  [/\bten\b/gi, 10],
  [/\bnine\b/gi, 9],
  [/\beight\b/gi, 8],
  [/\bseven\b/gi, 7],
  [/\bsix\b/gi, 6],
  [/\bfive\b/gi, 5],
  [/\bfour\b/gi, 4],
  [/\bthree\b/gi, 3],
  [/\btwo\b/gi, 2],
  [/\bone\b/gi, 1],
];

const CORNER_REGEX =
  /(around|round)\s+(the\s+)?corner|wrap(s|ping)?(\s+(the\s+)?corner)?|fold(s|ing)?(\s+(around|round))?|come(s|ing)?\s+around/i;
const OFF_TOP_REGEX = /off\s+the\s+top|top\s+of\s+the\s+line|pop(s|ped)?\s+to\s+9|tap(s|ped)?\s+back/i;
const LINEOUT_THROW_REGEX = /\bthrow(s|n)?\b|\blineout\b|\bjumper\b|\bback\s+jumper\b|\btail\b/i;
const VACUUM_REGEX = /\bvacuum\b|\bcrash\b|\btruck\b|\bhit\s+it\s+up\b|\bdirect\s+carry\b|\bhard\s+carry\b|\bstraight\s+carry\b/i;
const OUTSIDE_15_REGEX = /outside\s+(the\s+)?15|15\s*m|tram\s*line|tramline/i;
const PULL_BACK_REGEX =
  /behind\s+(his|the|a)?\s*back|out\s+the\s+back|pull[\s-]?back|screen|swivel|decoy|play(?:s)?\s+\d+\s+behind/i;
const SHORT_REGEX = /\bshort\b|\bunders?\b|\binside\s+line\b|\binside\s+shoulder\b|\bcut[\s-]?back\b|\bflat\s+line\b/i;
const TIP_ON_REGEX = /\btip[\s-]?on\b|\btip(s|ped)?\s+to\b|\bpop(s|ped)?\s+on\b|\bshort\s+pop\b|\blink\s+pass\b/i;
const BLIND_REGEX = /\bblind(?:side)?\b|\bshort\s+side\b|\bnarrow\s+side\b|\bsweep(s|ing)?\s+blind\b/i;
const WIDE_REGEX = /\bwide\b|\bmiss\b|\bskip\b|\bshift\b|\bedge\b|\boverlap\b|\bhands\b|\bspin\b|\bspace\s+out\b|\bchannel\b/i;
const KICK_REGEX = /\bkick\b|\bbox\b|\bgrubber\b|\bchip\b|\bbomb\b|\bup\s+and\s+under\b|\bcross[\s-]?field\b|\bexit\b|\bclear(?:ance)?\b/i;
const PICK_GO_REGEX = /pick\s*(?:and|&|n)\s*go|pick\s+up\s+and\s+drive|fringe|sneak|hammer\s+the\s+line/i;
const RUCK_REGEX = /\bruck\b|\bclean\b|\bclear\s*out\b|\bclear\b|\bbreakdown\b|\blatch\b|\bcontact\b|\bset\s+up\b/i;

function normalizeRugbyText(raw: string): string {
  // Remove "Phase 1:", "15m", "22m", "10m", "5m" meter references before converting numbers
  let text = raw
    .replace(/\bphase\s+\d+\s*:?/gi, ' ')
    .replace(/\b(?:5|10|15|22|50)\s*m(?:eters?|etres?)?\b/gi, ' __M__ ')
    .replace(/#/g, ' ');

  for (const [pattern, num] of WORD_NUMBERS) {
    text = text.replace(pattern, ` ${num} `);
  }
  return text.replace(/\s+/g, ' ').trim();
}

function extractJerseys(text: string): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const re = /\b([1-9]|1[0-5])\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 15 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

function extractJerseyList(clause: string): number[] {
  const list: number[] = [];
  const re = /\b([1-9]|1[0-5])\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clause)) !== null) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 15 && !list.includes(n)) list.push(n);
  }
  return list;
}

function parseCoachPhaseText(
  req: LocalPhaseRequest,
  prevCarrierJersey: number | null,
): ParsedIntent {
  const combinedRaw = [
    req.description ?? '',
    ...Object.entries(req.playerInstructions ?? {})
      .filter(([, v]) => typeof v === 'string' && v.trim().length > 0)
      .map(([k, v]) => `${k} ${v.trim()}`),
  ].join('. ');

  const norm = normalizeRugbyText(combinedRaw);
  const mentionedJerseys = extractJerseys(norm);

  // Extract explicit cleaner jerseys: e.g. "7 and 12 clean", "6, 7 clear out"
  const cleaners: number[] = [];
  const cleanMatch = combinedRaw.match(
    /((?:#?\d{1,2}(?:\s*(?:,|and|&)\s*)?)+)\s*(?:to\s+)?(?:clean|clear(?:\s*out)?|latch|secure)/gi,
  );
  if (cleanMatch) {
    for (const seg of cleanMatch) {
      const segNorm = normalizeRugbyText(seg);
      for (const j of extractJerseyList(segNorm)) {
        if (!cleaners.includes(j)) cleaners.push(j);
      }
    }
  }

  // Extract explicit wrapping forwards: e.g. "4, 5, 3 come around the corner"
  const wrapForwards: number[] = [];
  const wrapMatch = combinedRaw.match(
    /((?:#?\d{1,2}(?:\s*(?:,|and|&)\s*)?)+)\s*(?:come(?:s|ing)?|wrap(?:s|ping)?|fold(?:s|ing)?)\s*(?:around|round)?/gi,
  );
  if (wrapMatch) {
    for (const seg of wrapMatch) {
      const segNorm = normalizeRugbyText(seg);
      for (const j of extractJerseyList(segNorm)) {
        if (j !== 9 && !wrapForwards.includes(j)) wrapForwards.push(j);
      }
    }
  }

  // Extract explicit short/decoy runners: e.g. "2 runs short off 9", "13 runs short"
  const shortRunners: number[] = [];
  const shortMatch = combinedRaw.match(
    /((?:#?\d{1,2}(?:\s*(?:,|and|&)\s*)?)+)\s*(?:runs?|hits?|cuts?)\s*(?:a\s+)?(?:short|unders?|decoy)/gi,
  );
  if (shortMatch) {
    for (const seg of shortMatch) {
      const segNorm = normalizeRugbyText(seg);
      for (const j of extractJerseyList(segNorm)) {
        if (!shortRunners.includes(j)) shortRunners.push(j);
      }
    }
  }

  // Extract explicit passer -> receiver pairs: e.g. "9 plays 6", "10 passes to 15 behind 13"
  const passPairs: Array<{ from: number; to: number }> = [];
  const pairRegex =
    /\b([1-9]|1[0-5])\s+(?:plays?|passes?(?:\s+behind\s+(?:his|the)\s+back|\s+out\s+the\s+back)?(?:\s+to)?|gives?(?:\s+it)?\s+to|fires?(?:\s+to)?|spins?(?:\s+to)?|tips?(?:\s+on)?(?:\s+to)?|pops?(?:\s+to)?|hits?|feeds?|sends?(?:\s+it)?\s+to|to)\s+([1-9]|1[0-5])\b/gi;
  let pm: RegExpExecArray | null;
  while ((pm = pairRegex.exec(norm)) !== null) {
    const from = Number(pm[1]);
    const to = Number(pm[2]);
    if (from !== to && from >= 1 && from <= 15 && to >= 1 && to <= 15) {
      passPairs.push({ from, to });
    }
  }

  // Pattern: "5 gets the ball off 9" / "6 receives from 9"
  const receiveRegex =
    /\b([1-9]|1[0-5])\s+(?:gets?|receives?|takes?|catches?)(?:\s+(?:the\s+)?ball)?\s+(?:off|from)\s+([1-9]|1[0-5])\b/gi;
  while ((pm = receiveRegex.exec(norm)) !== null) {
    const to = Number(pm[1]);
    const from = Number(pm[2]);
    if (from !== to && !passPairs.some((p) => p.from === from && p.to === to)) {
      passPairs.push({ from, to });
    }
  }

  // Also check per-player instruction boxes for explicit cues
  if (req.playerInstructions) {
    for (const [k, rawNote] of Object.entries(req.playerInstructions)) {
      const j = Number(k);
      if (!j || j < 1 || j > 15 || !rawNote?.trim()) continue;
      const n = rawNote.trim();
      if (CORNER_REGEX.test(n) && !wrapForwards.includes(j)) wrapForwards.push(j);
      if (RUCK_REGEX.test(n) && !cleaners.includes(j)) cleaners.push(j);
      if (SHORT_REGEX.test(n) && !shortRunners.includes(j)) shortRunners.push(j);
    }
  }

  const wantsOffTheTop = OFF_TOP_REGEX.test(combinedRaw);
  const wantsLineoutThrow =
    LINEOUT_THROW_REGEX.test(combinedRaw) ||
    (req.phaseNumber === 1 && isFormationLineout(req.formation));
  const wantsCorner = CORNER_REGEX.test(combinedRaw) || wrapForwards.length > 0;
  const wantsVacuum = VACUUM_REGEX.test(combinedRaw);
  const wantsOutside15 = OUTSIDE_15_REGEX.test(combinedRaw);
  const wantsPullBack = PULL_BACK_REGEX.test(combinedRaw);
  const wantsShort = SHORT_REGEX.test(combinedRaw) || shortRunners.length > 0;
  const wantsTipOn = TIP_ON_REGEX.test(combinedRaw);
  const wantsBlind = BLIND_REGEX.test(combinedRaw);
  const wantsWide = WIDE_REGEX.test(combinedRaw);
  const wantsKick = KICK_REGEX.test(combinedRaw);
  const wantsPickAndGo = PICK_GO_REGEX.test(combinedRaw);
  const wantsRuck = RUCK_REGEX.test(combinedRaw) || cleaners.length > 0;

  let action: Exclude<PhaseActionPreset, 'auto'>;
  if (req.actionPreset && req.actionPreset !== 'auto') {
    action = req.actionPreset;
  } else if (wantsKick) {
    action = 'kick_chase';
  } else if (wantsPullBack) {
    action = 'pull_back';
  } else if (wantsBlind) {
    action = 'blind_sweep';
  } else if (wantsPickAndGo) {
    action = 'pick_and_go';
  } else if (wantsOffTheTop || (req.phaseNumber === 1 && isFormationLineout(req.formation) && !wantsCorner)) {
    action = 'off_the_top';
  } else if (wantsCorner) {
    action = 'around_corner';
  } else if (wantsTipOn) {
    action = 'tip_on';
  } else if (wantsWide) {
    action = 'wide_miss';
  } else if (wantsShort) {
    action = 'short_unders';
  } else if (wantsVacuum) {
    action = 'crash_vacuum';
  } else if (req.phaseNumber === 1 && isFormationScrum(req.formation)) {
    action = 'wide_miss';
  } else {
    action = 'crash_vacuum';
  }

  // Pick decoy for pull-back if coach wrote "behind 13"
  let decoyJersey: number | null = shortRunners[0] ?? null;
  const behindMatch = norm.match(/\bbehind\s+([1-9]|1[0-5])\b/i);
  if (behindMatch) {
    decoyJersey = Number(behindMatch[1]);
  }

  const lastPair = passPairs[passPairs.length - 1];
  const explicitPasser = passPairs[0]?.from ?? prevCarrierJersey;
  const receiverJersey = lastPair?.to ?? null;

  return {
    action,
    mentionedJerseys,
    cleaners,
    wrapForwards,
    shortRunners,
    passPairs,
    decoyJersey,
    receiverJersey,
    explicitPasser,
    wantsRuck,
    wantsCorner,
    wantsVacuum,
    wantsOutside15,
    wantsBlind,
    wantsWide,
    wantsKick,
    wantsPullBack,
    wantsTipOn,
    wantsOffTheTop,
    wantsPickAndGo,
    wantsShort,
    wantsLineoutThrow,
  };
}

function getHomePlayers(players: PlayStepPlayer[]): PlayStepPlayer[] {
  const map = new Map<number, PlayStepPlayer>();
  for (const p of players) {
    if (p.team === 'home' && p.jersey >= 1 && p.jersey <= 15) {
      map.set(p.jersey, {
        id: `home-${p.jersey}`,
        team: 'home',
        jersey: p.jersey,
        x: clampPitchX(p.x),
        y: clampPitchY(p.y),
      });
    }
  }
  const out: PlayStepPlayer[] = [];
  for (let j = 1; j <= 15; j++) {
    out.push(map.get(j) ?? { id: `home-${j}`, team: 'home', jersey: j, x: 0.45, y: 0.5 });
  }
  return out;
}

function findPlayer(players: PlayStepPlayer[], jersey: number): PlayStepPlayer {
  return players.find((p) => p.jersey === jersey) ?? {
    id: `home-${jersey}`,
    team: 'home',
    jersey,
    x: 0.45,
    y: 0.5,
  };
}

function setPlayerPos(
  players: PlayStepPlayer[],
  jersey: number,
  x: number,
  y: number,
  pathStyle?: 'corner',
): void {
  const idx = players.findIndex((p) => p.jersey === jersey);
  if (idx === -1) return;
  const next: PlayStepPlayer = {
    id: `home-${jersey}`,
    team: 'home',
    jersey,
    x: clampPitchX(x),
    y: clampPitchY(y),
  };
  if (pathStyle === 'corner') {
    next.pathStyle = 'corner';
  }
  players[idx] = next;
}

function ballOnJersey(players: PlayStepPlayer[], jersey: number): PlayStepBall {
  const p = findPlayer(players, jersey);
  return {
    x: clampPitchX(p.x + 0.015),
    y: clampPitchY(p.y + 0.007),
    carrierId: `home-${jersey}`,
  };
}

/**
 * Ensures non-ruck players don't stack directly on top of one another while keeping
 * locked players and tight cleaners fixed.
 */
function separateOverlappingPlayers(
  players: PlayStepPlayer[],
  locked: Set<number>,
  ruckRef: { x: number; y: number },
  minSpacing = 0.042,
): void {
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i];
        const b = players[j];
        const aNearRuck = Math.hypot(a.x - ruckRef.x, a.y - ruckRef.y) < 0.042;
        const bNearRuck = Math.hypot(b.x - ruckRef.x, b.y - ruckRef.y) < 0.042;
        if (aNearRuck && bNearRuck) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= minSpacing) continue;

        const push = (minSpacing - dist) * 0.55;
        const nx = dist > 0.001 ? dx / dist : 0;
        const ny = dist > 0.001 ? dy / dist : 1;

        if (!locked.has(a.jersey) && !aNearRuck) {
          a.x = clampPitchX(a.x - nx * push * 0.5);
          a.y = clampPitchY(a.y - ny * push);
        }
        if (!locked.has(b.jersey) && !bNearRuck) {
          b.x = clampPitchX(b.x + nx * push * 0.5);
          b.y = clampPitchY(b.y + ny * push);
        }
      }
    }
  }
}

/**
 * Positions all unmentioned/unlocked off-the-ball players into rugby-logical support:
 * - 2 nearest forwards clean/latch the breakdown
 * - #9 tracks behind the ruck ready to recycle
 * - Remaining forwards organize into the chosen attack shape (1-3-3-1 / 2-4-2 / Tight / Wide)
 * - #10 / #12 / #13 hold flat pivot & midfield spacing on the open side
 * - #11 / #14 / #15 run realistic width & backfield pendulum behind the ball
 */
export function applyOffBallRugbySupport(params: {
  basePlayers: PlayStepPlayer[];
  prevPlayers: PlayStepPlayer[];
  anchorX: number;
  anchorY: number;
  carrierJersey?: number | null;
  ballOnGround?: boolean;
  lockedJerseys: Set<number>;
  explicitCleaners?: number[];
  attackShape?: AttackShape;
  supportFocus?: SupportFocus;
}): PlayStepPlayer[] {
  const {
    anchorX,
    anchorY,
    carrierJersey = null,
    ballOnGround = true,
    lockedJerseys,
    explicitCleaners = [],
    attackShape = '1-3-3-1',
    supportFocus = 'fold_corner',
  } = params;

  const players = getHomePlayers(params.basePlayers);
  const prevHome = getHomePlayers(params.prevPlayers);

  // Open side points toward the wider half of the pitch
  const openDir: 1 | -1 = anchorY <= 0.52 ? 1 : -1;
  const blindDir: 1 | -1 = openDir === 1 ? -1 : 1;

  // Choose 2 cleaners (explicit first, then closest unlocked forwards)
  const cleanerSet = new Set<number>();
  for (const j of explicitCleaners) {
    if (j !== carrierJersey && j !== 9 && cleanerSet.size < 3) {
      cleanerSet.add(j);
    }
  }
  if (cleanerSet.size < 2) {
    const forwardCandidates = Array.from(FORWARD_JERSEYS)
      .filter((j) => j !== carrierJersey && !lockedJerseys.has(j) && !cleanerSet.has(j))
      .sort((a, b) => {
        const pa = findPlayer(prevHome, a);
        const pb = findPlayer(prevHome, b);
        const da = Math.hypot(pa.x - anchorX, pa.y - anchorY);
        const db = Math.hypot(pb.x - anchorX, pb.y - anchorY);
        return da - db;
      });
    for (const j of forwardCandidates) {
      if (cleanerSet.size >= 2) break;
      cleanerSet.add(j);
    }
  }

  let cleanerIdx = 0;
  for (const j of cleanerSet) {
    if (lockedJerseys.has(j)) continue;
    const side = cleanerIdx === 0 ? openDir : blindDir;
    const dx = cleanerIdx === 0 ? -0.012 : -0.018;
    const dy = side * (cleanerIdx < 2 ? 0.022 : 0.036);
    setPlayerPos(players, j, anchorX + dx, anchorY + dy);
    cleanerIdx++;
  }

  // #9 tracks directly behind the breakdown ready to clear quickly
  if (!lockedJerseys.has(9) && carrierJersey !== 9) {
    setPlayerPos(
      players,
      9,
      anchorX - (ballOnGround ? 0.036 : 0.042),
      anchorY + openDir * 0.008,
    );
  }

  // Remaining unlocked forwards form realistic pods according to AttackShape
  const podForwards = Array.from(FORWARD_JERSEYS).filter(
    (j) => j !== carrierJersey && !lockedJerseys.has(j) && !cleanerSet.has(j),
  );

  // Measure open-side available width from breakdown toward touchline
  const openEdgeY = openDir === 1 ? PITCH_BOUNDS.TOUCH_BOTTOM - 0.04 : PITCH_BOUNDS.TOUCH_TOP + 0.04;
  const openSpan = Math.abs(openEdgeY - anchorY);
  const blindEdgeY =
    blindDir === 1 ? PITCH_BOUNDS.TOUCH_BOTTOM - 0.05 : PITCH_BOUNDS.TOUCH_TOP + 0.05;
  const blindSpan = Math.abs(blindEdgeY - anchorY);

  const shapeSpacing =
    attackShape === 'tight_pods'
      ? { podGap: 0.052, depthStep: -0.036, wideEdge: 0.62 }
      : attackShape === '2-4-2'
        ? { podGap: 0.068, depthStep: -0.042, wideEdge: 0.78 }
        : attackShape === 'wide_strike'
          ? { podGap: 0.075, depthStep: -0.046, wideEdge: 0.86 }
          : { podGap: 0.06, depthStep: -0.04, wideEdge: 0.74 }; // 1-3-3-1 default

  podForwards.forEach((j, idx) => {
    const prevP = findPlayer(prevHome, j);
    let targetX: number;
    let targetY: number;
    let useCorner = false;

    if (attackShape === 'wide_strike' && idx >= podForwards.length - 2) {
      // Wide-channel forwards holding opposite 15m/5m channels
      const onOpenEdge = idx === podForwards.length - 2;
      targetX = anchorX - 0.04;
      targetY = onOpenEdge
        ? anchorY + openDir * Math.min(openSpan, 0.36)
        : anchorY + blindDir * Math.min(blindSpan, 0.24);
    } else if (attackShape === '2-4-2' && idx >= 4) {
      // 2-man edge pods outside the 15m trams
      targetX = anchorX - 0.038;
      targetY =
        idx === 4
          ? anchorY + openDir * Math.min(openSpan, 0.34)
          : anchorY + blindDir * Math.min(blindSpan, 0.2);
    } else if (attackShape === '1-3-3-1' && idx === podForwards.length - 1 && openSpan > 0.28) {
      // 1 wide seagull forward keeping the far touchline honest
      targetX = anchorX - 0.036;
      targetY = anchorY + openDir * Math.min(openSpan, 0.42);
    } else {
      // Main folding/reload pod on the open side
      const rank = idx % 3;
      const isSecondPod = idx >= 3;
      const lateralOffset = (isSecondPod ? 0.21 : 0.085) + rank * shapeSpacing.podGap;
      targetX = anchorX + shapeSpacing.depthStep - rank * 0.014 - (isSecondPod ? 0.018 : 0);
      targetY = anchorY + openDir * Math.min(openSpan * shapeSpacing.wideEdge, lateralOffset);

      if (
        supportFocus === 'fold_corner' &&
        Math.abs(targetY - prevP.y) >= 0.065 &&
        (prevP.y - anchorY) * openDir < 0.04
      ) {
        useCorner = true;
      }
    }

    setPlayerPos(players, j, targetX, targetY, useCorner ? 'corner' : undefined);
  });

  // Pivot & Midfield Backs (#10, #12, #13) staggered on the open side
  const widthBoost =
    supportFocus === 'hold_width' || attackShape === 'wide_strike' ? 1.18 : 1.0;

  if (!lockedJerseys.has(10) && carrierJersey !== 10 && !cleanerSet.has(10)) {
    setPlayerPos(
      players,
      10,
      anchorX - 0.062,
      anchorY + openDir * Math.min(openSpan, 0.145 * widthBoost),
    );
  }
  if (!lockedJerseys.has(12) && carrierJersey !== 12 && !cleanerSet.has(12)) {
    setPlayerPos(
      players,
      12,
      anchorX - 0.072,
      anchorY + openDir * Math.min(openSpan, 0.255 * widthBoost),
    );
  }
  if (!lockedJerseys.has(13) && carrierJersey !== 13 && !cleanerSet.has(13)) {
    setPlayerPos(
      players,
      13,
      anchorX - 0.082,
      anchorY + openDir * Math.min(openSpan, 0.365 * widthBoost),
    );
  }

  // Back three pendulum (#11, #14, #15)
  const blindWing = blindDir === -1 ? 11 : 14;
  const openWing = blindWing === 11 ? 14 : 11;
  const pendulumShift = supportFocus === 'pendulum_cover' ? 0.045 : 0;

  if (!lockedJerseys.has(blindWing) && carrierJersey !== blindWing && !cleanerSet.has(blindWing)) {
    const wy =
      supportFocus === 'hold_width'
        ? blindEdgeY
        : blindSpan > 0.12
          ? anchorY + blindDir * Math.min(blindSpan, 0.19)
          : blindEdgeY;
    setPlayerPos(players, blindWing, anchorX - 0.09 - pendulumShift, wy);
  }
  if (!lockedJerseys.has(openWing) && carrierJersey !== openWing && !cleanerSet.has(openWing)) {
    setPlayerPos(
      players,
      openWing,
      anchorX - 0.078 - pendulumShift * 0.4,
      openEdgeY,
    );
  }
  if (!lockedJerseys.has(15) && carrierJersey !== 15 && !cleanerSet.has(15)) {
    // Fullback slides behind the ball (pendulum) ready to cover kick space or join the line
    const fbY =
      supportFocus === 'pendulum_cover'
        ? anchorY + openDir * 0.06
        : anchorY + openDir * Math.min(openSpan * 0.45, 0.16);
    setPlayerPos(players, 15, anchorX - 0.145 - pendulumShift * 0.6, fbY);
  }

  separateOverlappingPlayers(players, lockedJerseys, { x: anchorX, y: anchorY });
  return players;
}

/**
 * One-tap helper for the Play Designer canvas: snaps all non-ball-carrier teammates
 * into realistic rugby support around the current ball position.
 */
export function syncSupportForStep(params: {
  step: PlayStep;
  attackShape?: AttackShape;
  supportFocus?: SupportFocus;
}): PlayStep {
  const { step, attackShape = '1-3-3-1', supportFocus = 'fold_corner' } = params;
  const carrierId = step.ball.carrierId;
  const carrierPlayer = carrierId ? step.players.find((p) => p.id === carrierId) : null;
  const carrierJersey =
    carrierPlayer && carrierPlayer.team === 'home' ? carrierPlayer.jersey : null;

  const anchorX = carrierPlayer ? carrierPlayer.x : step.ball.x;
  const anchorY = carrierPlayer ? carrierPlayer.y : step.ball.y;

  const locked = new Set<number>();
  if (carrierJersey) locked.add(carrierJersey);

  const syncedHome = applyOffBallRugbySupport({
    basePlayers: step.players,
    prevPlayers: step.players,
    anchorX,
    anchorY,
    carrierJersey,
    ballOnGround: !carrierId,
    lockedJerseys: locked,
    attackShape,
    supportFocus,
  });

  const awayPlayers = step.players
    .filter((p) => p.team === 'away')
    .map((p) => ({ ...p }));

  return {
    ...step,
    players: [...syncedHome, ...awayPlayers],
    ball: carrierJersey ? ballOnJersey(syncedHome, carrierJersey) : { ...step.ball },
  };
}

function makeArrow(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: '#FACC15' | '#62A9F1' | '#FFFFFF',
): TelestratorDrawing {
  return {
    id,
    kind: 'arrow',
    x1: clampPitchX(x1),
    y1: clampPitchY(y1),
    x2: clampPitchX(x2),
    y2: clampPitchY(y2),
    color,
  };
}

function pickLineoutJumper(req: LocalPhaseRequest, prevHome: PlayStepPlayer[], intent: ParsedIntent): number {
  const mentionedForward = intent.mentionedJerseys.find(
    (j) => FORWARD_JERSEYS.has(j) && j !== 2 && !intent.cleaners.includes(j),
  );
  if (mentionedForward) return mentionedForward;
  if (req.lineoutOrder && req.lineoutOrder.length > 0) {
    return req.lineoutOrder[req.lineoutOrder.length - 1];
  }
  // Otherwise pick the deepest lineout forward near the mark
  const lineoutY = prevHome.find((p) => p.jersey === 2)?.y ?? 0.055;
  const sorted = [4, 5, 6, 7, 8].sort((a, b) => {
    const ya = Math.abs(findPlayer(prevHome, a).y - lineoutY);
    const yb = Math.abs(findPlayer(prevHome, b).y - lineoutY);
    return yb - ya;
  });
  return sorted[0] ?? 7;
}

/**
 * Generates a realistic, multi-beat rugby phase locally with zero AI calls.
 * Enforces flat/backward passes, +10m carries off #9/#10, arc-then-straight corner wraps,
 * coordinated breakdown cleaners, pod folding, and backfield pendulum movement.
 */
export function generateLocalRugbyPhase(req: LocalPhaseRequest): LocalPhaseResponse {
  const baseTs = Date.now();
  const attackShape: AttackShape = req.attackShape ?? '1-3-3-1';
  const supportFocus: SupportFocus = req.supportFocus ?? 'fold_corner';
  const prevHome = getHomePlayers(req.previousStep.players);

  const prevCarrierId = req.previousStep.ball.carrierId;
  const prevCarrierJersey =
    prevCarrierId && prevCarrierId.startsWith('home-')
      ? Number(prevCarrierId.replace('home-', ''))
      : null;

  const intent = parseCoachPhaseText(req, prevCarrierJersey);
  const corrections: string[] = [];
  const steps: PlayStep[] = [];

  // Track static-locked jerseys when coach explicitly turns off Auto-Fill in By Player mode
  const staticLockedJerseys = new Set<number>();
  if (!req.autoFillUnmentioned && req.mode === 'players') {
    for (let j = 1; j <= 15; j++) {
      const note = req.playerInstructions?.[String(j)];
      if (!note || note.trim().length === 0) {
        staticLockedJerseys.add(j);
      }
    }
  }
  const lockedPlayerIds = new Set(Array.from(staticLockedJerseys, (j) => `home-${j}`));

  const startX = clampPitchX(req.previousStep.ball.x);
  const startY = clampPitchY(req.previousStep.ball.y);
  const openDir: 1 | -1 = startY <= 0.52 ? 1 : -1;
  const blindDir: 1 | -1 = openDir === 1 ? -1 : 1;

  let rolling = prevHome.map((p) => ({ ...p }));
  let lastPassFromJersey: number | null = null;
  let lastPassToId: string | null = null;

  const prevTransfer = req.previousStep.ballTransfer;
  if (
    prevTransfer?.kind === 'pass' &&
    prevTransfer.fromPlayerId &&
    prevTransfer.toPlayerId &&
    (prevTransfer.fromPlayerId === 'home-9' || prevTransfer.fromPlayerId === 'home-10')
  ) {
    lastPassFromJersey = prevTransfer.fromPlayerId === 'home-9' ? 9 : 10;
    lastPassToId = prevTransfer.toPlayerId;
  }

  const pushBeat = (opts: {
    label: string;
    durationSec: number;
    players: PlayStepPlayer[];
    ball: PlayStepBall;
    transfer: BallTransfer | null;
    ballOnGround: boolean;
    drawings?: TelestratorDrawing[];
    fromJersey?: number;
    toJersey?: number;
    enforceCarry?: boolean;
  }) => {
    let nextPlayers = opts.players.map((p) => ({ ...p }));
    let nextBall: PlayStepBall = { ...opts.ball };

    // Keep static-locked players fixed if auto-fill is disabled
    if (staticLockedJerseys.size > 0) {
      for (const j of staticLockedJerseys) {
        const orig = findPlayer(prevHome, j);
        const idx = nextPlayers.findIndex((p) => p.jersey === j);
        if (idx !== -1) nextPlayers[idx] = { ...orig };
      }
    }

    // Gold-standard Law Check: no forward passes
    const noFwd = enforceNoForwardPass({
      prevPlayers: rolling,
      nextPlayers,
      ballTransfer: opts.transfer,
      ball: nextBall,
    });
    nextPlayers = noFwd.players;
    nextBall = noFwd.ball;
    if (noFwd.correctionNote) corrections.push(noFwd.correctionNote);

    // Gold-standard Law Check: +10m carry gain after pass from #9 or #10
    const carrySubjectId =
      opts.transfer?.toPlayerId ?? opts.transfer?.fromPlayerId ?? nextBall.carrierId;
    if (
      opts.enforceCarry !== false &&
      opts.transfer?.kind === 'carry' &&
      lastPassToId &&
      carrySubjectId === lastPassToId &&
      (lastPassFromJersey === 9 || lastPassFromJersey === 10)
    ) {
      const gained = enforceTenMeterCarryGain({
        prevPlayers: rolling,
        nextPlayers,
        ballTransfer: opts.transfer,
        ball: nextBall,
        receivedFromJersey: lastPassFromJersey,
        ballOnGround: opts.ballOnGround,
        lockedPlayerIds,
      });
      nextPlayers = gained.players;
      nextBall = gained.ball;
      if (gained.correctionNote) corrections.push(gained.correctionNote);
      lastPassFromJersey = null;
      lastPassToId = null;
    } else if (
      opts.transfer?.kind === 'pass' &&
      (opts.fromJersey === 9 || opts.fromJersey === 10) &&
      opts.toJersey
    ) {
      lastPassFromJersey = opts.fromJersey;
      lastPassToId = `home-${opts.toJersey}`;
    } else if (opts.transfer && opts.transfer.kind !== 'carry' && opts.transfer.kind !== 'none') {
      lastPassFromJersey = null;
      lastPassToId = null;
    }

    steps.push({
      id: `local-p${req.phaseNumber}-b${steps.length + 1}-${baseTs}`,
      label: opts.label.slice(0, 76),
      durationSec: opts.durationSec,
      players: nextPlayers,
      ball: nextBall,
      ballTransfer: opts.transfer,
      drawings: opts.drawings ?? [],
    });

    rolling = nextPlayers;
  };

  const buildSupportFrame = (
    base: PlayStepPlayer[],
    anchorX: number,
    anchorY: number,
    carrierJersey: number | null,
    ballOnGround: boolean,
    explicitLocked: number[],
    cleaners?: number[],
  ): PlayStepPlayer[] => {
    if (!req.autoFillUnmentioned) {
      return base.map((p) => ({ ...p }));
    }
    const locked = new Set<number>([...staticLockedJerseys, ...explicitLocked]);
    return applyOffBallRugbySupport({
      basePlayers: base,
      prevPlayers: rolling,
      anchorX,
      anchorY,
      carrierJersey,
      ballOnGround,
      lockedJerseys: locked,
      explicitCleaners: cleaners ?? intent.cleaners,
      attackShape,
      supportFocus,
    });
  };

  const chooseCarrierFromPool = (candidates: number[], fallback: number): number => {
    for (const c of candidates) {
      if (intent.mentionedJerseys.includes(c) && !intent.cleaners.includes(c)) return c;
    }
    return fallback;
  };

  let rationale = '';

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 1: Lineout Off the Top -> #9 -> Carrier Carry (+10m) into Ruck
  // ──────────────────────────────────────────────────────────────────────────
  if (intent.action === 'off_the_top') {
    const jumper = pickLineoutJumper(req, prevHome, intent);
    const carrier =
      intent.passPairs.find((p) => p.from === 9)?.to ??
      chooseCarrierFromPool([6, 8, 12, 5, 4, 7], 6);

    const throwerPos = findPlayer(rolling, 2);
    const jumperPos = findPlayer(rolling, jumper);

    // Beat 1: Lineout throw (if starting on lineout)
    if (isFormationLineout(req.formation) && req.phaseNumber === 1) {
      const s1 = rolling.map((p) => ({ ...p }));
      setPlayerPos(s1, jumper, jumperPos.x, jumperPos.y + openDir * 0.004);
      setPlayerPos(s1, 9, jumperPos.x - 0.022, jumperPos.y + openDir * 0.04);
      pushBeat({
        label: `#2 throws to jumper #${jumper}`,
        durationSec: 1.0,
        players: s1,
        ball: ballOnJersey(s1, jumper),
        transfer: {
          kind: 'throw',
          fromPlayerId: 'home-2',
          toPlayerId: `home-${jumper}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z.throw,
        },
        ballOnGround: false,
        fromJersey: 2,
        toJersey: jumper,
        drawings: [makeArrow(`la-${baseTs}-1`, throwerPos.x, throwerPos.y, jumperPos.x, jumperPos.y, '#FACC15')],
      });
    }

    // Beat 2: Off the top to #9
    const jNow = findPlayer(rolling, jumper);
    const nineX = clampPitchX(jNow.x - 0.024);
    const nineY = clampPitchY(jNow.y + openDir * 0.14);
    const s2 = buildSupportFrame(rolling, nineX, nineY, 9, false, [jumper, 9, carrier]);
    setPlayerPos(s2, 9, nineX, nineY);
    const targetY = intent.wantsOutside15
      ? openDir === 1
        ? 0.30
        : 0.70
      : clampPitchY(nineY + openDir * 0.065);
    setPlayerPos(s2, carrier, nineX - 0.012, targetY);
    pushBeat({
      label: `#${jumper} taps off the top to #9`,
      durationSec: 0.9,
      players: s2,
      ball: ballOnJersey(s2, 9),
      transfer: {
        kind: 'pass',
        fromPlayerId: `home-${jumper}`,
        toPlayerId: 'home-9',
        peakZ: 0.18,
      },
      ballOnGround: false,
      fromJersey: jumper,
      toJersey: 9,
      drawings: [makeArrow(`la-${baseTs}-2`, jNow.x, jNow.y, nineX, nineY, '#FACC15')],
    });

    // Beat 3: #9 passes flat to carrier
    const nNow = findPlayer(rolling, 9);
    const cCatchX = clampPitchX(nNow.x - 0.012);
    const cCatchY = intent.wantsOutside15
      ? openDir === 1
        ? 0.30
        : 0.70
      : clampPitchY(nNow.y + openDir * 0.075);
    const s3 = buildSupportFrame(rolling, cCatchX, cCatchY, carrier, false, [9, carrier]);
    setPlayerPos(s3, carrier, cCatchX, cCatchY);
    pushBeat({
      label: `#9 plays #${carrier} flat into the vacuum`,
      durationSec: 0.9,
      players: s3,
      ball: ballOnJersey(s3, carrier),
      transfer: {
        kind: 'pass',
        fromPlayerId: 'home-9',
        toPlayerId: `home-${carrier}`,
        peakZ: 0.2,
      },
      ballOnGround: false,
      fromJersey: 9,
      toJersey: carrier,
      drawings: [makeArrow(`la-${baseTs}-3`, nNow.x, nNow.y, cCatchX, cCatchY, '#FACC15')],
    });

    // Beat 4: +10m carry into ruck with cleaners & off-the-ball reload
    const ruckX = clampPitchX(Math.min(PITCH_BOUNDS.TRY_RIGHT, cCatchX + TEN_METERS_X));
    const ruckY = cCatchY;
    const s4 = buildSupportFrame(rolling, ruckX, ruckY, carrier, true, [carrier]);
    setPlayerPos(s4, carrier, ruckX, ruckY);
    pushBeat({
      label: `#${carrier} drives +10m; support clears ruck`,
      durationSec: 1.0,
      players: s4,
      ball: { x: clampPitchX(ruckX - 0.006), y: ruckY, carrierId: null },
      transfer: {
        kind: 'carry',
        fromPlayerId: `home-${carrier}`,
        toPlayerId: `home-${carrier}`,
        peakZ: 0,
      },
      ballOnGround: true,
      drawings: [makeArrow(`la-${baseTs}-4`, cCatchX, cCatchY, ruckX, ruckY, '#62A9F1')],
    });

    rationale = `Lineout off the top from #${jumper} to #9, flat strike pass to #${carrier}, then a +10m carry with automatic cleaners, #9 tracking, and ${attackShape} support.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 2: Forwards Around the Corner (arc-then-straight wrap + +10m carry)
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'around_corner') {
    const podCandidates =
      intent.wrapForwards.length > 0
        ? intent.wrapForwards.slice(0, 3)
        : [5, 4, 3].filter((j) => !intent.cleaners.includes(j));
    const carrier =
      intent.passPairs.find((p) => p.from === 9)?.to ??
      podCandidates[0] ??
      5;
    const orderedPod = [carrier, ...podCandidates.filter((j) => j !== carrier)].slice(0, 3);
    while (orderedPod.length < 3) {
      const nextFwd = [4, 5, 3, 6, 7, 8, 1].find(
        (j) => !orderedPod.includes(j) && !intent.cleaners.includes(j),
      );
      if (!nextFwd) break;
      orderedPod.push(nextFwd);
    }

    const ruckBaseX = startX;
    const ruckBaseY = startY;
    const nineX = clampPitchX(ruckBaseX - 0.032);
    const nineY = clampPitchY(ruckBaseY + openDir * 0.008);
    const catchX = clampPitchX(nineX - 0.012);
    const catchY = clampPitchY(ruckBaseY + openDir * 0.145);

    // Beat 1: Pod arcs around the corner, #9 recycles ball
    const s1 = buildSupportFrame(rolling, ruckBaseX, ruckBaseY, 9, false, [9, ...orderedPod]);
    setPlayerPos(s1, 9, nineX, nineY);
    orderedPod.forEach((j, idx) => {
      const py = clampPitchY(catchY + openDir * idx * 0.055);
      const px = clampPitchX(catchX - idx * 0.015);
      setPlayerPos(s1, j, px, py, 'corner');
    });

    pushBeat({
      label: `#${orderedPod.join('/#')} wrap around the corner off #9`,
      durationSec: 1.2,
      players: s1,
      ball: ballOnJersey(s1, 9),
      transfer: {
        kind: 'ruck_recycle',
        fromPlayerId: null,
        toPlayerId: 'home-9',
        peakZ: DEFAULT_TRANSFER_PEAK_Z.ruck_recycle,
      },
      ballOnGround: false,
      toJersey: 9,
      drawings: [makeArrow(`la-${baseTs}-1`, nineX, nineY, catchX, catchY, '#FACC15')],
    });

    // Beat 2: #9 passes flat to lead wrapping forward
    const s2 = buildSupportFrame(rolling, catchX, catchY, carrier, false, [9, ...orderedPod]);
    orderedPod.forEach((j, idx) => {
      setPlayerPos(
        s2,
        j,
        clampPitchX(catchX - idx * 0.012),
        clampPitchY(catchY + openDir * idx * 0.055),
      );
    });
    pushBeat({
      label: `#9 plays #${carrier} flat on the corner`,
      durationSec: 0.85,
      players: s2,
      ball: ballOnJersey(s2, carrier),
      transfer: {
        kind: 'pass',
        fromPlayerId: 'home-9',
        toPlayerId: `home-${carrier}`,
        peakZ: 0.2,
      },
      ballOnGround: false,
      fromJersey: 9,
      toJersey: carrier,
      drawings: [makeArrow(`la-${baseTs}-2`, nineX, nineY, catchX, catchY, '#FACC15')],
    });

    // Beat 3: +10m carry straight across the gainline into the next ruck
    const newRuckX = clampPitchX(Math.min(PITCH_BOUNDS.TRY_RIGHT, catchX + TEN_METERS_X));
    const s3 = buildSupportFrame(
      rolling,
      newRuckX,
      catchY,
      carrier,
      true,
      [carrier, ...orderedPod.slice(1)],
      orderedPod.slice(1),
    );
    setPlayerPos(s3, carrier, newRuckX, catchY);
    orderedPod.slice(1).forEach((j, idx) => {
      setPlayerPos(
        s3,
        j,
        clampPitchX(newRuckX - 0.015),
        clampPitchY(catchY + (idx === 0 ? openDir : blindDir) * 0.022),
      );
    });

    pushBeat({
      label: `#${carrier} carries +10m into next ruck`,
      durationSec: 1.0,
      players: s3,
      ball: { x: clampPitchX(newRuckX - 0.006), y: catchY, carrierId: null },
      transfer: {
        kind: 'carry',
        fromPlayerId: `home-${carrier}`,
        toPlayerId: `home-${carrier}`,
        peakZ: 0,
      },
      ballOnGround: true,
      drawings: [makeArrow(`la-${baseTs}-3`, catchX, catchY, newRuckX, catchY, '#62A9F1')],
    });

    rationale = `Forward pod (#${orderedPod.join(', #')}) arcs around the corner and straightens square onto #9's flat pass, then #${carrier} carries +10m with tight pod latchers and ${supportFocus.replace('_', ' ')} off the ball.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 3: Pull-Back / Out-the-Back Decoy Screen
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'pull_back') {
    const passer = intent.passPairs[0]?.from ?? 10;
    const decoy =
      intent.decoyJersey ??
      intent.shortRunners[0] ??
      (passer === 9 ? 6 : 13);
    const receiver =
      intent.passPairs[intent.passPairs.length - 1]?.to ??
      (passer === 9 ? 10 : 15);

    const nineStart = findPlayer(rolling, 9);
    const pStartX = passer === 9 ? clampPitchX(startX - 0.032) : clampPitchX(startX - 0.055);
    const pStartY = passer === 9 ? startY : clampPitchY(startY + openDir * 0.14);

    // Beat 1: If #10 is the passer, #9 feeds #10 first
    if (passer !== 9) {
      const s1 = buildSupportFrame(rolling, pStartX, pStartY, passer, false, [9, passer, decoy, receiver]);
      setPlayerPos(s1, 9, clampPitchX(startX - 0.032), startY);
      setPlayerPos(s1, passer, pStartX, pStartY);
      setPlayerPos(s1, decoy, clampPitchX(pStartX + 0.012), clampPitchY(pStartY + openDir * 0.08));
      setPlayerPos(s1, receiver, clampPitchX(pStartX - 0.042), clampPitchY(pStartY + openDir * 0.15));
      pushBeat({
        label: `#9 fires flat to #${passer}; #${decoy} sets short line`,
        durationSec: 0.9,
        players: s1,
        ball: ballOnJersey(s1, passer),
        transfer: {
          kind: 'pass',
          fromPlayerId: 'home-9',
          toPlayerId: `home-${passer}`,
          peakZ: 0.2,
        },
        ballOnGround: false,
        fromJersey: 9,
        toJersey: passer,
        drawings: [makeArrow(`la-${baseTs}-1`, nineStart.x, nineStart.y, pStartX, pStartY, '#FACC15')],
      });
    }

    // Beat 2: Decoy cuts hard short; passer pulls ball out the back to trailing playmaker
    const pNow = findPlayer(rolling, passer);
    const decoyEndX = clampPitchX(pNow.x + 0.055);
    const decoyEndY = clampPitchY(pNow.y + openDir * 0.085);
    const recvX = clampPitchX(pNow.x - 0.025);
    const recvY = clampPitchY(pNow.y + openDir * 0.19);
    const s2 = buildSupportFrame(rolling, recvX, recvY, receiver, false, [passer, decoy, receiver]);
    setPlayerPos(s2, decoy, decoyEndX, decoyEndY);
    setPlayerPos(s2, receiver, recvX, recvY);
    pushBeat({
      label: `#${decoy} runs decoy; #${passer} pulls back to #${receiver}`,
      durationSec: 1.05,
      players: s2,
      ball: ballOnJersey(s2, receiver),
      transfer: {
        kind: 'pass',
        fromPlayerId: `home-${passer}`,
        toPlayerId: `home-${receiver}`,
        peakZ: 0.24,
      },
      ballOnGround: false,
      fromJersey: passer,
      toJersey: receiver,
      drawings: [
        makeArrow(`la-${baseTs}-2d`, pNow.x, pNow.y + openDir * 0.06, decoyEndX, decoyEndY, '#62A9F1'),
        makeArrow(`la-${baseTs}-2b`, pNow.x, pNow.y, recvX, recvY, '#FACC15'),
      ],
    });

    rationale = `#${decoy} fixes the front-line defender on a flat unders line while #${passer} pulls the ball slightly deeper to #${receiver} attacking the space outside.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 4: Blindside Sweep
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'blind_sweep') {
    const blindWing = blindDir === -1 ? 11 : 14;
    const carrier = intent.receiverJersey ?? blindWing;
    const sweepPlaymaker = chooseCarrierFromPool([10, 13, 15], 10);
    const shortRunner = intent.shortRunners[0] ?? 2;

    const nineX = clampPitchX(startX - 0.032);
    const nineY = clampPitchY(startY + blindDir * 0.02);
    const pmX = clampPitchX(nineX - 0.02);
    const pmY = clampPitchY(startY + blindDir * 0.11);
    const wingX = clampPitchX(pmX - 0.015);
    const wingY = clampPitchY(
      blindDir === -1 ? PITCH_BOUNDS.TOUCH_TOP + 0.04 : PITCH_BOUNDS.TOUCH_BOTTOM - 0.04,
    );

    const s1 = buildSupportFrame(rolling, pmX, pmY, sweepPlaymaker, false, [9, sweepPlaymaker, carrier, shortRunner]);
    setPlayerPos(s1, 9, nineX, nineY);
    setPlayerPos(s1, shortRunner, clampPitchX(nineX + 0.038), clampPitchY(startY + blindDir * 0.05));
    setPlayerPos(s1, sweepPlaymaker, pmX, pmY, 'corner');
    setPlayerPos(s1, carrier, wingX, wingY);
    pushBeat({
      label: `#${sweepPlaymaker} sweeps blind off #9; #${shortRunner} holds inside`,
      durationSec: 1.05,
      players: s1,
      ball: ballOnJersey(s1, sweepPlaymaker),
      transfer: {
        kind: 'pass',
        fromPlayerId: 'home-9',
        toPlayerId: `home-${sweepPlaymaker}`,
        peakZ: 0.22,
      },
      ballOnGround: false,
      fromJersey: 9,
      toJersey: sweepPlaymaker,
      drawings: [makeArrow(`la-${baseTs}-1`, nineX, nineY, pmX, pmY, '#FACC15')],
    });

    if (carrier !== sweepPlaymaker) {
      const s2 = buildSupportFrame(rolling, wingX, wingY, carrier, false, [sweepPlaymaker, carrier]);
      setPlayerPos(s2, carrier, clampPitchX(pmX - 0.012), wingY);
      pushBeat({
        label: `#${sweepPlaymaker} releases #${carrier} down the blind edge`,
        durationSec: 0.95,
        players: s2,
        ball: ballOnJersey(s2, carrier),
        transfer: {
          kind: 'pass',
          fromPlayerId: `home-${sweepPlaymaker}`,
          toPlayerId: `home-${carrier}`,
          peakZ: 0.22,
        },
        ballOnGround: false,
        fromJersey: sweepPlaymaker,
        toJersey: carrier,
        drawings: [makeArrow(`la-${baseTs}-2`, pmX, pmY, wingX, wingY, '#FACC15')],
      });
    }

    rationale = `#${sweepPlaymaker} arcs around onto the narrow side while #${shortRunner} holds the fringe defender, creating space for #${carrier} on the touchline.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 5: Short / Unders Line Cut-Back
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'short_unders') {
    const passer = intent.passPairs[0]?.from ?? 10;
    const runner =
      intent.passPairs[0]?.to ??
      intent.shortRunners[0] ??
      chooseCarrierFromPool([12, 6, 8, 5, 2], 12);

    const nineX = clampPitchX(startX - 0.032);
    const nineY = startY;
    const pX = passer === 9 ? nineX : clampPitchX(startX - 0.055);
    const pY = passer === 9 ? nineY : clampPitchY(startY + openDir * 0.13);
    const catchX = clampPitchX(pX - 0.01);
    const catchY = clampPitchY(pY + openDir * 0.065);

    if (passer !== 9) {
      const s1 = buildSupportFrame(rolling, pX, pY, passer, false, [9, passer, runner]);
      setPlayerPos(s1, 9, nineX, nineY);
      setPlayerPos(s1, passer, pX, pY);
      setPlayerPos(s1, runner, clampPitchX(catchX - 0.02), clampPitchY(catchY + openDir * 0.05));
      pushBeat({
        label: `#9 clears fast to #${passer}`,
        durationSec: 0.85,
        players: s1,
        ball: ballOnJersey(s1, passer),
        transfer: {
          kind: 'pass',
          fromPlayerId: 'home-9',
          toPlayerId: `home-${passer}`,
          peakZ: 0.18,
        },
        ballOnGround: false,
        fromJersey: 9,
        toJersey: passer,
      });
    }

    const s2 = buildSupportFrame(rolling, catchX, catchY, runner, false, [passer, runner]);
    setPlayerPos(s2, runner, catchX, catchY);
    pushBeat({
      label: `#${passer} pops short inside to #${runner}`,
      durationSec: 0.9,
      players: s2,
      ball: ballOnJersey(s2, runner),
      transfer: {
        kind: 'pass',
        fromPlayerId: `home-${passer}`,
        toPlayerId: `home-${runner}`,
        peakZ: 0.18,
      },
      ballOnGround: false,
      fromJersey: passer,
      toJersey: runner,
      drawings: [makeArrow(`la-${baseTs}-2`, pX, pY, catchX, catchY, '#FACC15')],
    });

    const ruckX = clampPitchX(Math.min(PITCH_BOUNDS.TRY_RIGHT, catchX + TEN_METERS_X));
    const ruckY = clampPitchY(catchY - openDir * 0.02);
    const s3 = buildSupportFrame(rolling, ruckX, ruckY, runner, true, [runner]);
    setPlayerPos(s3, runner, ruckX, ruckY);
    pushBeat({
      label: `#${runner} hits short line +10m into ruck`,
      durationSec: 0.95,
      players: s3,
      ball: { x: clampPitchX(ruckX - 0.006), y: ruckY, carrierId: null },
      transfer: {
        kind: 'carry',
        fromPlayerId: `home-${runner}`,
        toPlayerId: `home-${runner}`,
        peakZ: 0,
      },
      ballOnGround: true,
      drawings: [makeArrow(`la-${baseTs}-3`, catchX, catchY, ruckX, ruckY, '#62A9F1')],
    });

    rationale = `#${runner} angles sharply back inside off #${passer}'s flat pass to dent the inside shoulder, gaining +10m with tight support clearing the breakdown.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 6: Tip-On Pod Pass at the Gainline
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'tip_on') {
    const first = intent.passPairs[0]?.to ?? chooseCarrierFromPool([4, 5, 6, 8], 5);
    const second =
      intent.passPairs[1]?.to ??
      intent.mentionedJerseys.find((j) => j !== 9 && j !== first && FORWARD_JERSEYS.has(j)) ??
      (first === 5 ? 4 : 5);

    const nineX = clampPitchX(startX - 0.032);
    const fCatchX = clampPitchX(nineX - 0.012);
    const fCatchY = clampPitchY(startY + openDir * 0.095);
    const sCatchX = clampPitchX(fCatchX - 0.014);
    const sCatchY = clampPitchY(fCatchY + openDir * 0.065);

    const s1 = buildSupportFrame(rolling, fCatchX, fCatchY, first, false, [9, first, second]);
    setPlayerPos(s1, 9, nineX, startY);
    setPlayerPos(s1, first, fCatchX, fCatchY);
    setPlayerPos(s1, second, clampPitchX(sCatchX - 0.015), sCatchY);
    pushBeat({
      label: `#9 plays #${first}; #${second} tracks outside hip`,
      durationSec: 0.85,
      players: s1,
      ball: ballOnJersey(s1, first),
      transfer: {
        kind: 'pass',
        fromPlayerId: 'home-9',
        toPlayerId: `home-${first}`,
        peakZ: 0.18,
      },
      ballOnGround: false,
      fromJersey: 9,
      toJersey: first,
    });

    const s2 = buildSupportFrame(rolling, sCatchX, sCatchY, second, false, [first, second]);
    setPlayerPos(s2, first, clampPitchX(fCatchX + 0.025), fCatchY);
    setPlayerPos(s2, second, sCatchX, sCatchY);
    pushBeat({
      label: `#${first} tips flat on gainline to #${second}`,
      durationSec: 0.85,
      players: s2,
      ball: ballOnJersey(s2, second),
      transfer: {
        kind: 'pass',
        fromPlayerId: `home-${first}`,
        toPlayerId: `home-${second}`,
        peakZ: 0.16,
      },
      ballOnGround: false,
      fromJersey: first,
      toJersey: second,
      drawings: [makeArrow(`la-${baseTs}-2`, fCatchX, fCatchY, sCatchX, sCatchY, '#FACC15')],
    });

    const ruckX = clampPitchX(Math.min(PITCH_BOUNDS.TRY_RIGHT, sCatchX + TEN_METERS_X));
    const s3 = buildSupportFrame(rolling, ruckX, sCatchY, second, true, [second]);
    setPlayerPos(s3, second, ruckX, sCatchY);
    pushBeat({
      label: `#${second} carries through space into ruck`,
      durationSec: 0.95,
      players: s3,
      ball: { x: clampPitchX(ruckX - 0.006), y: sCatchY, carrierId: null },
      transfer: {
        kind: 'carry',
        fromPlayerId: `home-${second}`,
        toPlayerId: `home-${second}`,
        peakZ: 0,
      },
      ballOnGround: true,
      drawings: [makeArrow(`la-${baseTs}-3`, sCatchX, sCatchY, ruckX, sCatchY, '#62A9F1')],
    });

    rationale = `#${first} holds the first defender and tips flat to #${second} attacking the soft shoulder, with pod support reloading around the breakdown.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 7: Wide Shift / Miss Pass
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'wide_miss') {
    const openWing = openDir === 1 ? 14 : 11;
    const finalTarget =
      intent.receiverJersey ??
      chooseCarrierFromPool([13, 14, 11, 15], openWing);

    const nineX = clampPitchX(startX - 0.032);
    const tenX = clampPitchX(startX - 0.052);
    const tenY = clampPitchY(startY + openDir * 0.14);
    const targetX = clampPitchX(tenX - 0.018);
    const targetY =
      finalTarget === openWing
        ? openDir === 1
          ? PITCH_BOUNDS.TOUCH_BOTTOM - 0.07
          : PITCH_BOUNDS.TOUCH_TOP + 0.07
        : clampPitchY(tenY + openDir * 0.19);

    const s1 = buildSupportFrame(rolling, tenX, tenY, 10, false, [9, 10, finalTarget]);
    setPlayerPos(s1, 9, nineX, startY);
    setPlayerPos(s1, 10, tenX, tenY);
    pushBeat({
      label: `#9 spins wide to #10 pivoting flat`,
      durationSec: 0.9,
      players: s1,
      ball: ballOnJersey(s1, 10),
      transfer: {
        kind: 'pass',
        fromPlayerId: 'home-9',
        toPlayerId: 'home-10',
        peakZ: 0.22,
      },
      ballOnGround: false,
      fromJersey: 9,
      toJersey: 10,
      drawings: [makeArrow(`la-${baseTs}-1`, nineX, startY, tenX, tenY, '#FACC15')],
    });

    if (finalTarget !== 10) {
      const s2 = buildSupportFrame(rolling, targetX, targetY, finalTarget, false, [10, finalTarget]);
      setPlayerPos(s2, finalTarget, targetX, targetY);
      pushBeat({
        label: `#10 misses across to #${finalTarget} in wide space`,
        durationSec: 1.0,
        players: s2,
        ball: ballOnJersey(s2, finalTarget),
        transfer: {
          kind: 'pass',
          fromPlayerId: 'home-10',
          toPlayerId: `home-${finalTarget}`,
          peakZ: 0.26,
        },
        ballOnGround: false,
        fromJersey: 10,
        toJersey: finalTarget,
        drawings: [makeArrow(`la-${baseTs}-2`, tenX, tenY, targetX, targetY, '#FACC15')],
      });
    }

    rationale = `Fast distribution from #9 through #10 to release #${finalTarget} into the wide channel while the remaining backs hold depth and spacing.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 8: Pick and Go (Close-Range Drive)
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'pick_and_go') {
    const carrier = chooseCarrierFromPool([1, 2, 3, 4, 5, 6, 7, 8], 8);
    const driveX = clampPitchX(Math.min(PITCH_BOUNDS.TRY_RIGHT, startX + TEN_METERS_X * 0.85));
    const driveY = clampPitchY(startY + openDir * 0.015);
    const s1 = buildSupportFrame(rolling, driveX, driveY, carrier, true, [carrier]);
    setPlayerPos(s1, carrier, driveX, driveY);
    pushBeat({
      label: `#${carrier} picks & drives tight; latchers follow`,
      durationSec: 1.0,
      players: s1,
      ball: { x: clampPitchX(driveX - 0.006), y: driveY, carrierId: null },
      transfer: {
        kind: 'carry',
        fromPlayerId: `home-${carrier}`,
        toPlayerId: `home-${carrier}`,
        peakZ: 0,
      },
      ballOnGround: true,
      drawings: [makeArrow(`la-${baseTs}-1`, startX, startY, driveX, driveY, '#62A9F1')],
    });
    rationale = `Tight fringe drive by #${carrier} with automatic latchers/cleaners staying glued on the breakdown and #9 reloading behind.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 9: Kick & Chase
  // ──────────────────────────────────────────────────────────────────────────
  else if (intent.action === 'kick_chase') {
    const kicker = chooseCarrierFromPool([9, 10, 15], 9);
    const landX = clampPitchX(Math.min(PITCH_BOUNDS.TRY_RIGHT - 0.02, startX + 0.22));
    const landY = clampPitchY(startY + openDir * 0.14);
    const chaser = kicker === 9 ? (openDir === 1 ? 14 : 11) : 13;

    const s1 = buildSupportFrame(rolling, startX, startY, kicker, false, [kicker, chaser]);
    setPlayerPos(s1, chaser, clampPitchX(landX - 0.04), landY);
    for (const j of [11, 12, 13, 14]) {
      if (j === chaser || j === kicker || staticLockedJerseys.has(j)) continue;
      const p = findPlayer(s1, j);
      setPlayerPos(s1, j, clampPitchX(p.x + 0.09), p.y);
    }
    pushBeat({
      label: `#${kicker} kicks into space; #${chaser} leads chase line`,
      durationSec: 1.3,
      players: s1,
      ball: { x: landX, y: landY, carrierId: null },
      transfer: {
        kind: 'kick',
        fromPlayerId: `home-${kicker}`,
        toPlayerId: null,
        peakZ: DEFAULT_TRANSFER_PEAK_Z.kick,
      },
      ballOnGround: true,
      drawings: [makeArrow(`la-${baseTs}-1`, findPlayer(s1, kicker).x, findPlayer(s1, kicker).y, landX, landY, '#FFFFFF')],
    });
    rationale = `#${kicker} kicks tactically into the backfield space while outside backs push forward as a connected chase wall.`;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // SCENARIO 10: Default Crash / Vacuum Carry off #9 or #10 into Ruck
  // ──────────────────────────────────────────────────────────────────────────
  else {
    const passer = intent.passPairs[0]?.from ?? 9;
    const carrier =
      intent.passPairs[0]?.to ??
      chooseCarrierFromPool([6, 8, 5, 4, 12, 1, 3], 6);

    const pX = clampPitchX(startX - (passer === 9 ? 0.032 : 0.05));
    const pY = passer === 9 ? startY : clampPitchY(startY + openDir * 0.12);
    const catchX = clampPitchX(pX - 0.012);
    const catchY = intent.wantsOutside15
      ? openDir === 1
        ? 0.30
        : 0.70
      : clampPitchY(pY + openDir * 0.085);

    const s1 = buildSupportFrame(rolling, catchX, catchY, carrier, false, [passer, carrier]);
    setPlayerPos(s1, passer, pX, pY);
    setPlayerPos(s1, carrier, catchX, catchY);
    pushBeat({
      label: `#${passer} plays #${carrier} flat into the vacuum`,
      durationSec: 0.9,
      players: s1,
      ball: ballOnJersey(s1, carrier),
      transfer: {
        kind: 'pass',
        fromPlayerId: `home-${passer}`,
        toPlayerId: `home-${carrier}`,
        peakZ: 0.2,
      },
      ballOnGround: false,
      fromJersey: passer,
      toJersey: carrier,
      drawings: [makeArrow(`la-${baseTs}-1`, pX, pY, catchX, catchY, '#FACC15')],
    });

    const ruckX = clampPitchX(Math.min(PITCH_BOUNDS.TRY_RIGHT, catchX + TEN_METERS_X));
    const s2 = buildSupportFrame(rolling, ruckX, catchY, carrier, true, [carrier]);
    setPlayerPos(s2, carrier, ruckX, catchY);
    pushBeat({
      label: `#${carrier} carries +10m; cleaners secure ruck`,
      durationSec: 1.0,
      players: s2,
      ball: { x: clampPitchX(ruckX - 0.006), y: catchY, carrierId: null },
      transfer: {
        kind: 'carry',
        fromPlayerId: `home-${carrier}`,
        toPlayerId: `home-${carrier}`,
        peakZ: 0,
      },
      ballOnGround: true,
      drawings: [makeArrow(`la-${baseTs}-2`, catchX, catchY, ruckX, catchY, '#62A9F1')],
    });

    rationale = `#${passer} releases #${carrier} flat into contact (+10m carry), nearest forwards clean/latch the breakdown, and remaining players organize into ${attackShape} (${supportFocus.replace('_', ' ')}).`;
  }

  return {
    steps,
    rationale,
    corrections,
  };
}
