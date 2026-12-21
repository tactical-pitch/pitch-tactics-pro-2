import { GoogleGenAI } from '@google/genai';
import {
  clampPitchX,
  clampPitchY,
  DEFAULT_TRANSFER_PEAK_Z,
  enforceNoForwardPass,
  enforceTenMeterCarryGain,
} from '../src/shared/plays.ts';
import type {
  BallTransfer,
  BallTransferKind,
  DrawingColor,
  FieldZone,
  FormationType,
  PlayStep,
  PlayStepBall,
  PlayStepPlayer,
  TelestratorDrawing,
} from '../src/shared/types.ts';

export interface GeneratePhaseRequest {
  formation: FormationType;
  zone: FieldZone;
  lineoutOrder?: number[];
  phaseNumber: number;
  mode: 'text' | 'players';
  description: string;
  playerInstructions?: Record<string, string>;
  autoFillUnmentioned: boolean;
  previousStep: {
    players: PlayStepPlayer[];
    ball: PlayStepBall;
    label?: string;
    ballTransfer?: BallTransfer | null;
  };
}

export interface GeneratePhaseResponse {
  steps: PlayStep[];
  rationale: string;
  corrections: string[];
}

const VALID_TRANSFER_KINDS = new Set<BallTransferKind>([
  'none',
  'carry',
  'pass',
  'throw',
  'kick',
  'ruck_recycle',
]);

const VALID_COLORS = new Set<DrawingColor>(['#FACC15', '#62A9F1', '#EF4444', '#FFFFFF']);

const PHASE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    rationale: {
      type: 'string',
      description: 'Short 1-2 sentence rugby coaching summary explaining the phase flow.',
    },
    beats: {
      type: 'array',
      description:
        'Ordered animated sub-steps (1 to 4 beats) that smoothly execute this phase. Use 1 beat for a simple carry/pod, 2-4 beats when multiple passes or a throw + pass + ruck occur in sequence.',
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description: 'Short broadcast caption (max 70 chars), e.g. "#9 plays #6; #7 & #12 clear ruck".',
          },
          durationSec: {
            type: 'number',
            description: 'Animation duration in seconds (between 0.7 and 2.0).',
          },
          ballTransfer: {
            type: 'object',
            properties: {
              kind: {
                type: 'string',
                enum: ['none', 'carry', 'pass', 'throw', 'kick', 'ruck_recycle'],
              },
              fromJersey: {
                type: 'integer',
                description: 'Jersey 1-15 releasing the ball, or 0 if from a ruck/ground.',
              },
              toJersey: {
                type: 'integer',
                description: 'Jersey 1-15 receiving the ball, or 0 if loose/ruck on ground.',
              },
            },
            required: ['kind', 'fromJersey', 'toJersey'],
          },
          ballOnGround: {
            type: 'boolean',
            description: 'True when the ball ends loose or on the ground at a ruck/breakdown.',
          },
          ballX: { type: 'number', description: 'Ball normalized X (0.04..0.96).' },
          ballY: { type: 'number', description: 'Ball normalized Y (0.04..0.96).' },
          players: {
            type: 'array',
            description: 'All 15 attacking Home players (jersey 1 to 15) final positions for this beat.',
            items: {
              type: 'object',
              properties: {
                jersey: { type: 'integer' },
                x: { type: 'number' },
                y: { type: 'number' },
                pathStyle: {
                  type: 'string',
                  enum: ['straight', 'corner'],
                  description:
                    'Use "corner" when a player wraps around the corner (arcs deeper behind the ruck, then straightens square onto the ball as they catch). Default "straight".',
                },
              },
              required: ['jersey', 'x', 'y'],
            },
          },
          arrows: {
            type: 'array',
            description: 'Optional 0-3 clean running/pass indicator arrows for this beat.',
            items: {
              type: 'object',
              properties: {
                x1: { type: 'number' },
                y1: { type: 'number' },
                x2: { type: 'number' },
                y2: { type: 'number' },
                color: {
                  type: 'string',
                  enum: ['#FACC15', '#62A9F1', '#FFFFFF'],
                },
              },
              required: ['x1', 'y1', 'x2', 'y2', 'color'],
            },
          },
        },
        required: ['label', 'durationSec', 'ballTransfer', 'ballOnGround', 'ballX', 'ballY', 'players', 'arrows'],
      },
    },
  },
  required: ['rationale', 'beats'],
};

