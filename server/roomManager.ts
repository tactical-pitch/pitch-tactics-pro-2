import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import { generateFormationPositions } from '../src/shared/formations.ts';
import {
  type BallState,
  type ClientMessage,
  type ConnectedMember,
  type PitchPlayer,
  type ReplaySnapshot,
  type RoomConfig,
  type RoomMode,
  type RoomStatePayload,
  type ServerMessage,
  type TeamSide,
  type TelestratorDrawing,
  type UserRole,
  PITCH_BOUNDS,
  ROOM_PIN_CHARS,
} from '../src/shared/types.ts';

const MAX_RECORD_FRAMES = 5400; // 3 minutes at 30Hz
const MAX_ARROWS = 30;
const MAX_STROKES = 25;
const SPRINT_SPEED_X = 0.92 / 15.0; // full-field sprint in ~15 seconds
const SPRINT_SPEED_Y = SPRINT_SPEED_X * (16 / 9) * 0.72; // aspect-normalized lateral speed
const PICKUP_RADIUS = 0.032;
const CARRY_OFFSET_X = 0.017;
const CARRY_OFFSET_Y = 0.008;

interface ClientSession {
  clientId: string;
  ws: WebSocket;
  isHost: boolean;
  role: UserRole | 'host';
  pin: string;
  name: string;
  team: TeamSide | null;
  jersey: number | null;
  micOn: boolean;
  soundOn: boolean;
}

interface RoomInstance {
  pin: string;
  mode: RoomMode;
  muteAll: boolean;
  prePauseMuteAll: boolean;
  prePauseMicState: Map<string, boolean>;
  recording: boolean;
  recordBuffer: ReplaySnapshot[];
  replayIndex: number;
  replayPlaying: boolean;
  config: RoomConfig;
  players: PitchPlayer[];
  ball: BallState;
  drawings: TelestratorDrawing[];
  clients: Map<string, ClientSession>;
  throwerBlockId: string | null;
  throwerBlockTicks: number;
  soundCounter: number;
  lastSoundEvent: { id: number; type: 'whistle' | 'pass' | 'kick' | 'pickup' } | null;
  lastActivityAt: number;
  tickCount: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function sanitizeName(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001F\u007F<>]/g, '').trim();
  return (cleaned || 'Player').slice(0, 14);
}

