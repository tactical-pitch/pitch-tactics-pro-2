import {
  clampPitchX,
  clampPitchY,
  DEFAULT_TRANSFER_PEAK_Z,
} from './plays';
import {
  PITCH_BOUNDS,
  type BallTransfer,
  type PlayStep,
  type PlayStepBall,
  type PlayStepPlayer,
} from './types';

export interface ParsePhaseInstructionsInput {
  phaseNumber: number;
  description: string;
  playerInstructions?: Record<string, string>;
  prevStep: PlayStep;
  lineoutOrder?: number[];
}

export interface ParsePhaseInstructionsResult {
  steps: PlayStep[];
  movedJerseys: number[];
  transfers: Array<{ kind: BallTransfer['kind']; from: number | null; to: number | null }>;
  summary: string;
  warning: string | null;
}

const METER_TO_X = 0.008; // 100m field length ~= 0.80 normalized x
const METER_TO_Y = 0.0128; // 70m field width ~= 0.90 normalized y

const POSITION_AND_WORD_MAP: Array<[RegExp, string]> = [
  [/\bloose[\s-]?head(?:\s+prop)?\b/gi, '1'],
  [/\bhooker\b/gi, '2'],
  [/\btight[\s-]?head(?:\s+prop)?\b/gi, '3'],
  [/\bblind[\s-]?side(?:\s+flanker)?\b/gi, '6'],
  [/\bopen[\s-]?side(?:\s+flanker)?\b/gi, '7'],
  [/\bnumber\s*(?:8|eight)\b|\bno\.?\s*8\b|\beight[\s-]?man\b/gi, '8'],
  [/\bscrum[\s-]?half\b|\bhalf[\s-]?back\b/gi, '9'],
  [/\bfly[\s-]?half\b|\bfirst[\s-]?five\b|\bstand[\s-]?off\b|\bpivot\b/gi, '10'],
  [/\bleft\s*wing(?:er)?\b/gi, '11'],
  [/\binside\s*cent(?:er|re)\b/gi, '12'],
  [/\boutside\s*cent(?:er|re)\b/gi, '13'],
  [/\bright\s*wing(?:er)?\b/gi, '14'],
  [/\bfull[\s-]?back\b/gi, '15'],
  [/\bfifteen\b/gi, '15'],
  [/\bfourteen\b/gi, '14'],
  [/\bthirteen\b/gi, '13'],
  [/\btwelve\b/gi, '12'],
  [/\beleven\b/gi, '11'],
  [/\bten\b/gi, '10'],
  [/\bnine\b/gi, '9'],
  [/\beight\b/gi, '8'],
  [/\bseven\b/gi, '7'],
  [/\bsix\b/gi, '6'],
  [/\bfive\b/gi, '5'],
  [/\bfour\b/gi, '4'],
  [/\bthree\b/gi, '3'],
  [/\btwo\b/gi, '2'],
  [/\bone\b/gi, '1'],
];

const TRANSFER_VERB_RE =
  'passes?|plays?|gives?(?:\\s+it)?|fires?|spins?|pops?|tips?(?:\\s+on)?|offloads?|feeds?|hands?(?:\\s+it)?|sends?(?:\\s+it)?|flicks?|releases?|throws?|dumps?|slings?|switches?|miss(?:es)?|taps?(?:\\s+back)?';

function clonePlayers(players: PlayStepPlayer[]): PlayStepPlayer[] {
  return players.map((p) => ({
    id: p.id,
    team: p.team,
    jersey: p.jersey,
    x: p.x,
    y: p.y,
    ...(p.pathStyle ? { pathStyle: p.pathStyle } : {}),
  }));
}

function getHome(players: PlayStepPlayer[], jersey: number): PlayStepPlayer | undefined {
  return players.find((p) => p.team === 'home' && p.jersey === jersey);
}

function setHomePos(
  players: PlayStepPlayer[],
  jersey: number,
  x: number,
  y: number,
  pathStyle?: 'corner',
): void {
  const idx = players.findIndex((p) => p.team === 'home' && p.jersey === jersey);
  if (idx === -1) return;
  const next: PlayStepPlayer = {
    ...players[idx],
    x: clampPitchX(x),
    y: clampPitchY(y),
  };
  if (pathStyle === 'corner') {
    next.pathStyle = 'corner';
  } else {
    delete next.pathStyle;
  }
  players[idx] = next;
}

function ballOn(players: PlayStepPlayer[], jersey: number): PlayStepBall {
  const p = getHome(players, jersey);
  if (!p) return { x: 0.5, y: 0.5, carrierId: null };
  return {
    x: clampPitchX(p.x + 0.015),
    y: clampPitchY(p.y + 0.007),
    carrierId: p.id,
  };
}

function carrierJerseyOf(ball: PlayStepBall): number | null {
  if (!ball.carrierId || !ball.carrierId.startsWith('home-')) return null;
  const n = Number(ball.carrierId.replace('home-', ''));
  return n >= 1 && n <= 15 ? n : null;
}

function normalizeClause(
  raw: string,
  lineoutJumper: number | null,
): { text: string; meters: number[] } {
  const meters: number[] = [];
  let text = raw
    .replace(/\bphase\s+\d+\s*:?/gi, ' ')
    .replace(/\b(?:1st|2nd|3rd|\d+th)\b/gi, ' ')
    .replace(/#/g, ' ')
    .replace(/\b(\d{1,2})\s*(?:m|meters?|metres?)\b/gi, (_m, n) => {
      const idx = meters.length;
      meters.push(Number(n));
      return ` __M${idx}__ `;
    })
    .replace(/\boutside\s+(?:the\s+)?15\b/gi, ' __OUTSIDE15__ ')
    .replace(/\binside\s+(?:the\s+)?15\b/gi, ' __INSIDE15__ ')
    .replace(/\b(?:the\s+)?(?:22|twenty[\s-]?two)\b/gi, ' __LINE22__ ')
    .replace(/\b(?:the\s+)?(?:halfway|half[\s-]?way|50)\b/gi, ' __HALFWAY__ ');

  if (lineoutJumper) {
    text = text.replace(/\b(?:the\s+)?(?:back\s+)?jumper\b/gi, ` ${lineoutJumper} `);
  }

  for (const [pattern, replacement] of POSITION_AND_WORD_MAP) {
    text = text.replace(pattern, ` ${replacement} `);
  }

  text = text.replace(/\bno\.?\s*8\b/gi, ' 8 ');
  return { text: text.replace(/\s+/g, ' ').trim(), meters };
}

function extractMeters(clause: string, meterMap: number[]): number | null {
  const m = clause.match(/__M(\d+)__/);
  if (!m) return null;
  const val = meterMap[Number(m[1])];
  return Number.isFinite(val) && val > 0 ? Math.min(val, 60) : null;
}

function extractJerseys(text: string): number[] {
  const out: number[] = [];
  const clean = text.replace(/__[A-Z0-9]+__/g, ' ');
  const re = /\b([1-9]|1[0-5])\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 15 && !out.includes(n)) out.push(n);
  }
  return out;
}