const SYSTEM_INSTRUCTION = `You are a World-Rugby-certified elite attack coach and tactical animator.
Your job is to convert a coach's phase instructions into accurate, flowing animated coordinates for ONLY the 15 attacking players (Home team, jerseys 1..15). NEVER include defensive/away players.

COORDINATE SYSTEM (normalized 0.0 to 1.0, attacking LEFT -> RIGHT):
- Attack direction is strictly +X (rightward toward the opponent try line).
- Key vertical X lines:
  - Own try line: 0.10
  - Own 5m line: 0.14
  - Own 22m line: 0.276
  - Own 10m line: 0.42
  - Halfway (50m): 0.50
  - Opponent 10m line: 0.58
  - Opponent 22m line: 0.724
  - Opponent 5m line: 0.86
  - Opponent try line: 0.90
- Key horizontal Y lines:
  - Left touchline (top): 0.05
  - Left 5m tram: 0.12
  - Left 15m tram: 0.26
  - Middle of pitch: 0.50
  - Right 15m tram: 0.74
  - Right 5m tram: 0.88
  - Right touchline (bottom): 0.95
- Keep all coordinates safely inside [0.05, 0.95].

GOLD-STANDARD RUGBY LOGIC:
1. NO FORWARD PASSES: Whenever ballTransfer.kind is "pass", the receiving player's X MUST be <= the passer's X (flat or slightly behind by ~0.01–0.03) at the moment of catch. Kicks ("kick") may go forward. Lineout throws ("throw") go along the mark to the jumper.
2. PHASE FLOW & CONTINUITY: Start smoothly from the provided previous positions. Break multi-action phases into 1 to 4 sequential beats so each ball transfer reads cleanly (e.g., lineout throw -> off the top to 9 -> pass to 6 -> ruck clean-out).
3. 10M ADVANTAGE LINE GAIN OFF #9 OR #10:
   - Exact pitch scale: 10 meters = +0.08 normalized X (100m field spans 0.10 to 0.90).
   - Whenever a player receives a pass from #9 or #10 and carries the ball (or hits contact to form a ruck), emit TWO beats:
     (a) a legal flat/backward "pass" beat (ballOnGround = false, receiver X <= passer X), followed by
     (b) a separate "carry" beat advancing that carrier at least +0.08 X (+10m) across the advantage line (capped at the opponent try line 0.90), bringing tight cleaners forward to the new ruck spot.
   - Do NOT force a 10m carry on a pure distribution pass (e.g. #9 -> #10 -> #12); apply it when the receiver carries into space or contact.
4. RUCK / BREAKDOWN REALISM:
   - When a player creates a ruck / is cleaned out, set ballOnGround = true, position the ball carrier on the ruck X/Y, place cleaner(s) tightly around the carrier (dx: -0.012 to +0.015, dy: -0.025 to +0.025), and place #9 close behind the ruck (x - 0.035) ready to recycle.
   - Next phase recycles cleanly from that exact ruck spot.
5. RUGBY TERMINOLOGY:
   - "off the top": jumper taps/pops ball straight back to #9 standing ~0.02 behind/inside lineout.
   - "in the vacuum": tight channel between lineout tail and 15m tramline / midfield defenders (flat carry slightly inside the 15m).
   - "just outside the 15m": roughly 0.03–0.05 infield from the 15m tramline (around y=0.29–0.32 on left side, or y=0.68–0.71 on right side).
   - "around the corner": forwards pod wrapping around the ruck/breakdown in a smooth rounded ARC deeper behind #9, then straightening SQUARE (+X, flat Y) as they accelerate onto the pass and catch the ball. Set pathStyle="corner" on every player wrapping around the corner (use "straight" for straight unders/cleaners). When a forward pod wraps around the corner to receive off #9, emit (a) the wrap/catch beat with pathStyle="corner" on the wrapping forwards (finishing flat/slightly behind #9), and (b) the +10m carry beat with straight pathing into the next ruck.
   - "sweeps blind": backs/playmakers arcing behind the ruck toward the narrow/short (blind) side touchline.
   - "runs short": hard straight/slight-angle unders line cutting back toward the ball carrier.
   - "behind his back / out the back / pull-back": decoy runner hits flat front line while passer pulls ball slightly deeper (~0.02–0.03 lower X) to the trailing playmaker behind the decoy.
6. UNMENTIONED PLAYERS RULE:
   - If autoFillUnmentioned = true: move unmentioned players into realistic, rugby-logical attacking support, depth, width, and pendulum backfield positions relative to the ball/ruck (never bunch players on top of each other, keep realistic spacing).
   - If autoFillUnmentioned = false: ANY player NOT explicitly instructed MUST remain at their EXACT previous (x, y) coordinates (copy them unchanged).
7. RETURN EXACTLY all 15 Home players (jerseys 1 through 15) in every beat. Use yellow (#FACC15) for pass/key ball arrows and light blue (#62A9F1) for running lines. Keep arrows minimal (0-3 per beat).`;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to your hosting Environment settings (e.g. Render) or Settings > Secrets, then redeploy.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Audio transcription requires v1beta (SDK 3.0+ defaults to v1).
let cachedAudioAi: GoogleGenAI | null = null;
function getAudioAiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to your hosting Environment settings (e.g. Render) or Settings > Secrets, then redeploy.',
    );
  }
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioAi;
}

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/aac',
  'audio/flac',
]);