function verifyCoachPasscode(candidate: string | undefined): boolean {
  const expected = process.env['COACH_PASSCODE'] || 'BOKKE2027';
  if (!candidate || typeof candidate !== 'string') return false;
  const a = Buffer.from(candidate.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function generateRoomPin(existingPins: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let pin = '';
    for (let i = 0; i < 6; i++) {
      pin += ROOM_PIN_CHARS[crypto.randomInt(0, ROOM_PIN_CHARS.length)];
    }
    if (!existingPins.has(pin)) return pin;
  }
  return `P${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

export class RoomManager {
  private rooms = new Map<string, RoomInstance>();
  private clientToRoom = new Map<string, string>();
  private tickTimer: NodeJS.Timeout | null = null;
  private lastTickTime = Date.now();

  start(): void {
    if (this.tickTimer) return;
    this.lastTickTime = Date.now();
    this.tickTimer = setInterval(() => this.tickAllRooms(), Math.round(1000 / 30));
  }

  stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  getRoomSummary(pin: string) {
    const room = this.rooms.get(pin.toUpperCase());
    if (!room) return null;
    const takenJerseys = room.players
      .filter((p) => p.controlledByClientId !== null)
      .map((p) => ({ team: p.team, jersey: p.jersey, name: p.controllerName }));
    return {
      pin: room.pin,
      twoTeams: room.config.twoTeams,
      playersPerTeam: room.config.playersPerTeam,
      memberCount: Array.from(room.clients.values()).filter((c) => !c.isHost).length,
      takenJerseys,
    };
  }

  private createRoom(requestedPin?: string): RoomInstance {
    const normalized = requestedPin?.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const pin =
      normalized && normalized.length === 6 && !this.rooms.has(normalized)
        ? normalized
        : generateRoomPin(new Set(this.rooms.keys()));

    const config: RoomConfig = {
      twoTeams: true,
      playersPerTeam: 15,
      formation: 'kickoff',
      zone: 'halfway',
      lineoutSize: 5,
    };

    const initial = generateFormationPositions(config);

    const room: RoomInstance = {
      pin,
      mode: 'LIVE',
      muteAll: false,
      prePauseMuteAll: false,
      prePauseMicState: new Map(),
      recording: false,
      recordBuffer: [],
      replayIndex: 0,
      replayPlaying: false,
      config,
      players: initial.players,
      ball: {
        x: initial.ballX,
        y: initial.ballY,
        z: 0,
        carrierId: initial.ballCarrierId,
        flight: null,
      },
      drawings: [],
      clients: new Map(),
      throwerBlockId: null,
      throwerBlockTicks: 0,
      soundCounter: 0,
      lastSoundEvent: null,
      lastActivityAt: Date.now(),
      tickCount: 0,
    };

    this.rooms.set(pin, room);
    return room;
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private emitSound(room: RoomInstance, type: 'whistle' | 'pass' | 'kick' | 'pickup'): void {
    room.soundCounter += 1;
    room.lastSoundEvent = { id: room.soundCounter, type };
  }

  private buildStatePayload(room: RoomInstance): RoomStatePayload {
    const members: ConnectedMember[] = [];
    for (const c of room.clients.values()) {
      if (c.isHost) continue;
      members.push({
        clientId: c.clientId,
        name: c.name,
        role: c.role === 'coach' ? 'coach' : 'player',
        team: c.team,
        jersey: c.jersey,
        micOn: room.muteAll && c.role === 'player' ? false : c.micOn,
        soundOn: c.soundOn,
      });
    }

    const tvAudioListeners = Array.from(room.clients.values()).filter(
      (c) => c.isHost && c.soundOn,
    ).length;

    if (room.mode === 'REPLAY' && room.recordBuffer.length > 0) {
      const idx = clamp(room.replayIndex, 0, room.recordBuffer.length - 1);
      const snap = room.recordBuffer[idx];
      return {
        pin: room.pin,
        mode: room.mode,
        muteAll: room.muteAll,
        recording: false,
        recordFrameCount: room.recordBuffer.length,
        maxRecordFrames: MAX_RECORD_FRAMES,
        replayIndex: idx,
        replayPlaying: room.replayPlaying,
        config: room.config,
        players: snap.players,
        ball: snap.ball,
        drawings: snap.drawings,
        members,
        tvAudioListeners,
        lastSoundEvent: room.lastSoundEvent,
      };
    }

    return {
      pin: room.pin,
      mode: room.mode,
      muteAll: room.muteAll,
      recording: room.recording,
      recordFrameCount: room.recordBuffer.length,
      maxRecordFrames: MAX_RECORD_FRAMES,
      replayIndex: room.replayIndex,
      replayPlaying: room.replayPlaying,
      config: room.config,
      players: room.players,
      ball: room.ball,
      drawings: room.drawings,
      members,
      tvAudioListeners,
      lastSoundEvent: room.lastSoundEvent,
    };
  }

  private broadcastState(room: RoomInstance): void {
    const payload: ServerMessage = {
      type: 'room:state',
      state: this.buildStatePayload(room),
    };
    const serialized = JSON.stringify(payload);
    for (const client of room.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(serialized);
      }
    }
    room.lastSoundEvent = null;
  }

  handleDisconnect(clientId: string): void {
    const pin = this.clientToRoom.get(clientId);
    if (!pin) return;
    this.clientToRoom.delete(clientId);

    const room = this.rooms.get(pin);
    if (!room) return;

    const session = room.clients.get(clientId);
    if (session) {
      this.releaseJersey(room, clientId);
      room.clients.delete(clientId);
      room.prePauseMicState.delete(clientId);
    }

    room.lastActivityAt = Date.now();
    this.broadcastState(room);
  }

  private releaseJersey(room: RoomInstance, clientId: string): void {
    for (const p of room.players) {
      if (p.controlledByClientId === clientId) {
        p.controlledByClientId = null;
        p.controllerName = null;
        p.vx = 0;
        p.vy = 0;
      }
    }
  }

  private assignJersey(
    room: RoomInstance,
    session: ClientSession,
    team: TeamSide | null,
    jersey: number | null,
  ): { ok: boolean; error?: string } {
    this.releaseJersey(room, session.clientId);

    if (team === null || jersey === null) {
      session.team = null;
      session.jersey = null;
      return { ok: true };
    }

    if (!room.config.twoTeams && team === 'away') {
      return { ok: false, error: 'Away team is disabled in 1-Team mode.' };
    }

    if (jersey < 1 || jersey > room.config.playersPerTeam) {
      return { ok: false, error: `Jersey #${jersey} is outside the active squad size.` };
    }

    const targetId = `${team}-${jersey}`;
    const targetPlayer = room.players.find((p) => p.id === targetId);
    if (!targetPlayer) {
      return { ok: false, error: 'Selected jersey is not on the pitch.' };
    }

    if (targetPlayer.controlledByClientId && targetPlayer.controlledByClientId !== session.clientId) {
      return {
        ok: false,
        error: `Jersey #${jersey} is already taken by ${targetPlayer.controllerName || 'another player'}.`,
      };
    }

    targetPlayer.controlledByClientId = session.clientId;
    targetPlayer.controllerName = session.name;
    session.team = team;
    session.jersey = jersey;
    return { ok: true };
  }

  handleMessage(clientId: string, ws: WebSocket, msg: ClientMessage): void {
    if (msg.type === 'ping') {
      this.send(ws, { type: 'pong' });
      return;
    }

    if (msg.type === 'host:create_or_attach') {
      this.handleDisconnect(clientId);
      const requested = msg.pin?.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const room =
        requested && this.rooms.has(requested)
          ? this.rooms.get(requested)!
          : this.createRoom(requested);

      const session: ClientSession = {
        clientId,
        ws,
        isHost: true,
        role: 'host',
        pin: room.pin,
        name: 'TV Host',
        team: null,
        jersey: null,
        micOn: false,
        soundOn: false,
      };
      room.clients.set(clientId, session);
      room.lastActivityAt = Date.now();
      this.clientToRoom.set(clientId, room.pin);

      this.send(ws, {
        type: 'room:attached',
        pin: room.pin,
        clientId,
        isHost: true,
        role: 'host',
      });
      this.send(ws, { type: 'room:state', state: this.buildStatePayload(room) });
      return;
    }

    if (msg.type === 'member:join') {
      if (msg.role === 'coach' && !verifyCoachPasscode(msg.passcode)) {
        this.send(ws, {
          type: 'room:error',
          code: 'INVALID_PASSCODE',
          message: 'Incorrect coach passcode.',
        });
        return;
      }

      const pin = msg.pin.toUpperCase().replace(/[^A-Z0-9]/g, '');
      let room = this.rooms.get(pin);
      if (!room && msg.createRoom) {
        if (msg.role !== 'coach') {
          this.send(ws, {
            type: 'room:error',
            code: 'FORBIDDEN',
            message: 'Select Coach role with passcode to create a new room from a phone.',
          });
          return;
        }
        if (pin && pin.length !== 6) {
          this.send(ws, {
            type: 'room:error',
            code: 'INVALID_PIN',
            message: 'Custom Room PIN must be exactly 6 letters or numbers.',
          });
          return;
        }
        room = this.createRoom(pin || undefined);
      }

      if (!room) {
        this.send(ws, {
          type: 'room:error',
          code: 'ROOM_NOT_FOUND',
          message: `Room ${pin || 'code'} was not found. Check the PIN on the TV screen.`,
        });
        return;
      }

      this.handleDisconnect(clientId);

      const cleanName = sanitizeName(msg.name);
      const session: ClientSession = {
        clientId,
        ws,
        isHost: false,
        role: msg.role,
        pin: room.pin,
        name: cleanName,
        team: null,
        jersey: null,
        micOn: false,
        soundOn: true,
      };

      room.clients.set(clientId, session);
      this.clientToRoom.set(clientId, room.pin);

      const assignResult = this.assignJersey(room, session, msg.team, msg.jersey);
      if (!assignResult.ok) {
        // Fallback to Observer if requested jersey was taken simultaneously
        session.team = null;
        session.jersey = null;
      }

      room.lastActivityAt = Date.now();
      this.send(ws, {
        type: 'room:attached',
        pin: room.pin,
        clientId,
        isHost: false,
        role: msg.role,
      });
      if (!assignResult.ok && assignResult.error) {
        this.send(ws, {
          type: 'room:error',
          code: 'JERSEY_TAKEN',
          message: `${assignResult.error} Joined as Observer.`,
        });
      }
      this.broadcastState(room);
      return;
    }

    // All remaining actions require an active room session
    const pin = this.clientToRoom.get(clientId);
    if (!pin) return;
    const room = this.rooms.get(pin);
    if (!room) return;
    const session = room.clients.get(clientId);
    if (!session) return;

    room.lastActivityAt = Date.now();

    switch (msg.type) {
      case 'member:select_jersey': {
        if (session.isHost) return;
        const result = this.assignJersey(room, session, msg.team, msg.jersey);
        if (!result.ok && result.error) {
          this.send(ws, { type: 'room:error', code: 'JERSEY_TAKEN', message: result.error });
          return;
        }
        this.broadcastState(room);
        return;
      }

      case 'member:audio_state': {
        if (session.isHost) return;
        session.soundOn = Boolean(msg.soundOn);
        session.micOn = room.muteAll && session.role === 'player' ? false : Boolean(msg.micOn);
        this.broadcastState(room);
        return;
      }

      case 'host:sound_state': {
        if (!session.isHost) return;
        const nextSound = Boolean(msg.soundOn);
        if (session.soundOn !== nextSound) {
          session.soundOn = nextSound;
          this.broadcastState(room);
        }
        return;
      }

      case 'member:voice_chunk': {
        if (session.isHost) return;
        if (room.mode === 'PAUSED' && session.role === 'player') return;
        if (room.muteAll && session.role === 'player') return;
        if (!session.micOn) return;
        if (typeof msg.pcmBase64 !== 'string' || msg.pcmBase64.length === 0 || msg.pcmBase64.length > 28000) {
          return;
        }
        const sampleRate =
          Number.isFinite(msg.sampleRate) && msg.sampleRate >= 8000 && msg.sampleRate <= 48000
            ? Math.round(msg.sampleRate)
            : 16000;

        const outbound = JSON.stringify({
          type: 'member:voice_chunk',
          fromClientId: clientId,
          sampleRate,
          pcmBase64: msg.pcmBase64,
        } satisfies ServerMessage);

        for (const client of room.clients.values()) {
          if (
            client.clientId !== clientId &&
            client.soundOn &&
            client.ws.readyState === client.ws.OPEN
          ) {
            client.ws.send(outbound);
          }
        }
        return;
      }

      case 'rtc:signal': {
        const target = room.clients.get(msg.targetClientId);
        if (target && target.ws.readyState === target.ws.OPEN) {
          this.send(target.ws, {
            type: 'rtc:signal',
            fromClientId: clientId,
            signal: msg.signal,
          });
        }
        return;
      }

      case 'player:move': {
        if (session.isHost || room.mode !== 'LIVE') return;
        const player = this.getControlledPlayer(room, session);
        if (!player) return;
        const rawVx = Number.isFinite(msg.vx) ? msg.vx : 0;
        const rawVy = Number.isFinite(msg.vy) ? msg.vy : 0;
        const mag = Math.hypot(rawVx, rawVy);
        if (mag > 1) {
          player.vx = rawVx / mag;
          player.vy = rawVy / mag;
        } else {
          player.vx = rawVx;
          player.vy = rawVy;
        }
        return;
      }

      case 'player:pass': {
        if (session.isHost || room.mode !== 'LIVE') return;
        const player = this.getControlledPlayer(room, session);
        if (!player) return;
        this.executePass(room, player, msg.direction);
        return;
      }

      case 'player:kick': {
        if (session.isHost || room.mode !== 'LIVE') return;
        const player = this.getControlledPlayer(room, session);
        if (!player) return;
        this.executeKick(room, player, msg.aimX, msg.aimY);
        return;
      }

      case 'player:tap_pitch': {
        if (session.isHost || room.mode !== 'LIVE') return;
        const x = Number.isFinite(msg.x) ? clamp(msg.x, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X) : 0.5;
        const y = Number.isFinite(msg.y) ? clamp(msg.y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y) : 0.5;
        const player = this.getControlledPlayer(room, session);

        if (session.role === 'coach' && !player) {
          // Coach tapping pitch in ball mode places ball cleanly
          room.ball.carrierId = null;
          room.ball.flight = null;
          room.ball.z = 0;
          room.ball.x = x;
          room.ball.y = y;
          this.broadcastState(room);
          return;
        }

        if (player && room.ball.carrierId === player.id) {
          // Quick-pass toward tapped coordinates
          const dist = Math.hypot(x - player.x, y - player.y);
          room.ball.carrierId = null;
          room.throwerBlockId = player.id;
          room.throwerBlockTicks = 12;
          room.ball.flight = {
            kind: 'pass',
            fromX: room.ball.x,
            fromY: room.ball.y,
            toX: x,
            toY: y,
            progress: 0,
            durationSec: clamp(dist / 0.45, 0.22, 0.7),
            peakZ: 0.2,
            throwerId: player.id,
            targetId: null,
          };
          this.emitSound(room, 'pass');
          this.broadcastState(room);
        } else if (session.role === 'coach') {
          room.ball.carrierId = null;
          room.ball.flight = null;
          room.ball.z = 0;
          room.ball.x = x;
          room.ball.y = y;
          this.broadcastState(room);
        }
        return;
      }

      // STRICT SERVER-SIDE COACH AUTHORIZATION CHECK
      case 'coach:set_paused':
      case 'coach:set_mute_all':
      case 'coach:drag_entity':
      case 'coach:add_drawing':
      case 'coach:undo_drawing':
      case 'coach:clear_drawings':
      case 'coach:update_config':
      case 'coach:reset_formation':
      case 'coach:load_play':
      case 'coach:record_start':
      case 'coach:record_stop':
      case 'coach:replay_enter':
      case 'coach:replay_exit':
      case 'coach:replay_toggle_play':
      case 'coach:replay_scrub': {
        if (session.role !== 'coach') {
          this.send(ws, {
            type: 'room:error',
            code: 'FORBIDDEN',
            message: 'Coach permissions required.',
          });
          return;
        }
        this.handleCoachAction(room, msg);
        return;
      }
    }
  }

  private getControlledPlayer(room: RoomInstance, session: ClientSession): PitchPlayer | null {
    if (!session.team || !session.jersey) return null;
    return room.players.find((p) => p.id === `${session.team}-${session.jersey}`) ?? null;
  }

  private executePass(room: RoomInstance, player: PitchPlayer, direction: 'left' | 'right'): void {
    const canGrabLoose =
      !room.ball.carrierId &&
      !room.ball.flight &&
      Math.hypot(room.ball.x - player.x, room.ball.y - player.y) <= 0.048;

    if (room.ball.carrierId !== player.id && !canGrabLoose) return;

    const attackDir = player.team === 'home' ? 1 : -1;
    // Home attacks +X: left is -Y (up), right is +Y (down)
    // Away attacks -X: left is +Y (down), right is -Y (up)
    const lateralSign =
      player.team === 'home'
        ? direction === 'left'
          ? -1
          : 1
        : direction === 'left'
          ? 1
          : -1;

    const teammates = room.players.filter((p) => p.team === player.team && p.id !== player.id);

    let bestTarget: PitchPlayer | null = null;
    let bestScore = Infinity;

    for (const mate of teammates) {
      const lateralDelta = (mate.y - player.y) * lateralSign;
      if (lateralDelta <= 0.012) continue;

      const forwardDelta = (mate.x - player.x) * attackDir;
      const dist = Math.hypot(mate.x - player.x, mate.y - player.y);
      // Strictly favor flat/slightly behind rugby passes; heavily penalize forward teammates (e.g. scrum pack)
      const forwardPenalty = forwardDelta > 0.015 ? forwardDelta * 12 : 0;
      const score = dist + forwardPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestTarget = mate;
      }
    }

    const toX = bestTarget
      ? bestTarget.x
      : clamp(player.x - attackDir * 0.025, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X);
    const toY = bestTarget
      ? bestTarget.y
      : clamp(player.y + lateralSign * 0.11, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y);

    const dist = Math.hypot(toX - player.x, toY - player.y);
    room.ball.carrierId = null;
    room.throwerBlockId = player.id;
    room.throwerBlockTicks = 15;
    room.ball.flight = {
      kind: 'pass',
      fromX: room.ball.x,
      fromY: room.ball.y,
      toX,
      toY,
      progress: 0,
      durationSec: clamp(dist / 0.44, 0.24, 0.72),
      peakZ: 0.22,
      throwerId: player.id,
      targetId: bestTarget?.id ?? null,
    };
    this.emitSound(room, 'pass');
    this.broadcastState(room);
  }

  private executeKick(room: RoomInstance, player: PitchPlayer, aimX: number, aimY: number): void {
    const canGrabLoose =
      !room.ball.carrierId &&
      !room.ball.flight &&
      Math.hypot(room.ball.x - player.x, room.ball.y - player.y) <= 0.048;

    if (room.ball.carrierId !== player.id && !canGrabLoose) return;

    const attackDir = player.team === 'home' ? 1 : -1;
    // Prefer live running velocity on server, or client aim vector from thumbstick
    const runMag = Math.hypot(player.vx, player.vy);
    let dx = runMag >= 0.12 ? player.vx : Number.isFinite(aimX) ? aimX : 0;
    let dy = runMag >= 0.12 ? player.vy : Number.isFinite(aimY) ? aimY : 0;
    const mag = Math.hypot(dx, dy);

    if (mag < 0.12) {
      dx = attackDir;
      dy = 0;
    } else {
      dx /= mag;
      dy /= mag;
    }

    const kickRange = 0.34;
    const toX = clamp(player.x + dx * kickRange, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X);
    const toY = clamp(
      player.y + dy * kickRange * (16 / 9) * 0.72,
      PITCH_BOUNDS.MIN_Y,
      PITCH_BOUNDS.MAX_Y,
    );

    room.ball.carrierId = null;
    room.throwerBlockId = player.id;
    room.throwerBlockTicks = 15;
    room.ball.flight = {
      kind: 'kick',
      fromX: room.ball.x,
      fromY: room.ball.y,
      toX,
      toY,
      progress: 0,
      durationSec: 1.15,
      peakZ: 1.0,
      throwerId: player.id,
      targetId: null,
    };
    this.emitSound(room, 'kick');
    this.broadcastState(room);
  }

  private handleCoachAction(
    room: RoomInstance,
    msg: Extract<ClientMessage, { type: `coach:${string}` }>,
  ): void {
    switch (msg.type) {
      case 'coach:set_paused': {
        if (msg.paused && room.mode !== 'PAUSED') {
          room.prePauseMuteAll = room.muteAll;
          room.prePauseMicState.clear();
          for (const c of room.clients.values()) {
            if (!c.isHost) {
              room.prePauseMicState.set(c.clientId, c.micOn);
              if (c.role === 'player') {
                c.micOn = false;
              }
            }
          }
          room.muteAll = true;
          room.mode = 'PAUSED';
          for (const p of room.players) {
            p.vx = 0;
            p.vy = 0;
          }
          this.emitSound(room, 'whistle');
        } else if (!msg.paused && room.mode === 'PAUSED') {
          room.muteAll = room.prePauseMuteAll;
          for (const c of room.clients.values()) {
            if (!c.isHost && room.prePauseMicState.has(c.clientId)) {
              c.micOn =
                room.muteAll && c.role === 'player'
                  ? false
                  : room.prePauseMicState.get(c.clientId)!;
            }
          }
          room.mode = 'LIVE';
          this.emitSound(room, 'whistle');
        }
        this.broadcastState(room);
        return;
      }

      case 'coach:set_mute_all': {
        room.muteAll = Boolean(msg.muteAll);
        if (room.muteAll) {
          for (const c of room.clients.values()) {
            if (!c.isHost && c.role === 'player') {
              c.micOn = false;
            }
          }
        }
        this.broadcastState(room);
        return;
      }

      case 'coach:drag_entity': {
        if (room.mode === 'REPLAY') return;
        const x = Number.isFinite(msg.x) ? clamp(msg.x, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X) : 0.5;
        const y = Number.isFinite(msg.y) ? clamp(msg.y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y) : 0.5;

        if (msg.entityType === 'ball') {
          room.ball.carrierId = null;
          room.ball.flight = null;
          room.ball.z = 0;
          room.ball.x = x;
          room.ball.y = y;
        } else if (msg.entityType === 'player' && msg.id) {
          const p = room.players.find((pl) => pl.id === msg.id);
          if (p) {
            p.x = x;
            p.y = y;
            p.vx = 0;
            p.vy = 0;
            if (room.ball.carrierId === p.id) {
              const dir = p.team === 'home' ? 1 : -1;
              room.ball.x = clamp(p.x + dir * CARRY_OFFSET_X, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X);
              room.ball.y = clamp(p.y + CARRY_OFFSET_Y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y);
            }
          }
        }
        this.broadcastState(room);
        return;
      }

      case 'coach:add_drawing': {
        const d = msg.drawing;
        if (d.kind === 'arrow') {
          const arrows = room.drawings.filter((item) => item.kind === 'arrow');
          if (arrows.length >= MAX_ARROWS) {
            const firstIdx = room.drawings.findIndex((item) => item.kind === 'arrow');
            if (firstIdx !== -1) room.drawings.splice(firstIdx, 1);
          }
          room.drawings.push({
            id: d.id.slice(0, 40),
            kind: 'arrow',
            x1: clamp(d.x1, 0, 1),
            y1: clamp(d.y1, 0, 1),
            x2: clamp(d.x2, 0, 1),
            y2: clamp(d.y2, 0, 1),
            color: d.color,
          });
        } else if (d.kind === 'stroke') {
          const strokes = room.drawings.filter((item) => item.kind === 'stroke');
          if (strokes.length >= MAX_STROKES) {
            const firstIdx = room.drawings.findIndex((item) => item.kind === 'stroke');
            if (firstIdx !== -1) room.drawings.splice(firstIdx, 1);
          }
          room.drawings.push({
            id: d.id.slice(0, 40),
            kind: 'stroke',
            points: d.points.slice(0, 150).map((pt) => ({
              x: clamp(pt.x, 0, 1),
              y: clamp(pt.y, 0, 1),
            })),
            color: d.color,
          });
        }
        this.broadcastState(room);
        return;
      }

      case 'coach:undo_drawing': {
        room.drawings.pop();
        this.broadcastState(room);
        return;
      }

      case 'coach:clear_drawings': {
        room.drawings = [];
        this.broadcastState(room);
        return;
      }

      case 'coach:update_config': {
        const nextConfig: RoomConfig = {
          twoTeams:
            typeof msg.config.twoTeams === 'boolean' ? msg.config.twoTeams : room.config.twoTeams,
          playersPerTeam:
            typeof msg.config.playersPerTeam === 'number'
              ? clamp(Math.round(msg.config.playersPerTeam), 1, 15)
              : room.config.playersPerTeam,
          formation: msg.config.formation ?? room.config.formation,
          zone: msg.config.zone ?? room.config.zone,
          lineoutSize: msg.config.lineoutSize ?? room.config.lineoutSize,
          customLineoutNumbers:
            msg.config.customLineoutNumbers ?? room.config.customLineoutNumbers,
        };
        room.config = nextConfig;

        // Release any clients holding removed jerseys
        for (const c of room.clients.values()) {
          if (
            c.jersey !== null &&
            (c.jersey > nextConfig.playersPerTeam || (!nextConfig.twoTeams && c.team === 'away'))
          ) {
            c.team = null;
            c.jersey = null;
          }
        }

        if (msg.resetPositions !== false) {
          this.applyFormationReset(room);
        }
        this.broadcastState(room);
        return;
      }

      case 'coach:reset_formation': {
        this.applyFormationReset(room);
        this.emitSound(room, 'whistle');
        this.broadcastState(room);
        return;
      }

      case 'coach:load_play': {
        const nextConfig: RoomConfig = {
          twoTeams:
            typeof msg.config.twoTeams === 'boolean' ? msg.config.twoTeams : room.config.twoTeams,
          playersPerTeam:
            typeof msg.config.playersPerTeam === 'number'
              ? clamp(Math.round(msg.config.playersPerTeam), 1, 15)
              : room.config.playersPerTeam,
          formation: msg.config.formation ?? room.config.formation,
          zone: msg.config.zone ?? room.config.zone,
          lineoutSize: msg.config.lineoutSize ?? room.config.lineoutSize,
          customLineoutNumbers:
            msg.config.customLineoutNumbers ?? room.config.customLineoutNumbers,
        };
        room.config = nextConfig;

        // Release any clients holding removed jerseys
        for (const c of room.clients.values()) {
          if (
            c.jersey !== null &&
            (c.jersey > nextConfig.playersPerTeam || (!nextConfig.twoTeams && c.team === 'away'))
          ) {
            c.team = null;
            c.jersey = null;
          }
        }

        const existingMap = new Map<string, PitchPlayer>();
        for (const p of room.players) existingMap.set(p.id, p);

        // Start from fresh formation so any missing players have valid positions
        const base = generateFormationPositions(nextConfig, room.players);
        const mergedMap = new Map<string, PitchPlayer>();
        for (const p of base.players) mergedMap.set(p.id, p);

        for (const incoming of msg.players.slice(0, 30)) {
          const team: TeamSide = incoming.team === 'away' ? 'away' : 'home';
          if (!nextConfig.twoTeams && team === 'away') continue;
          const jersey = clamp(Math.round(Number(incoming.jersey) || 1), 1, nextConfig.playersPerTeam);
          const id = `${team}-${jersey}`;
          const prev = existingMap.get(id);
          mergedMap.set(id, {
            id,
            team,
            jersey,
            x: Number.isFinite(incoming.x) ? clamp(incoming.x, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X) : 0.5,
            y: Number.isFinite(incoming.y) ? clamp(incoming.y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y) : 0.5,
            vx: 0,
            vy: 0,
            controlledByClientId: prev?.controlledByClientId ?? null,
            controllerName: prev?.controllerName ?? null,
          });
        }

        room.players = Array.from(mergedMap.values());
        room.ball = {
          x: Number.isFinite(msg.ball.x) ? clamp(msg.ball.x, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X) : base.ballX,
          y: Number.isFinite(msg.ball.y) ? clamp(msg.ball.y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y) : base.ballY,
          z: 0,
          carrierId:
            typeof msg.ball.carrierId === 'string' && mergedMap.has(msg.ball.carrierId)
              ? msg.ball.carrierId
              : null,
          flight: null,
        };

        const sanitizeDrawings = (list: TelestratorDrawing[]): TelestratorDrawing[] =>
          list.slice(0, MAX_ARROWS + MAX_STROKES).map((d) =>
            d.kind === 'arrow'
              ? {
                  id: String(d.id || 'arr').slice(0, 40),
                  kind: 'arrow' as const,
                  x1: clamp(Number(d.x1) || 0, 0, 1),
                  y1: clamp(Number(d.y1) || 0, 0, 1),
                  x2: clamp(Number(d.x2) || 0, 0, 1),
                  y2: clamp(Number(d.y2) || 0, 0, 1),
                  color: d.color,
                }
              : {
                  id: String(d.id || 'str').slice(0, 40),
                  kind: 'stroke' as const,
                  points: d.points.slice(0, 150).map((pt) => ({
                    x: clamp(Number(pt.x) || 0, 0, 1),
                    y: clamp(Number(pt.y) || 0, 0, 1),
                  })),
                  color: d.color,
                },
          );

        room.drawings = Array.isArray(msg.drawings) ? sanitizeDrawings(msg.drawings) : [];
        room.throwerBlockId = null;
        room.throwerBlockTicks = 0;

        if (Array.isArray(msg.sequenceFrames) && msg.sequenceFrames.length > 0) {
          const now = Date.now();
          room.recording = false;
          room.recordBuffer = msg.sequenceFrames.slice(0, 540).map((fr, idx) => {
            const framePlayers: PitchPlayer[] = room.players.map((rp) => {
              const match = fr.players.find((fp) => fp.id === rp.id);
              return match
                ? {
                    ...rp,
                    x: clamp(Number(match.x) || rp.x, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X),
                    y: clamp(Number(match.y) || rp.y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y),
                    vx: 0,
                    vy: 0,
                  }
                : { ...rp };
            });
            return {
              tick: idx,
              timestampMs: now + idx * 33,
              players: framePlayers,
              ball: {
                x: clamp(Number(fr.ball.x) || 0.5, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X),
                y: clamp(Number(fr.ball.y) || 0.5, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y),
                z: clamp(Number(fr.ball.z) || 0, 0, 1.2),
                carrierId:
                  typeof fr.ball.carrierId === 'string' && mergedMap.has(fr.ball.carrierId)
                    ? fr.ball.carrierId
                    : null,
                flight: null,
              },
              drawings: Array.isArray(fr.drawings) ? sanitizeDrawings(fr.drawings) : [],
            };
          });
          if (msg.autoPlay) {
            room.mode = 'REPLAY';
            room.replayIndex = 0;
            room.replayPlaying = true;
          } else {
            room.mode = 'LIVE';
            room.replayIndex = 0;
            room.replayPlaying = false;
          }
        } else {
          room.mode = 'LIVE';
          room.replayPlaying = false;
        }

        this.emitSound(room, 'whistle');
        this.broadcastState(room);
        return;
      }

      case 'coach:record_start': {
        room.recordBuffer = [];
        room.recording = true;
        room.replayIndex = 0;
        room.replayPlaying = false;
        if (room.mode === 'REPLAY') room.mode = 'LIVE';
        this.broadcastState(room);
        return;
      }

      case 'coach:record_stop': {
        room.recording = false;
        this.broadcastState(room);
        return;
      }

      case 'coach:replay_enter': {
        if (room.recordBuffer.length === 0) return;
        room.recording = false;
        room.mode = 'REPLAY';
        room.replayIndex = 0;
        room.replayPlaying = true;
        this.broadcastState(room);
        return;
      }

      case 'coach:replay_exit': {
        if (room.mode === 'REPLAY') {
          room.mode = 'LIVE';
          room.replayPlaying = false;
        }
        this.broadcastState(room);
        return;
      }

      case 'coach:replay_toggle_play': {
        if (room.mode !== 'REPLAY') return;
        room.replayPlaying = Boolean(msg.playing);
        if (room.replayPlaying && room.replayIndex >= room.recordBuffer.length - 1) {
          room.replayIndex = 0;
        }
        this.broadcastState(room);
        return;
      }

      case 'coach:replay_scrub': {
        if (room.mode !== 'REPLAY' || room.recordBuffer.length === 0) return;
        room.replayPlaying = false;
        room.replayIndex = clamp(Math.round(msg.index), 0, room.recordBuffer.length - 1);
        this.broadcastState(room);
        return;
      }
    }
  }

  private applyFormationReset(room: RoomInstance): void {
    const next = generateFormationPositions(room.config, room.players);
    room.players = next.players;
    room.ball = {
      x: next.ballX,
      y: next.ballY,
      z: 0,
      carrierId: next.ballCarrierId,
      flight: null,
    };
    room.throwerBlockId = null;
    room.throwerBlockTicks = 0;
  }

  private tickAllRooms(): void {
    const now = Date.now();
    const dt = Math.min(0.1, Math.max(0.01, (now - this.lastTickTime) / 1000));
    this.lastTickTime = now;

    for (const [pin, room] of this.rooms.entries()) {
      // Expire idle rooms with zero clients after 2 hours
      if (room.clients.size === 0 && now - room.lastActivityAt > 2 * 60 * 60 * 1000) {
        this.rooms.delete(pin);
        continue;
      }

      if (room.clients.size === 0) continue;

      room.tickCount += 1;
      let shouldBroadcast = false;

      if (room.mode === 'LIVE') {
        if (room.throwerBlockTicks > 0) {
          room.throwerBlockTicks -= 1;
          if (room.throwerBlockTicks === 0) {
            room.throwerBlockId = null;
          }
        }

        // Move active controlled players
        for (const player of room.players) {
          if (Math.abs(player.vx) > 0.001 || Math.abs(player.vy) > 0.001) {
            player.x = clamp(
              player.x + player.vx * SPRINT_SPEED_X * dt,
              PITCH_BOUNDS.MIN_X,
              PITCH_BOUNDS.MAX_X,
            );
            player.y = clamp(
              player.y + player.vy * SPRINT_SPEED_Y * dt,
              PITCH_BOUNDS.MIN_Y,
              PITCH_BOUNDS.MAX_Y,
            );
            shouldBroadcast = true;
          }
        }

        // Ball flight or carry update
        if (room.ball.flight) {
          const fl = room.ball.flight;
          fl.progress += dt / fl.durationSec;
          const t = Math.min(1, fl.progress);
          room.ball.x = fl.fromX + (fl.toX - fl.fromX) * t;
          room.ball.y = fl.fromY + (fl.toY - fl.fromY) * t;
          room.ball.z = 4 * fl.peakZ * t * (1 - t);

          // Mid-flight catch when low enough (skip immediate launch window so adjacent pack players don't steal passes/kicks)
          const canCheckCatch =
            fl.kind === 'kick' ? t >= 0.25 && room.ball.z <= 0.35 : t >= 0.2 && room.ball.z <= 0.35;
          if (canCheckCatch) {
            const catcher = this.findNearestPlayerInRange(
              room,
              room.ball.x,
              room.ball.y,
              PICKUP_RADIUS,
              t < 0.55 ? fl.throwerId : null,
              fl.kind === 'pass' && fl.targetId && t < 0.75 ? fl.targetId : undefined,
            );
            if (catcher) {
              room.ball.carrierId = catcher.id;
              room.ball.flight = null;
              room.ball.z = 0;
              this.emitSound(room, 'pickup');
            }
          }

          if (room.ball.flight && t >= 1) {
            room.ball.flight = null;
            room.ball.z = 0;
          }
          shouldBroadcast = true;
        } else if (room.ball.carrierId) {
          const carrier = room.players.find((p) => p.id === room.ball.carrierId);
          if (carrier) {
            const dir = carrier.team === 'home' ? 1 : -1;
            const nextBx = clamp(carrier.x + dir * CARRY_OFFSET_X, PITCH_BOUNDS.MIN_X, PITCH_BOUNDS.MAX_X);
            const nextBy = clamp(carrier.y + CARRY_OFFSET_Y, PITCH_BOUNDS.MIN_Y, PITCH_BOUNDS.MAX_Y);
            if (room.ball.x !== nextBx || room.ball.y !== nextBy) {
              room.ball.x = nextBx;
              room.ball.y = nextBy;
              shouldBroadcast = true;
            }
          } else {
            room.ball.carrierId = null;
            shouldBroadcast = true;
          }
        } else {
          // Loose ball auto-pickup check
          const picker = this.findNearestPlayerInRange(
            room,
            room.ball.x,
            room.ball.y,
            PICKUP_RADIUS,
            room.throwerBlockId,
          );
          if (picker) {
            room.ball.carrierId = picker.id;
            room.ball.z = 0;
            this.emitSound(room, 'pickup');
            shouldBroadcast = true;
          }
        }

        // Capture 30Hz snapshot if recording
        if (room.recording) {
          room.recordBuffer.push({
            tick: room.recordBuffer.length,
            timestampMs: now,
            players: room.players.map((p) => ({ ...p })),
            ball: {
              ...room.ball,
              flight: room.ball.flight ? { ...room.ball.flight } : null,
            },
            drawings: room.drawings.map((d) =>
              d.kind === 'stroke'
                ? { ...d, points: d.points.map((pt) => ({ ...pt })) }
                : { ...d },
            ),
          });
          if (room.recordBuffer.length >= MAX_RECORD_FRAMES) {
            room.recording = false;
          }
          shouldBroadcast = true;
        }
      } else if (room.mode === 'REPLAY' && room.replayPlaying && room.recordBuffer.length > 0) {
        if (room.replayIndex < room.recordBuffer.length - 1) {
          room.replayIndex += 1;
        } else {
          room.replayPlaying = false;
        }
        shouldBroadcast = true;
      }

      if (shouldBroadcast) {
        this.broadcastState(room);
      }
    }
  }

  private findNearestPlayerInRange(
    room: RoomInstance,
    bx: number,
    by: number,
    radius: number,
    excludePlayerId: string | null,
    onlyPlayerId?: string,
  ): PitchPlayer | null {
    let closest: PitchPlayer | null = null;
    let minDist = radius;
    for (const p of room.players) {
      if (p.id === excludePlayerId) continue;
      if (onlyPlayerId && p.id !== onlyPlayerId) continue;
      const dist = Math.hypot(p.x - bx, p.y - by);
      if (dist <= minDist) {
        minDist = dist;
        closest = p;
      }
    }
    return closest;
  }
}