function splitIntoClauses(rawText: string): string[] {
  if (!rawText.trim()) return [];
  const playerTokenSrc =
    '(?:#?\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|hooker|scrum[\\s-]?half|fly[\\s-]?half|full[\\s-]?back|loosehead|tighthead|left\\s+wing|right\\s+wing|inside\\s+cent(?:er|re)|outside\\s+cent(?:er|re)|number\\s*8)';
  const actionVerbSrc =
    '(?:passes?|plays?|gives?|fires?|spins?|pops?|tips?|offloads?|feeds?|hands?|sends?|flicks?|releases?|throws?|dumps?|slings?|switches?|loops?|runs?|carries?|crashes?|drives?|cuts?|steps?|moves?|shifts?|spreads?|drops?|pulls?|falls?|retreats?|cleans?|clears?|supports?|wraps?|folds?|comes?|sweeps?|kicks?|grubbers?|chips?|boxes?|scores?|holds?|stays?|gets?|receives?|takes?|catches?|picks?|taps?|reloads?)';
  const subjectOnlyListRe = new RegExp(
    `^\\s*${playerTokenSrc}(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*|\\s+)${playerTokenSrc})*\\s*$`,
    'i',
  );
  const splitAndRe = new RegExp(`\\s+\\band\\b\\s+(?=${playerTokenSrc}\\s+${actionVerbSrc}\\b)`, 'i');

  const sentences = rawText
    .replace(/\r?\n/g, '. ')
    .replace(/\b(?:and\s+then|then)\b/gi, '. ')
    .replace(/[;]+/g, '. ')
    .split(/[.!]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const rough: string[] = [];
  for (const sent of sentences) {
    const commaParts = sent
      .split(/,+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    let carrySubject = '';
    for (const cp of commaParts) {
      if (subjectOnlyListRe.test(cp)) {
        carrySubject = carrySubject ? `${carrySubject} ${cp}` : cp;
      } else {
        rough.push(carrySubject ? `${carrySubject} ${cp}` : cp);
        carrySubject = '';
      }
    }
    if (carrySubject) rough.push(carrySubject);
  }

  const finalClauses: string[] = [];
  for (const seg of rough) {
    const andPieces = seg.split(splitAndRe);
    const expanded: string[] = [];
    if (andPieces.length > 1) {
      let acc = andPieces[0].trim();
      for (let i = 1; i < andPieces.length; i++) {
        const piece = andPieces[i].trim();
        if (subjectOnlyListRe.test(acc)) {
          acc = `${acc} and ${piece}`;
        } else {
          if (acc) expanded.push(acc);
          acc = piece;
        }
      }
      if (acc) expanded.push(acc);
    } else {
      expanded.push(seg);
    }

    for (const piece of expanded) {
      const parts = piece
        .replace(
          /\b(\d{1,2})\s+(?=(?:[1-9]|1[0-5])\s+(?:passes?|plays?|gives?|fires?|spins?|pops?|tips?|offloads?|feeds?|hands?|sends?|flicks?|throws?|kicks?|runs?|carries?|crashes?|drives?|gets?|receives?|takes?|switches?|loops?)\b)/g,
          '$1. ',
        )
        .split(/\.\s*/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      finalClauses.push(...parts);
    }
  }
  return finalClauses;
}

function getOpenDir(anchorY: number): 1 | -1 {
  return anchorY <= 0.52 ? 1 : -1;
}

function isForwardLine(text: string): boolean {
  return /\b(forward|forwards|straight|ahead|attack|upfield|up\s+the\s+field|crash(?:es|ing)?|drive(?:s|ing)?|hit(?:s|ting)?\s+it\s+up|hit(?:s|ting)?\s+the\s+line|bust(?:s|ing)?|carry|carries|carrying|truck(?:s|ing)?|vacuum|pick(?:s|ing)?\s*(?:and|&|n)\s*go|charge(?:s|ing)?|burst(?:s|ing)?|break(?:s|ing)?|score(?:s|ing)?|try)\b/i.test(
    text,
  );
}

function isBackLine(text: string): boolean {
  return /\b(back|deep|deeper|backward|backwards|behind|drop(?:s|ping)?\s+back|fall(?:s|ing)?\s+back|retreat(?:s|ing)?|pull(?:s|ing)?\s+back|pocket)\b/i.test(
    text,
  );
}

function isLeftLine(text: string): boolean {
  return /\b(left|top(?:\s+touch(?:line)?)?|up(?:\s+the)?\s+touch)\b/i.test(text);
}

function isRightLine(text: string): boolean {
  return /\b(right|bottom(?:\s+touch(?:line)?)?|down(?:\s+the)?\s+touch)\b/i.test(text);
}

function isWideLine(text: string): boolean {
  return /\b(wide|wider|out\s+wide|spread(?:s|ing)?|shift(?:s|ing)?\s+wide|edge|touch[\s-]?line|outside\s+channel)\b/i.test(
    text,
  );
}

function isInsideLine(text: string): boolean {
  return /\b(inside|infield|narrow|tight|middle|cent(?:er|re)|cut(?:s|ting)?\s+in|cut[\s-]?back|unders?|short\s+line)\b/i.test(
    text,
  );
}

function isHoldLine(text: string): boolean {
  return /\b(holds?|stays?|stay\s+put|static|wait(?:s)?|anchor(?:s)?|doesn'?t\s+move|no\s+move)\b/i.test(
    text,
  );
}

function isCleanOrSupportLine(text: string): boolean {
  return /\b(cleans?|clear(?:s|ing)?\s*out|clear(?:s|ing)?|latch(?:es|ing)?|ruck(?:s)?|secures?|support(?:s|ing)?|protect(?:s|ing)?|seal(?:s|ing)?|over\s+the\s+ball|to\s+the\s+ball|to\s+the\s+ruck|into\s+(?:the\s+)?ruck|breakdown)\b/i.test(
    text,
  );
}

function isCornerWrapLine(text: string): boolean {
  return /\b((?:around|round)\s+(?:the\s+)?corner|wrap(?:s|ping)?|fold(?:s|ing)?|come(?:s|ing)?\s+around)\b/i.test(
    text,
  );
}

function isKickLine(text: string): boolean {
  return /\b(kicks?|kicking|box\s*kicks?|grubbers?|chips?|bombs?|up\s+and\s+under|cross[\s-]?field|punts?|clears?\s+deep|clearing\s+kick)\b/i.test(
    text,
  );
}

function isOffTheTopLine(text: string): boolean {
  return /\boff\s+the\s+top\b|\btap(?:s|ped)?\s+back\b/i.test(text);
}

function isVacuumLine(text: string): boolean {
  return /\bvacuum\b|\b__OUTSIDE15__\b|\btram\s*line\b/i.test(text);
}

function buildStepLabel(
  phaseNumber: number,
  clauseText: string,
  fallbackText: string,
): string {
  const clean = (clauseText || fallbackText).trim().replace(/\s+/g, ' ');
  if (!clean) return `Phase ${phaseNumber}`;
  return clean.length > 64 ? `${clean.slice(0, 61)}…` : clean;
}

/**
 * Computes the nearest 15m channel position relative to the closer touchline.
 * - "outside the 15" = slightly inside the touchline-to-15m tram (between 5m & 15m)
 * - "inside the 15"  = just infield of the 15m line toward the middle of the pitch
 */
function tram15Y(anchorY: number, outside: boolean): number {
  const nearTop = anchorY <= 0.5;
  if (nearTop) {
    return outside ? PITCH_BOUNDS.TRAM_TOP_15 + 0.045 : PITCH_BOUNDS.TRAM_TOP_15 - 0.04;
  }
  return outside ? PITCH_BOUNDS.TRAM_BOTTOM_15 - 0.045 : PITCH_BOUNDS.TRAM_BOTTOM_15 + 0.04;
}

/**
 * Rugby-aware manual phase flow engine (zero AI, zero preset tabs).
 * Inspired by Rugby Slate & SetPiece keyframe flow and World Rugby breakdown laws:
 * - Strict flat/backward passing (never draws illegal forward passes).
 * - Lineout throws travel straight down the 5m channel (no crooked throws).
 * - Real ruck & cleanout flow: pass in air (cleaners run early!) -> carry past gainline ->
 *   ball placed on ground -> named cleaners enter THROUGH THE GATE behind the ball ->
 *   #9 reloads behind the new ruck ready for the next phase.
 * - Supports classic terms: corner wraps, vacuum/15m channel, off the top, switch/scissors,
 *   loop, pull-back behind decoy, short/unders, pick-and-go, kicks.
 * - Leaves every unmentioned player untouched where the coach placed them.
 */
export function applyManualPhaseInstructions(
  input: ParsePhaseInstructionsInput,
): ParsePhaseInstructionsResult {
  const { phaseNumber, description, playerInstructions = {}, prevStep, lineoutOrder } = input;
  const trimmedDesc = description.trim();

  const lineoutJumper =
    lineoutOrder && lineoutOrder.length > 0 ? lineoutOrder[lineoutOrder.length - 1] : null;

  const clauseEntries: Array<{ raw: string; forcedJersey?: number }> = [];
  for (const raw of splitIntoClauses(trimmedDesc)) {
    clauseEntries.push({ raw });
  }
  for (const [k, rawVal] of Object.entries(playerInstructions)) {
    const jersey = Math.round(Number(k));
    const trimmed = rawVal.trim();
    if (jersey >= 1 && jersey <= 15 && trimmed.length > 0) {
      for (const raw of splitIntoClauses(trimmed)) {
        clauseEntries.push({ raw, forcedJersey: jersey });
      }
    }
  }

  // Pre-scan which jerseys are explicitly given a later job (so #9 reload never steals an assigned #9,
  // and early cleaners can anticipate a contact point during the pass beat — ball-in-the-air flow!)
  const parsedClauses = clauseEntries.map((entry) => ({
    ...entry,
    ...normalizeClause(entry.raw, lineoutJumper),
  }));

  const movedSet = new Set<number>();
  const lawNotes: string[] = [];
  const transfers: Array<{ kind: BallTransfer['kind']; from: number | null; to: number | null }> =
    [];
  const steps: PlayStep[] = [];
  const explicitJerseysAnywhere = new Set<number>();
  for (const c of parsedClauses) {
    if (c.forcedJersey) explicitJerseysAnywhere.add(c.forcedJersey);
    for (const j of extractJerseys(c.text)) explicitJerseysAnywhere.add(j);
  }

  let currentPlayers = clonePlayers(prevStep.players);
  let currentBall: PlayStepBall = { ...prevStep.ball };
  let activeBeatHasTransfer = false;
  let activeBeatTransfer: BallTransfer | null = null;
  let activeBeatLabels: string[] = [];
  let activeBeatMoved = false;
  let cleanerSlot = 0;
  let cornerSlot = 0;
  let lastPassFrom: number | null = null;
  let lastPassTo: number | null = null;
  let lastCarrierCarriedThisPhase = false;
  let ruckFormedThisPhase = false;
  let scrumHalfReloaded = false;

  const pushLawNote = (msg: string) => {
    if (!lawNotes.includes(msg)) lawNotes.push(msg);
  };

  const commitBeat = (durationSec = 1.1) => {
    if (!activeBeatMoved && !activeBeatHasTransfer) return;
    const label = buildStepLabel(
      phaseNumber,
      activeBeatLabels.join(' · '),
      trimmedDesc || `Phase ${phaseNumber}`,
    );
    const cleanedPlayerNotes: Record<string, string> = {};
    for (const [k, v] of Object.entries(playerInstructions)) {
      if (v.trim().length > 0) cleanedPlayerNotes[k] = v.trim().slice(0, 200);
    }
    steps.push({
      id: `phase-${phaseNumber}-b${steps.length + 1}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 5)}`,
      label,
      durationSec,
      players: clonePlayers(currentPlayers),
      ball: { ...currentBall },
      ballTransfer: activeBeatTransfer,
      drawings: [],
      ...(trimmedDesc ? { notes: trimmedDesc.slice(0, 600) } : {}),
      ...(Object.keys(cleanedPlayerNotes).length > 0 ? { playerNotes: cleanedPlayerNotes } : {}),
    });
    currentPlayers = currentPlayers.map((p) => {
      if (!p.pathStyle) return p;
      const copy = { ...p };
      delete copy.pathStyle;
      return copy;
    });
    activeBeatHasTransfer = false;
    activeBeatTransfer = null;
    activeBeatLabels = [];
    activeBeatMoved = false;
    cleanerSlot = 0;
    cornerSlot = 0;
  };

  const lookAheadCleaners = (fromIdx: number): number[] => {
    const cleaners: number[] = [];
    for (let i = fromIdx + 1; i < Math.min(parsedClauses.length, fromIdx + 3); i++) {
      const nc = parsedClauses[i];
      if (!isCleanOrSupportLine(nc.text)) break;
      const js = nc.forcedJersey ? [nc.forcedJersey] : extractJerseys(nc.text);
      for (const j of js) {
        if (!cleaners.includes(j)) cleaners.push(j);
      }
    }
    return cleaners;
  };

  const enforceFlatOrBackwardPass = (passFrom: number, passTo: number): void => {
    const fp = getHome(currentPlayers, passFrom);
    const tp = getHome(currentPlayers, passTo);
    if (!fp || !tp) return;
    if (tp.x > fp.x - 0.008) {
      setHomePos(currentPlayers, passTo, fp.x - 0.012, tp.y);
      pushLawNote(`Kept #${passFrom}→#${passTo} flat (no forward pass)`);
    }
  };

  const placeCleanerThroughGate = (jersey: number, ruckX: number, ruckY: number): void => {
    const openDir = getOpenDir(ruckY);
    const side = cleanerSlot % 2 === 0 ? openDir : ((openDir * -1) as 1 | -1);
    // Enter strictly through the gate (BEHIND the ball, x < ruckX)
    const gateDepth = cleanerSlot < 2 ? -0.016 : -0.032;
    const spreadY = cleanerSlot < 2 ? 0.022 : 0.036;
    setHomePos(currentPlayers, jersey, ruckX + gateDepth, ruckY + side * spreadY);
    cleanerSlot++;
    movedSet.add(jersey);
  };

  const reloadScrumHalfBehindRuck = (ruckX: number, ruckY: number): void => {
    if (scrumHalfReloaded) return;
    // Reload #9 behind the newly formed ruck ONLY if #9 wasn't explicitly assigned another role
    // (if #9 already passed earlier in this phase, #9 IS expected to reload to the next ruck!)
    const nineAlreadyPassedOrWasFree = lastPassFrom === 9 || !explicitJerseysAnywhere.has(9);
    const carrier = carrierJerseyOf(currentBall);
    if (carrier === 9 || !nineAlreadyPassedOrWasFree) return;
    const p9 = getHome(currentPlayers, 9);
    if (!p9) return;
    setHomePos(currentPlayers, 9, ruckX - 0.038, ruckY + getOpenDir(ruckY) * 0.008);
    movedSet.add(9);
    scrumHalfReloaded = true;
    pushLawNote('#9 reloaded behind ruck');
  };

  const executeRuckContact = (carrier: number, targetX?: number, targetY?: number): void => {
    const cp = getHome(currentPlayers, carrier);
    if (!cp) return;
    const destX = clampPitchX(targetX ?? cp.x + 0.056); // ~7m gainline drive
    const destY = clampPitchY(targetY ?? cp.y);
    setHomePos(currentPlayers, carrier, destX, destY);
    movedSet.add(carrier);
    currentBall = {
      x: clampPitchX(destX + 0.01),
      y: destY,
      carrierId: null, // Ball presented on the ground inside the ruck!
    };
    activeBeatTransfer = {
      kind: 'carry',
      fromPlayerId: `home-${carrier}`,
      toPlayerId: `home-${carrier}`,
      peakZ: DEFAULT_TRANSFER_PEAK_Z.carry,
    };
    activeBeatHasTransfer = true;
    activeBeatMoved = true;
    lastCarrierCarriedThisPhase = true;
    ruckFormedThisPhase = true;
    transfers.push({ kind: 'carry', from: carrier, to: carrier });
  };

  const applyMovementToJersey = (
    jersey: number,
    normText: string,
    rawClause: string,
    meters: number[],
  ): boolean => {
    const p = getHome(currentPlayers, jersey);
    if (!p) return false;
    if (isHoldLine(normText)) {
      movedSet.add(jersey);
      return true;
    }

    const explicitMeters = extractMeters(normText, meters);
    const openDir = getOpenDir(currentBall.y);
    let nx = p.x;
    let ny = p.y;
    let moved = false;
    let useCorner = false;

    // 1. Named pitch lines / 15m vacuum channel
    if (/\b__OUTSIDE15__\b/.test(normText) || /\b__INSIDE15__\b/.test(normText)) {
      const wantOutside = /\b__OUTSIDE15__\b/.test(normText);
      ny = tram15Y(currentBall.y, wantOutside);
      moved = true;
    } else if (/__M(\d+)__/.test(normText) && /\bline\b/i.test(normText) && explicitMeters) {
      if (explicitMeters === 15) {
        ny = p.y <= 0.5 ? PITCH_BOUNDS.TRAM_TOP_15 : PITCH_BOUNDS.TRAM_BOTTOM_15;
        moved = true;
      } else if (explicitMeters === 5) {
        if (/\bown\b/i.test(normText)) nx = PITCH_BOUNDS.FIVE_M_LEFT;
        else if (/\bopp|try|attack/i.test(normText)) nx = PITCH_BOUNDS.FIVE_M_RIGHT;
        else ny = p.y <= 0.5 ? PITCH_BOUNDS.TRAM_TOP_5 : PITCH_BOUNDS.TRAM_BOTTOM_5;
        moved = true;
      }
    }
    if (/\b__LINE22__\b/.test(normText)) {
      nx = /\bown\b/i.test(normText) ? PITCH_BOUNDS.TWENTY_TWO_LEFT : PITCH_BOUNDS.TWENTY_TWO_RIGHT;
      moved = true;
    }
    if (/\b__HALFWAY__\b/.test(normText)) {
      nx = PITCH_BOUNDS.HALFWAY;
      moved = true;
    }
    if (/\b(?:try\s*line|goal\s*line|over\s+the\s+line|scores?(?:\s+a\s+try)?)\b/i.test(normText)) {
      nx = PITCH_BOUNDS.TRY_RIGHT;
      moved = true;
    }

    // 2. Relative to another jersey
    const relMatch = normText.match(
      /\b(behind|outside|inside|left\s+of|right\s+of|in\s+front\s+of|next\s+to|beside|short\s+off|off|around|round)\s+(?:the\s+)?([1-9]|1[0-5])\b/i,
    );
    if (relMatch) {
      const relation = relMatch[1].toLowerCase().replace(/\s+/g, ' ');
      const refJersey = Number(relMatch[2]);
      const ref = getHome(currentPlayers, refJersey);
      if (ref && refJersey !== jersey) {
        if (relation === 'behind') {
          nx = ref.x - (explicitMeters ? explicitMeters * METER_TO_X : 0.038);
          ny = ref.y + openDir * 0.022;
        } else if (relation === 'outside') {
          nx = ref.x - 0.012;
          ny = ref.y + openDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.075);
        } else if (relation === 'inside') {
          nx = ref.x - 0.008;
          ny = ref.y - openDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.068);
        } else if (relation === 'left of') {
          nx = ref.x;
          ny = ref.y - (explicitMeters ? explicitMeters * METER_TO_Y : 0.072);
        } else if (relation === 'right of') {
          nx = ref.x;
          ny = ref.y + (explicitMeters ? explicitMeters * METER_TO_Y : 0.072);
        } else if (relation === 'in front of') {
          nx = ref.x + (explicitMeters ? explicitMeters * METER_TO_X : 0.042);
          ny = ref.y;
        } else if (relation === 'next to' || relation === 'beside') {
          nx = ref.x;
          ny = ref.y + openDir * 0.042;
        } else if (relation === 'short off' || relation === 'off') {
          // Flat hard decoy line attacking the inside shoulder of the playmaker
          nx = ref.x + (explicitMeters ? explicitMeters * METER_TO_X : 0.034);
          ny = ref.y + openDir * 0.048;
        } else if (relation === 'around' || relation === 'round') {
          nx = ref.x - 0.018;
          ny = ref.y + openDir * 0.082;
          useCorner = true;
        }
        moved = true;
      }
    }

    // 3. Cleanout / Support through the gate
    if (isCleanOrSupportLine(normText) && !relMatch) {
      placeCleanerThroughGate(jersey, currentBall.x, currentBall.y);
      return true;
    }

    // 4. Around the corner / wrap / fold (curved path behind ruck gate to open side)
    if (isCornerWrapLine(normText) && !relMatch) {
      nx = currentBall.x - 0.028 - cornerSlot * 0.012;
      ny = currentBall.y + openDir * (0.078 + cornerSlot * 0.056);
      cornerSlot++;
      useCorner = true;
      moved = true;
    }

    // 5. Directional vectors
    const hasForward = isForwardLine(normText);
    const hasBack = isBackLine(normText) && !/\bbehind\s+([1-9]|1[0-5])\b/i.test(normText);
    const hasLeft = isLeftLine(normText) && !/\bleft\s+of\b/i.test(normText);
    const hasRight = isRightLine(normText) && !/\bright\s+of\b/i.test(normText);
    const hasWide = isWideLine(normText);
    const hasInside = isInsideLine(normText) && !/\binside\s+([1-9]|1[0-5])\b/i.test(normText);

    const dxDefault = /\bpick\s*(?:and|&|n)\s*go\b/i.test(normText) ? 0.038 : 0.068;
    const dxAmt = explicitMeters ? explicitMeters * METER_TO_X : dxDefault;
    const dyAmt = explicitMeters ? explicitMeters * METER_TO_Y : 0.088;

    if (hasForward && !moved) {
      nx += dxAmt;
      moved = true;
    } else if (
      hasForward &&
      /\b(forward|straight|ahead|attack|carries?|crashes?|runs?|vacuum|scores?)\b/i.test(normText) &&
      (explicitMeters || !relMatch)
    ) {
      nx += explicitMeters ? explicitMeters * METER_TO_X : 0.052;
    }

    if (hasBack && !relMatch) {
      nx -= explicitMeters ? explicitMeters * METER_TO_X : 0.058;
      moved = true;
    }

    if (hasLeft) {
      ny -= dyAmt;
      moved = true;
    } else if (hasRight) {
      ny += dyAmt;
      moved = true;
    } else if (hasWide) {
      ny += openDir * (explicitMeters ? explicitMeters * METER_TO_Y : 0.105);
      moved = true;
    } else if (hasInside && !relMatch) {
      const towardBall = currentBall.y >= p.y ? 1 : -1;
      ny += towardBall * (explicitMeters ? explicitMeters * METER_TO_Y : 0.068);
      moved = true;
    }

    if (!moved && /\b(runs?|moves?|goes?|sprints?|pushes?|chases?|drifts?|slides?)\b/i.test(rawClause)) {
      nx += explicitMeters ? explicitMeters * METER_TO_X : 0.056;
      moved = true;
    }

    if (!moved) return false;

    setHomePos(currentPlayers, jersey, nx, ny, useCorner ? 'corner' : undefined);
    movedSet.add(jersey);

    if (carrierJerseyOf(currentBall) === jersey) {
      currentBall = ballOn(currentPlayers, jersey);
      lastCarrierCarriedThisPhase = true;
      if (!activeBeatHasTransfer) {
        activeBeatTransfer = {
          kind: 'carry',
          fromPlayerId: `home-${jersey}`,
          toPlayerId: `home-${jersey}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z.carry,
        };
        activeBeatHasTransfer = true;
        transfers.push({ kind: 'carry', from: jersey, to: jersey });
      }
    }

    if (/\b(?:sets?(?:\s+up)?|forms?|creates?)\s+(?:a\s+|the\s+)?ruck\b/i.test(rawClause)) {
      const updated = getHome(currentPlayers, jersey);
      if (updated) {
        currentBall = {
          x: clampPitchX(updated.x + 0.01),
          y: clampPitchY(updated.y),
          carrierId: null,
        };
        ruckFormedThisPhase = true;
        reloadScrumHalfBehindRuck(currentBall.x, currentBall.y);
      }
    }

    return true;
  };

  for (let clauseIdx = 0; clauseIdx < parsedClauses.length; clauseIdx++) {
    const entry = parsedClauses[clauseIdx];
    const { text: norm, meters, raw } = entry;
    if (!norm) continue;

    // 0. Classic "switch" / "scissors" between two named players: "10 switches with 12"
    const switchMatch = norm.match(
      /\b([1-9]|1[0-5])\s+(?:switches?|scissors?)(?:\s+with)?\s+([1-9]|1[0-5])\b/i,
    );
    if (switchMatch) {
      const a = Number(switchMatch[1]);
      const b = Number(switchMatch[2]);
      const pa = getHome(currentPlayers, a);
      const pb = getHome(currentPlayers, b);
      if (pa && pb && a !== b) {
        if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
        const openDir = getOpenDir(pa.y);
        // A drifts diagonally wider forward; B cuts tightly back inside and behind A to catch flat/back!
        const crossX = pa.x + 0.032;
        const crossY = pa.y + openDir * 0.048;
        setHomePos(currentPlayers, a, crossX, crossY);
        setHomePos(currentPlayers, b, crossX - 0.018, pa.y + openDir * 0.018, 'corner');
        currentBall = ballOn(currentPlayers, b);
        activeBeatTransfer = {
          kind: 'pass',
          fromPlayerId: `home-${a}`,
          toPlayerId: `home-${b}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z.pass,
        };
        activeBeatHasTransfer = true;
        activeBeatMoved = true;
        movedSet.add(a);
        movedSet.add(b);
        lastPassFrom = a;
        lastPassTo = b;
        lastCarrierCarriedThisPhase = false;
        transfers.push({ kind: 'pass', from: a, to: b });
        activeBeatLabels.push(raw);
        commitBeat(1.1);
        continue;
      }
    }

    // 0b. Classic "loop": "10 loops around 12"
    const loopMatch = norm.match(
      /\b([1-9]|1[0-5])\s+loops?(?:\s+(?:around|round))?\s+([1-9]|1[0-5])\b/i,
    );
    if (loopMatch) {
      const looper = Number(loopMatch[1]);
      const pivot = Number(loopMatch[2]);
      const pLoop = getHome(currentPlayers, looper);
      const pPivot = getHome(currentPlayers, pivot);
      if (pLoop && pPivot && looper !== pivot) {
        if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
        const openDir = getOpenDir(pPivot.y);
        // If looper holds the ball, pass to pivot first then curve around behind them!
        if (carrierJerseyOf(currentBall) === looper) {
          enforceFlatOrBackwardPass(looper, pivot);
          currentBall = ballOn(currentPlayers, pivot);
          activeBeatTransfer = {
            kind: 'pass',
            fromPlayerId: `home-${looper}`,
            toPlayerId: `home-${pivot}`,
            peakZ: DEFAULT_TRANSFER_PEAK_Z.pass,
          };
          activeBeatHasTransfer = true;
          activeBeatMoved = true;
          movedSet.add(looper);
          movedSet.add(pivot);
          lastPassFrom = looper;
          lastPassTo = pivot;
          transfers.push({ kind: 'pass', from: looper, to: pivot });
          activeBeatLabels.push(`#${looper} passes to #${pivot}`);
          commitBeat(0.85);
        }
        const curPivot = getHome(currentPlayers, pivot)!;
        setHomePos(currentPlayers, looper, curPivot.x - 0.016, curPivot.y + openDir * 0.088, 'corner');
        enforceFlatOrBackwardPass(pivot, looper);
        currentBall = ballOn(currentPlayers, looper);
        activeBeatTransfer = {
          kind: 'pass',
          fromPlayerId: `home-${pivot}`,
          toPlayerId: `home-${looper}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z.pass,
        };
        activeBeatHasTransfer = true;
        activeBeatMoved = true;
        movedSet.add(looper);
        movedSet.add(pivot);
        lastPassFrom = pivot;
        lastPassTo = looper;
        transfers.push({ kind: 'pass', from: pivot, to: looper });
        activeBeatLabels.push(raw);
        commitBeat(1.1);
        continue;
      }
    }

    // 1. Lineout "off the top" shorthand (e.g. "9 receives off the top" / "9 gets it off the top")
    if (isOffTheTopLine(norm) && !new RegExp(`\\b([1-9]|1[0-5])\\s+(?:${TRANSFER_VERB_RE})\\b`, 'i').test(norm)) {
      const receiver = entry.forcedJersey ?? extractJerseys(norm)[0] ?? 9;
      const source = lineoutJumper ?? carrierJerseyOf(currentBall);
      if (source && source !== receiver) {
        const sp = getHome(currentPlayers, source);
        const rp = getHome(currentPlayers, receiver);
        if (sp && rp) {
          if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
          // Lineout tap back stays flat/behind the jumper
          if (rp.x > sp.x - 0.01) {
            setHomePos(currentPlayers, receiver, sp.x - 0.025, rp.y);
          }
          currentBall = ballOn(currentPlayers, receiver);
          activeBeatTransfer = {
            kind: 'pass',
            fromPlayerId: `home-${source}`,
            toPlayerId: `home-${receiver}`,
            peakZ: 0.14,
          };
          activeBeatHasTransfer = true;
          activeBeatMoved = true;
          movedSet.add(source);
          movedSet.add(receiver);
          lastPassFrom = source;
          lastPassTo = receiver;
          lastCarrierCarriedThisPhase = false;
          transfers.push({ kind: 'pass', from: source, to: receiver });
          activeBeatLabels.push(raw);
          commitBeat(0.9);
          continue;
        }
      }
    }

    // 2. Kick (with optional target jersey)
    const kickToMatch = norm.match(
      /\b([1-9]|1[0-5])\s+(?:kicks?|grubbers?|chips?|punts?|bombs?|box[\s-]?kicks?)(?:\s+(?:deep|high|forward|left|right|wide|cross[\s-]?field))?(?:\s+to)?\s+([1-9]|1[0-5])\b/i,
    );
    const soloKickMatch = norm.match(
      /\b([1-9]|1[0-5])?\s*(?:kicks?|grubbers?|chips?|punts?|bombs?|box[\s-]?kicks?)\b/i,
    );
    if (isKickLine(norm) && (kickToMatch || soloKickMatch)) {
      if (activeBeatMoved || activeBeatHasTransfer) commitBeat(1.0);
      const kicker =
        (kickToMatch && Number(kickToMatch[1])) ||
        (soloKickMatch?.[1] && Number(soloKickMatch[1])) ||
        entry.forcedJersey ||
        carrierJerseyOf(currentBall);
      const target = kickToMatch ? Number(kickToMatch[2]) : null;
      const explicitMeters = extractMeters(norm, meters);

      if (kicker) {
        movedSet.add(kicker);
        const kp = getHome(currentPlayers, kicker);
        if (kp) {
          const kickDistX = explicitMeters ? explicitMeters * METER_TO_X : 0.16;
          const tx = target ? (getHome(currentPlayers, target)?.x ?? kp.x + kickDistX) : kp.x + kickDistX;
          let ty = target ? (getHome(currentPlayers, target)?.y ?? kp.y) : kp.y;
          if (!target) {
            if (isLeftLine(norm)) ty -= 0.12;
            else if (isRightLine(norm)) ty += 0.12;
            else if (isWideLine(norm)) ty += getOpenDir(kp.y) * 0.12;
          }
          currentBall = {
            x: clampPitchX(tx),
            y: clampPitchY(ty),
            carrierId: target ? `home-${target}` : null,
          };
          if (target) movedSet.add(target);
          activeBeatTransfer = {
            kind: 'kick',
            fromPlayerId: `home-${kicker}`,
            toPlayerId: target ? `home-${target}` : null,
            peakZ: DEFAULT_TRANSFER_PEAK_Z.kick,
          };
          activeBeatHasTransfer = true;
          activeBeatMoved = true;
          activeBeatLabels.push(raw);
          transfers.push({ kind: 'kick', from: kicker, to: target });
          commitBeat(1.45);
          continue;
        }
      }
    }

    // 3. Pass / Lineout throw between two explicit jerseys
    const forwardPairRe = new RegExp(
      `\\b([1-9]|1[0-5])\\s+(?:${TRANSFER_VERB_RE})(?:\\s+(?:the\\s+)?ball|\\s+it)?(?:\\s+behind\\s+(?:his|the)?\\s*back|\\s+out\\s+(?:the\\s+)?back|\\s+short|\\s+wide|\\s+long|\\s+flat|\\s+behind\\s+(?:[1-9]|1[0-5])|\\s+off\\s+the\\s+top)?(?:\\s+(?:to|at))?\\s+([1-9]|1[0-5])\\b`,
      'i',
    );
    const shortToPairRe = /\b([1-9]|1[0-5])\s+to\s+([1-9]|1[0-5])\b/i;
    const receivePairRe =
      /\b([1-9]|1[0-5])\s+(?:gets?|receives?|takes?|catches?)(?:\s+(?:the\s+)?ball|\s+it)?(?:\s+off\s+the\s+top)?\s+(?:off|from)\s+([1-9]|1[0-5])\b/i;
    const forcedTransferRe = new RegExp(
      `^\\s*(?:${TRANSFER_VERB_RE})(?:\\s+(?:the\\s+)?ball|\\s+it)?(?:\\s+behind\\s+(?:[1-9]|1[0-5]))?(?:\\s+(?:to|at))?\\s+([1-9]|1[0-5])\\b`,
      'i',
    );

    const fpMatch = norm.match(forwardPairRe);
    const recMatch = norm.match(receivePairRe);
    const toMatch = norm.match(shortToPairRe);
    const forcedMatch = entry.forcedJersey ? norm.match(forcedTransferRe) : null;

    let passFrom: number | null = null;
    let passTo: number | null = null;
    const isThrow = /\bthrows?\b/i.test(norm);

    if (fpMatch) {
      passFrom = Number(fpMatch[1]);
      passTo = Number(fpMatch[2]);
    } else if (recMatch) {
      passTo = Number(recMatch[1]);
      passFrom = Number(recMatch[2]);
    } else if (forcedMatch && entry.forcedJersey) {
      passFrom = entry.forcedJersey;
      passTo = Number(forcedMatch[1]);
    } else if (toMatch && !isCleanOrSupportLine(norm) && !isForwardLine(norm)) {
      passFrom = Number(toMatch[1]);
      passTo = Number(toMatch[2]);
    }

    if (passFrom && passTo && passFrom !== passTo) {
      if (activeBeatMoved || activeBeatHasTransfer) commitBeat(0.95);
      const fromP = getHome(currentPlayers, passFrom);
      const toP = getHome(currentPlayers, passTo);
      if (fromP && toP) {
        if (isThrow) {
          // Straight lineout throw law: keep receiver inline with thrower's x coordinate!
          if (Math.abs(toP.x - fromP.x) > 0.01) {
            setHomePos(currentPlayers, passTo, fromP.x, toP.y);
            pushLawNote(`Straight throw #${passFrom}→#${passTo}`);
          }
        } else {
          // Handle pull-back behind decoy: "10 plays 15 behind 13"
          const behindRef = norm.match(/\bbehind\s+([1-9]|1[0-5])\b/i);
          if (behindRef && Number(behindRef[1]) !== passTo && Number(behindRef[1]) !== passFrom) {
            const decoyP = getHome(currentPlayers, Number(behindRef[1]));
            if (decoyP) {
              setHomePos(
                currentPlayers,
                passTo,
                Math.min(fromP.x - 0.012, decoyP.x - 0.036),
                decoyP.y + getOpenDir(decoyP.y) * 0.035,
              );
            }
          }
          // Optional vacuum / 15m destination on the catch
          if (isVacuumLine(norm)) {
            const curTo = getHome(currentPlayers, passTo)!;
            setHomePos(currentPlayers, passTo, curTo.x, tram15Y(fromP.y, true));
          }
          // Strict zero-forward-pass law on every rugby pass!
          enforceFlatOrBackwardPass(passFrom, passTo);
        }

        // Ball-in-the-air early support flow: upcoming cleaners begin closing the gap during the pass!
        const upcomingCleaners = lookAheadCleaners(clauseIdx);
        const catchPos = getHome(currentPlayers, passTo)!;
        for (const cj of upcomingCleaners) {
          if (cj === passFrom || cj === passTo) continue;
          const cp = getHome(currentPlayers, cj);
          if (!cp) continue;
          setHomePos(
            currentPlayers,
            cj,
            cp.x + (catchPos.x - cp.x) * 0.45,
            cp.y + (catchPos.y - cp.y) * 0.45,
          );
          movedSet.add(cj);
        }

        currentBall = ballOn(currentPlayers, passTo);
        const kind: BallTransfer['kind'] = isThrow ? 'throw' : 'pass';
        activeBeatTransfer = {
          kind,
          fromPlayerId: `home-${passFrom}`,
          toPlayerId: `home-${passTo}`,
          peakZ: DEFAULT_TRANSFER_PEAK_Z[kind],
        };
        activeBeatHasTransfer = true;
        activeBeatMoved = true;
        movedSet.add(passFrom);
        movedSet.add(passTo);
        lastPassFrom = passFrom;
        lastPassTo = passTo;
        lastCarrierCarriedThisPhase = false;
        transfers.push({ kind, from: passFrom, to: passTo });
        activeBeatLabels.push(raw);
        commitBeat(isThrow ? 1.05 : 0.95);
        continue;
      }
    }

    // 4. Clean / Ruck clause: trigger real carry-to-contact first if receiver just caught the ball!
    const subjectPart = entry.forcedJersey
      ? ''
      : norm.replace(
          /\b(?:behind|outside|inside|left\s+of|right\s+of|in\s+front\s+of|next\s+to|beside|short\s+off|off|around|round)\s+(?:the\s+)?([1-9]|1[0-5])\b/gi,
          ' ',
        );
    const targetJerseys = entry.forcedJersey
      ? [entry.forcedJersey]
      : extractJerseys(subjectPart);

    if (targetJerseys.length === 0) continue;

    if (isCleanOrSupportLine(norm)) {
      const carrier = carrierJerseyOf(currentBall);
      // If the ball carrier caught a pass and hasn't carried forward into contact yet,
      // create the carry + ruck contact beat BEFORE cleaners drive through the gate!
      if (carrier !== null && !lastCarrierCarriedThisPhase && lastPassTo === carrier) {
        const cp = getHome(currentPlayers, carrier)!;
        const contactY = isVacuumLine(norm) ? tram15Y(cp.y, true) : cp.y;
        executeRuckContact(carrier, cp.x + 0.056, contactY);
        pushLawNote(`#${carrier} carried into contact & set ruck`);
      } else if (carrier !== null && !ruckFormedThisPhase) {
        // Ball holder is entering contact — place ball on the ground for the ruck
        const cp = getHome(currentPlayers, carrier)!;
        currentBall = {
          x: clampPitchX(cp.x + 0.01),
          y: cp.y,
          carrierId: null,
        };
        ruckFormedThisPhase = true;
      }

      for (const j of targetJerseys) {
        placeCleanerThroughGate(j, currentBall.x, currentBall.y);
      }
      if (ruckFormedThisPhase) {
        reloadScrumHalfBehindRuck(currentBall.x, currentBall.y);
        pushLawNote(`${targetJerseys.map((j) => `#${j}`).join(', ')} entered through gate`);
      }
      activeBeatMoved = true;
      activeBeatLabels.push(raw);
      continue;
    }

    // 5. General movement clause for explicitly named jerseys
    const carrier = carrierJerseyOf(currentBall);
    if (
      activeBeatMoved &&
      carrier !== null &&
      targetJerseys.includes(carrier) &&
      isForwardLine(norm)
    ) {
      commitBeat(1.0);
    }

    let clauseMovedAny = false;
    for (const j of targetJerseys) {
      if (applyMovementToJersey(j, norm, raw, meters)) {
        clauseMovedAny = true;
      }
    }

    if (clauseMovedAny) {
      activeBeatMoved = true;
      activeBeatLabels.push(raw);
    }
  }

  commitBeat(1.1);

  const movedJerseys = Array.from(movedSet).sort((a, b) => a - b);

  if (steps.length === 0) {
    const cleanedPlayerNotes: Record<string, string> = {};
    for (const [k, v] of Object.entries(playerInstructions)) {
      if (v.trim().length > 0) cleanedPlayerNotes[k] = v.trim().slice(0, 200);
    }
    const fallbackStep: PlayStep = {
      id: `phase-${phaseNumber}-manual-${Date.now()}`,
      label: buildStepLabel(phaseNumber, trimmedDesc, `Phase ${phaseNumber}`),
      durationSec: 1.4,
      players: clonePlayers(prevStep.players),
      ball: { ...prevStep.ball },
      ballTransfer: null,
      drawings: [],
      ...(trimmedDesc ? { notes: trimmedDesc.slice(0, 600) } : {}),
      ...(Object.keys(cleanedPlayerNotes).length > 0 ? { playerNotes: cleanedPlayerNotes } : {}),
    };
    const hasAnyInput = trimmedDesc.length > 0 || Object.keys(cleanedPlayerNotes).length > 0;
    return {
      steps: [fallbackStep],
      movedJerseys: [],
      transfers: [],
      summary: hasAnyInput
        ? 'Notes saved. No player movement matched.'
        : `Phase ${phaseNumber} added — drag players & ball into place.`,
      warning: hasAnyInput
        ? 'Include jersey numbers and actions, e.g. "9 plays 6 in the vacuum, 7 and 12 clean" or "10 switches with 12" — or drag players directly on the pitch.'
        : null,
    };
  }

  const movedText = movedJerseys.map((j) => `#${j}`).join(', ');
  const transferText = transfers
    .filter((t) => t.kind !== 'carry')
    .map((t) => {
      const label = t.kind === 'kick' ? 'Kick' : t.kind === 'throw' ? 'Throw' : 'Pass';
      return t.to ? `${label} #${t.from}→#${t.to}` : `${label} #${t.from}`;
    })
    .join(' · ');

  const parts = [`Moved ${movedText}`];
  if (transferText) parts.push(transferText);
  if (lawNotes.length > 0) parts.push(lawNotes.join(' · '));
  else parts.push('Unmentioned players stayed put.');

  return {
    steps,
    movedJerseys,
    transfers,
    summary: parts.join(' · '),
    warning: null,
  };
}