function normalizeAudioMimeType(raw?: string): string {
  const base = String(raw ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav') return 'audio/wav';
  if (ALLOWED_AUDIO_MIME_TYPES.has(base)) return base;
  return 'audio/webm';
}

export async function transcribeCoachVoice(params: {
  audioBase64: string;
  mimeType?: string;
  phaseNumber?: number;
}): Promise<{ transcript: string }> {
  const cleaned = params.audioBase64
    .replace(/^data:audio\/[^;]+(?:;[^,]+)*;base64,/i, '')
    .trim();
  if (!cleaned) {
    throw new Error('No audio data received.');
  }
  if (cleaned.length > 10_000_000) {
    throw new Error('Voice clip is too large. Please keep each recording under 2 minutes.');
  }

  const audioAi = getAudioAiClient();
  const mimeType = normalizeAudioMimeType(params.mimeType);
  const phaseHint =
    params.phaseNumber && params.phaseNumber >= 1 ? ` for Phase ${params.phaseNumber}` : '';

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: cleaned,
        mime_type: mimeType,
      },
      {
        type: 'text',
        text: `Transcribe this rugby coach's spoken tactical instructions${phaseHint} accurately as clean text. Write player jersey numbers as digits (1 through 15). Preserve rugby terms such as scrum, lineout, off the top, vacuum, 15m, around the corner, blind, short, pull-back, behind his back, ruck, clean, and try line. Return only the spoken transcript with no extra commentary.`,
      },
    ],
    store: false,
  });

  const transcript = (interaction.output_text ?? '').trim();
  if (!transcript) {
    throw new Error('Could not hear clear instructions. Try speaking a bit closer to your mic.');
  }

  return { transcript };
}

function getCarrierOffsetX(): number {
  return 0.015;
}

function getMentionedJerseys(
  mode: 'text' | 'players',
  playerInstructions?: Record<string, string>,
): Set<number> {
  const set = new Set<number>();
  if (mode !== 'players' || !playerInstructions) return set;
  for (const [k, val] of Object.entries(playerInstructions)) {
    const j = Number(k);
    if (j >= 1 && j <= 15 && typeof val === 'string' && val.trim().length > 0) {
      set.add(j);
    }
  }
  return set;
}

export async function generateRugbyPhase(
  req: GeneratePhaseRequest,
): Promise<GeneratePhaseResponse> {
  const ai = getAiClient();

  // Always normalize starting frame to strictly 15 Home/Blue players (#1..#15)
  const prevHomeMap = new Map<number, PlayStepPlayer>();
  for (const p of req.previousStep.players) {
    if (p.team === 'home' && p.jersey >= 1 && p.jersey <= 15) {
      prevHomeMap.set(p.jersey, {
        id: `home-${p.jersey}`,
        team: 'home',
        jersey: p.jersey,
        x: clampPitchX(p.x),
        y: clampPitchY(p.y),
      });
    }
  }
  const initialHomePlayers: PlayStepPlayer[] = [];
  for (let j = 1; j <= 15; j++) {
    initialHomePlayers.push(
      prevHomeMap.get(j) ?? { id: `home-${j}`, team: 'home', jersey: j, x: 0.4, y: 0.5 },
    );
  }

  const activeInstructionsEntries = Object.entries(req.playerInstructions ?? {})
    .map(([k, v]) => ({ jersey: Number(k), text: String(v ?? '').trim() }))
    .filter((item) => item.jersey >= 1 && item.jersey <= 15 && item.text.length > 0)
    .sort((a, b) => a.jersey - b.jersey);

  const staticLockedJerseys = new Set<number>();
  if (!req.autoFillUnmentioned && req.mode === 'players') {
    const instructed = getMentionedJerseys('players', req.playerInstructions);
    for (let j = 1; j <= 15; j++) {
      if (!instructed.has(j)) {
        staticLockedJerseys.add(j);
      }
    }
  }
  const lockedPlayerIds = new Set<string>(
    Array.from(staticLockedJerseys, (j) => `home-${j}`),
  );

  const stateSummary = initialHomePlayers
    .map((p) => `#${p.jersey}:(${p.x.toFixed(3)},${p.y.toFixed(3)})`)
    .join(' ');

  const userPrompt = [
    `CONTEXT: Formation=${req.formation}, Zone=${req.zone}${
      req.lineoutOrder && req.lineoutOrder.length > 0
        ? `, LineoutOrderFrontToBack=[${req.lineoutOrder.join(',')}]`
        : ''
    }`,
    `PHASE NUMBER: ${req.phaseNumber}`,
    `AUTO_FILL_UNMENTIONED: ${req.autoFillUnmentioned ? 'true' : 'false'}`,
    `PREVIOUS BALL: x=${req.previousStep.ball.x.toFixed(3)}, y=${req.previousStep.ball.y.toFixed(3)}, carrier=${
      req.previousStep.ball.carrierId ?? 'ground/ruck'
    }`,
    `PREVIOUS 15 ATTACKING PLAYERS (Home #1..#15): ${stateSummary}`,
    req.mode === 'text'
      ? `COACH PHASE DESCRIPTION:\n${req.description.trim()}`
      : `OVERALL CUE (optional): ${req.description.trim() || 'None'}\nPER-PLAYER INSTRUCTIONS:\n${
          activeInstructionsEntries.length > 0
            ? activeInstructionsEntries.map((i) => `- #${i.jersey}: ${i.text}`).join('\n')
            : '(No specific player instructions provided)'
        }\n${
          !req.autoFillUnmentioned
            ? `STATIC RULE: Keep every player NOT listed above at their exact previous (x,y).`
            : `AUTO-FILL RULE: Move players NOT listed above into logical rugby support/shape positions.`
        }`,
    `Generate 1 to 4 sequential animated beats for Phase ${req.phaseNumber}. Remember: NO forward passes when kind="pass", attacking Left->Right (+X), Home players 1..15 only.`,
  ].join('\n\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: userPrompt,
    system_instruction: SYSTEM_INSTRUCTION,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: PHASE_RESPONSE_SCHEMA,
    },
    generation_config: {
      thinking_level: 'low',
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Empty response received from tactical play generator.');
  }

  let parsed: {
    rationale?: string;
    beats?: Array<{
      label?: string;
      durationSec?: number;
      ballTransfer?: { kind?: string; fromJersey?: number; toJersey?: number };
      ballOnGround?: boolean;
      ballX?: number;
      ballY?: number;
      players?: Array<{ jersey?: number; x?: number; y?: number; pathStyle?: string }>;
      arrows?: Array<{ x1?: number; y1?: number; x2?: number; y2?: number; color?: string }>;
    }>;
  };

  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Could not parse generated rugby phase JSON from AI response.');
  }

  if (!Array.isArray(parsed.beats) || parsed.beats.length === 0) {
    throw new Error('Generated response contained no animation beats.');
  }

  const corrections: string[] = [];
  const generatedSteps: PlayStep[] = [];
  let rollingPrevPlayers: PlayStepPlayer[] = initialHomePlayers;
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
  const baseTs = Date.now();

  const cornerCueRegex =
    /(around|round)\s+(the\s+)?corner|wrap(s|ping)?\s+(the\s+)?corner|come(s|ing)?\s+around|fold(s|ing)?\s+(around|round)/i;

  for (let i = 0; i < Math.min(4, parsed.beats.length); i++) {
    const beat = parsed.beats[i];
    const incomingMap = new Map<number, { x: number; y: number; pathStyle?: 'straight' | 'corner' }>();
    if (Array.isArray(beat.players)) {
      for (const p of beat.players) {
        const j = Math.round(Number(p.jersey));
        if (j >= 1 && j <= 15 && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
          const ps =
            p.pathStyle === 'corner' || p.pathStyle === 'straight' ? p.pathStyle : undefined;
          incomingMap.set(j, {
            x: clampPitchX(Number(p.x)),
            y: clampPitchY(Number(p.y)),
            pathStyle: ps,
          });
        }
      }
    }

    const prevMap = new Map<number, PlayStepPlayer>();
    for (const p of rollingPrevPlayers) prevMap.set(p.jersey, p);

    const beatMentionsCorner = cornerCueRegex.test(String(beat.label ?? ''));
    const phaseMentionsCorner = cornerCueRegex.test(req.description ?? '');

    let stepPlayers: PlayStepPlayer[] = [];
    for (let j = 1; j <= 15; j++) {
      const prevP = prevMap.get(j)!;
      if (staticLockedJerseys.has(j)) {
        // Hard lock blank jerseys when auto-fill is disabled
        const initialP = prevHomeMap.get(j) ?? prevP;
        stepPlayers.push({
          id: initialP.id,
          team: initialP.team,
          jersey: initialP.jersey,
          x: initialP.x,
          y: initialP.y,
        });
      } else {
        const inc = incomingMap.get(j);
        const nextX = inc ? inc.x : prevP.x;
        const nextY = inc ? inc.y : prevP.y;
        const playerNote = req.playerInstructions?.[String(j)] ?? '';
        const shouldAutoCorner =
          inc?.pathStyle !== 'straight' &&
          Math.abs(nextY - prevP.y) >= 0.06 &&
          Math.hypot(nextX - prevP.x, nextY - prevP.y) >= 0.07 &&
          (cornerCueRegex.test(playerNote) ||
            (j <= 8 && (beatMentionsCorner || phaseMentionsCorner)));
        const player: PlayStepPlayer = {
          id: `home-${j}`,
          team: 'home',
          jersey: j,
          x: nextX,
          y: nextY,
        };
        if (inc?.pathStyle === 'corner' || shouldAutoCorner) {
          player.pathStyle = 'corner';
        }
        stepPlayers.push(player);
      }
    }

    const rawKind = String(beat.ballTransfer?.kind ?? 'pass') as BallTransferKind;
    const kind: BallTransferKind = VALID_TRANSFER_KINDS.has(rawKind) ? rawKind : 'pass';
    const fromJersey = Math.round(Number(beat.ballTransfer?.fromJersey ?? 0));
    const toJersey = Math.round(Number(beat.ballTransfer?.toJersey ?? 0));
    const fromPlayerId = fromJersey >= 1 && fromJersey <= 15 ? `home-${fromJersey}` : null;
    const toPlayerId = toJersey >= 1 && toJersey <= 15 ? `home-${toJersey}` : null;

    const ballTransfer =
      kind === 'none'
        ? null
        : {
            kind,
            fromPlayerId: kind === 'ruck_recycle' ? null : fromPlayerId,
            toPlayerId,
            peakZ: DEFAULT_TRANSFER_PEAK_Z[kind],
          };

    const onGround = Boolean(beat.ballOnGround) || !toPlayerId;
    const isPassIntoRuckFrom9Or10 =
      kind === 'pass' &&
      (fromJersey === 9 || fromJersey === 10) &&
      Boolean(toPlayerId) &&
      Boolean(beat.ballOnGround);

    let stepBall: PlayStepBall;
    if (onGround && !isPassIntoRuckFrom9Or10) {
      stepBall = {
        x: clampPitchX(Number.isFinite(Number(beat.ballX)) ? Number(beat.ballX) : 0.5),
        y: clampPitchY(Number.isFinite(Number(beat.ballY)) ? Number(beat.ballY) : 0.5),
        carrierId: null,
      };
    } else {
      const receiver = stepPlayers.find((p) => p.id === toPlayerId);
      stepBall = receiver
        ? {
            x: clampPitchX(receiver.x + getCarrierOffsetX()),
            y: clampPitchY(receiver.y + 0.007),
            carrierId: receiver.id,
          }
        : {
            x: clampPitchX(Number(beat.ballX) || 0.5),
            y: clampPitchY(Number(beat.ballY) || 0.5),
            carrierId: null,
          };
    }

    // Programmatic Gold-Standard Rugby Law check: NO FORWARD PASSES
    const validated = enforceNoForwardPass({
      prevPlayers: rollingPrevPlayers,
      nextPlayers: stepPlayers,
      ballTransfer,
      ball: stepBall,
    });
    stepPlayers = validated.players;
    stepBall = validated.ball;
    if (validated.correctionNote) {
      corrections.push(validated.correctionNote);
    }

    const drawings: TelestratorDrawing[] = Array.isArray(beat.arrows)
      ? beat.arrows.slice(0, 3).map((a, idx) => ({
          id: `gen-arr-${baseTs}-${i}-${idx}`,
          kind: 'arrow' as const,
          x1: Math.max(0.03, Math.min(0.97, Number(a.x1) || 0.5)),
          y1: Math.max(0.03, Math.min(0.97, Number(a.y1) || 0.5)),
          x2: Math.max(0.03, Math.min(0.97, Number(a.x2) || 0.5)),
          y2: Math.max(0.03, Math.min(0.97, Number(a.y2) || 0.5)),
          color: VALID_COLORS.has(a.color as DrawingColor)
            ? (a.color as DrawingColor)
            : '#FACC15',
        }))
      : [];

    const durRaw = Number(beat.durationSec);
    const durationSec = Number.isFinite(durRaw) ? Math.max(0.6, Math.min(2.4, durRaw)) : 1.1;

    if (isPassIntoRuckFrom9Or10 && toPlayerId) {
      // Emit the legal flat/backward pass beat first, then auto-append a +10m carry into the ruck.
      generatedSteps.push({
        id: `phase-${req.phaseNumber}-b${i + 1}-${baseTs}`,
        label:
          typeof beat.label === 'string' && beat.label.trim().length > 0
            ? beat.label.trim().slice(0, 76)
            : `#${fromJersey} passes to #${toJersey}`,
        durationSec,
        players: stepPlayers,
        ball: stepBall,
        ballTransfer,
        drawings,
      });

      const catchReceiver = stepPlayers.find((p) => p.id === toPlayerId)!;
      const straightBasePlayers: PlayStepPlayer[] = stepPlayers.map(
        ({ pathStyle: _omit, ...rest }) => rest,
      );
      const carryTransfer: BallTransfer = {
        kind: 'carry',
        fromPlayerId: toPlayerId,
        toPlayerId,
        peakZ: DEFAULT_TRANSFER_PEAK_Z.carry,
      };
      const carryRes = enforceTenMeterCarryGain({
        prevPlayers: straightBasePlayers,
        nextPlayers: straightBasePlayers,
        ballTransfer: carryTransfer,
        ball: {
          x: catchReceiver.x,
          y: catchReceiver.y,
          carrierId: null,
        },
        receivedFromJersey: fromJersey,
        ballOnGround: true,
        lockedPlayerIds,
      });
      if (carryRes.correctionNote) {
        corrections.push(carryRes.correctionNote);
      }

      const endReceiver = carryRes.players.find((p) => p.id === toPlayerId)!;
      const movedDist = Math.hypot(endReceiver.x - catchReceiver.x, endReceiver.y - catchReceiver.y);
      const carryDrawings: TelestratorDrawing[] =
        movedDist > 0.01
          ? [
              {
                id: `gen-arr-${baseTs}-${i}-carry`,
                kind: 'arrow',
                x1: catchReceiver.x,
                y1: catchReceiver.y,
                x2: endReceiver.x,
                y2: endReceiver.y,
                color: '#62A9F1',
              },
            ]
          : [];

      const cappedLabel = carryRes.correctionNote?.includes('try line');
      generatedSteps.push({
        id: `phase-${req.phaseNumber}-b${i + 1}-carry-${baseTs}`,
        label: cappedLabel
          ? `#${toJersey} drives to the try line`
          : `#${toJersey} carries +10m into ruck`,
        durationSec: 0.9,
        players: carryRes.players,
        ball: carryRes.ball,
        ballTransfer: carryTransfer,
        drawings: carryDrawings,
      });

      rollingPrevPlayers = carryRes.players;
      lastPassFromJersey = null;
      lastPassToId = null;
      continue;
    }

    // Apply automatic +10m advantage-line carry gain after receiving a pass from #9 or #10.
    const carrySubjectId = ballTransfer?.toPlayerId ?? ballTransfer?.fromPlayerId ?? stepBall.carrierId;
    if (
      ballTransfer?.kind === 'carry' &&
      lastPassToId &&
      carrySubjectId === lastPassToId &&
      (lastPassFromJersey === 9 || lastPassFromJersey === 10)
    ) {
      const carryRes = enforceTenMeterCarryGain({
        prevPlayers: rollingPrevPlayers,
        nextPlayers: stepPlayers,
        ballTransfer,
        ball: stepBall,
        receivedFromJersey: lastPassFromJersey,
        ballOnGround: onGround,
        lockedPlayerIds,
      });
      stepPlayers = carryRes.players;
      stepBall = carryRes.ball;
      if (carryRes.correctionNote) {
        corrections.push(carryRes.correctionNote);
      }
      lastPassFromJersey = null;
      lastPassToId = null;
    } else if (kind === 'pass' && (fromJersey === 9 || fromJersey === 10) && toPlayerId) {
      lastPassFromJersey = fromJersey;
      lastPassToId = toPlayerId;
    } else if (
      kind === 'pass' ||
      kind === 'kick' ||
      kind === 'throw' ||
      kind === 'ruck_recycle'
    ) {
      lastPassFromJersey = null;
      lastPassToId = null;
    }

    generatedSteps.push({
      id: `phase-${req.phaseNumber}-b${i + 1}-${baseTs}`,
      label:
        typeof beat.label === 'string' && beat.label.trim().length > 0
          ? beat.label.trim().slice(0, 76)
          : `Phase ${req.phaseNumber}${parsed.beats.length > 1 ? `.${i + 1}` : ''}`,
      durationSec,
      players: stepPlayers,
      ball: stepBall,
      ballTransfer,
      drawings,
    });

    rollingPrevPlayers = stepPlayers;
  }

  return {
    steps: generatedSteps,
    rationale: typeof parsed.rationale === 'string' ? parsed.rationale.trim() : '',
    corrections,
  };
}
