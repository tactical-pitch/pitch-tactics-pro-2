import type { ConnectedMember } from '../shared/types';

let sharedAudioCtx: AudioContext | null = null;
const activePlaybackUnlockers = new Set<() => void>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!sharedAudioCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export function unlockAudio(): void {
  const ctx = getAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    try {
      // 1-sample silent buffer unlocks Web Audio on iOS Safari & mobile Chrome
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore
    }
  }
  for (const fn of activePlaybackUnlockers) {
    try {
      fn();
    } catch {
      // Ignore
    }
  }
}

export async function playTacticalSound(
  type: 'whistle' | 'pass' | 'kick' | 'pickup',
): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return;
    }
  }
  if (ctx.state !== 'running') return;

  const now = ctx.currentTime;
  const gain = ctx.createGain();
  gain.connect(ctx.destination);

  if (type === 'whistle') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2850, now);
    osc.frequency.setValueAtTime(3040, now + 0.08);
    osc.frequency.setValueAtTime(2880, now + 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.31);
  } else if (type === 'pass') {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(250, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.09);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.12);
  } else if (type === 'kick') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.16);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.2);
  } else if (type === 'pickup') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(430, now);
    osc.frequency.exponentialRampToValueAtTime(600, now + 0.06);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.09);
  }
}

interface PeerEntry {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingIce: RTCIceCandidateInit[];
  audioEl: HTMLAudioElement | null;
  remoteStream: MediaStream | null;
  autoplayBlocked: boolean;
  fallbackSource: MediaStreamAudioSourceNode | null;
  fallbackGain: GainNode | null;
  prevInboundBytes: number;
  prevOutboundBytes: number;
  remoteAudioVerified: boolean;
  outboundVerified: boolean;
}

export interface SquadVoiceOptions {
  sendSignal: (targetClientId: string, signal: unknown) => void;
  onVoiceChunk?: (sampleRate: number, pcmBase64: string) => void;
  onMicLevel?: (level: number) => void;
  onPlaybackBlocked?: (blocked: boolean) => void;
}

export interface MicEnableResult {
  ok: boolean;
  error?: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToInt16(b64: string): Int16Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  const targetRate = 16000;
  if (inputRate <= targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

function describeMediaError(err: unknown): string {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Microphone requires an HTTPS connection.';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Browser does not support microphone capture.';
  }
  const name = err instanceof DOMException ? err.name : (err as { name?: string })?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'Mic permission blocked — allow microphone in browser settings.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone detected on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Microphone is currently in use by another app.';
    default:
      return 'Could not access microphone on this device.';
  }
}

export class SquadVoiceManager {
  private localStream: MediaStream | null = null;
  private peers = new Map<string, PeerEntry>();
  private sendSignal: (targetClientId: string, signal: unknown) => void;
  private onVoiceChunk?: (sampleRate: number, pcmBase64: string) => void;
  private onMicLevel?: (level: number) => void;
  private onPlaybackBlocked?: (blocked: boolean) => void;
  private soundEnabled = true;
  private micEnabled = false;
  private selfId = '';
  private roomMembers: ConnectedMember[] = [];
  private extraListeners = 0;
  private statsTimer: number | null = null;

  // Mic capture & level metering nodes
  private micSourceNode: MediaStreamAudioSourceNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micSilentGain: GainNode | null = null;
  private levelRafId: number | null = null;
  private voiceGateHangoverUntil = 0;

  // Fallback PCM playback jitter buffer per remote peer
  private peerNextPlayTime = new Map<string, number>();

  private unlockHandler = () => {
    this.unlockPlayback();
  };

  constructor(options: SquadVoiceOptions) {
    this.sendSignal = options.sendSignal;
    this.onVoiceChunk = options.onVoiceChunk;
    this.onMicLevel = options.onMicLevel;
    this.onPlaybackBlocked = options.onPlaybackBlocked;
    activePlaybackUnlockers.add(this.unlockHandler);

    if (typeof window !== 'undefined') {
      this.statsTimer = window.setInterval(() => {
        this.verifyRtcStreams().catch(() => {});
      }, 1500);
    }
  }

  private async verifyRtcStreams(): Promise<void> {
    const memberMap = new Map(this.roomMembers.map((m) => [m.clientId, m]));

    for (const [peerId, entry] of this.peers.entries()) {
      if (entry.pc.connectionState !== 'connected') {
        entry.remoteAudioVerified = false;
        entry.outboundVerified = false;
        continue;
      }

      try {
        const stats = await entry.pc.getStats();
        let inboundBytes = 0;
        let outboundBytes = 0;
        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            inboundBytes += Number(report.bytesReceived || 0);
          } else if (report.type === 'outbound-rtp' && report.kind === 'audio') {
            outboundBytes += Number(report.bytesSent || 0);
          }
        });

        const peerMember = memberMap.get(peerId);
        const ctx = getAudioContext();
        const fallbackAudible = Boolean(entry.fallbackSource) && ctx?.state === 'running';
        const canPlayElement = !entry.autoplayBlocked || fallbackAudible;
        if (peerMember?.micOn && inboundBytes > entry.prevInboundBytes) {
          if (canPlayElement) {
            entry.remoteAudioVerified = true;
          } else {
            entry.remoteAudioVerified = false;
            if (this.soundEnabled) {
              this.onPlaybackBlocked?.(true);
            }
          }
        } else if (!peerMember?.micOn) {
          entry.remoteAudioVerified = false;
        }
        entry.prevInboundBytes = inboundBytes;

        const audioTransceiver = entry.pc
          .getTransceivers()
          .find((t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');
        const sendingDir =
          audioTransceiver?.currentDirection === 'sendrecv' ||
          audioTransceiver?.currentDirection === 'sendonly';
        if (this.micEnabled && sendingDir && outboundBytes > entry.prevOutboundBytes) {
          entry.outboundVerified = true;
        } else {
          entry.outboundVerified = false;
        }
        entry.prevOutboundBytes = outboundBytes;
      } catch {
        entry.remoteAudioVerified = false;
        entry.outboundVerified = false;
      }
    }
  }

  unlockPlayback(): void {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'running') {
      this.onPlaybackBlocked?.(false);
    }

    for (const entry of this.peers.values()) {
      if (entry.fallbackGain) {
        entry.fallbackGain.gain.value = this.soundEnabled ? 1 : 0;
      }
      if (entry.audioEl && entry.audioEl.srcObject) {
        if (entry.autoplayBlocked) {
          entry.audioEl.muted = !this.soundEnabled;
          entry.audioEl
            .play()
            .then(() => {
              entry.autoplayBlocked = false;
              this.detachFallbackSource(entry);
              this.onPlaybackBlocked?.(false);
            })
            .catch(() => {
              // Keep muted element pumping WebRTC decoder while fallbackSource plays audio
              if (entry.audioEl) {
                entry.audioEl.muted = true;
                entry.audioEl.play().catch(() => {});
              }
            });
        } else if (entry.audioEl.paused) {
          entry.audioEl.play().catch(() => {});
        }
      }
    }
  }

  setSoundEnabled(enabled: boolean): void {
    this.soundEnabled = enabled;
    for (const entry of this.peers.values()) {
      if (entry.fallbackGain) {
        entry.fallbackGain.gain.value = enabled ? 1 : 0;
      }
      if (entry.audioEl) {
        if (!entry.autoplayBlocked) {
          entry.audioEl.muted = !enabled;
          if (enabled && entry.audioEl.paused && entry.audioEl.srcObject) {
            entry.audioEl.play().catch(() => {});
          }
        }
      }
    }
  }

  syncPeers(
    members: ConnectedMember[],
    selfId: string,
    options?: { forceInitiateAll?: boolean; extraListeners?: number },
  ): void {
    this.roomMembers = members;
    if (selfId) {
      this.selfId = selfId;
    }
    if (typeof options?.extraListeners === 'number') {
      this.extraListeners = options.extraListeners;
    }
    const activeIds = new Set(members.map((m) => m.clientId));

    // Clean up departed peers
    for (const peerId of Array.from(this.peers.keys())) {
      if (!activeIds.has(peerId) || peerId === this.selfId) {
        this.closePeer(peerId);
      }
    }

    if (!this.selfId) return;

    const anyAudioInterest =
      this.micEnabled ||
      Boolean(options?.forceInitiateAll) ||
      members.some((m) => m.clientId !== this.selfId && m.micOn);

    if (!anyAudioInterest) return;

    for (const member of members) {
      if (member.clientId === this.selfId) continue;
      const shouldInitiate = Boolean(options?.forceInitiateAll) || this.selfId > member.clientId;
      if (!this.peers.has(member.clientId) && shouldInitiate) {
        this.createPeerEntry(member.clientId, true);
      }
    }
  }

  async setMicEnabled(
    enabled: boolean,
    members: ConnectedMember[],
    selfId: string,
  ): Promise<MicEnableResult> {
    this.roomMembers = members;
    if (selfId) this.selfId = selfId;

    if (!enabled) {
      this.disableMicCapture();
      return { ok: true };
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return { ok: false, error: 'Microphone requires an HTTPS connection.' };
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return { ok: false, error: 'Browser does not support microphone capture.' };
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (constraintErr) {
        const name = constraintErr instanceof DOMException ? constraintErr.name : '';
        if (name === 'OverconstrainedError' || name === 'TypeError') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw constraintErr;
        }
      }

      this.stopCapturePipeline();
      this.localStream = stream;
      this.micEnabled = true;

      this.startCapturePipeline(stream);

      // Ensure connections exist to every peer and attach/renegotiate tracks
      for (const member of members) {
        if (member.clientId === selfId) continue;
        const existing = this.peers.get(member.clientId);
        if (existing) {
          await this.attachLocalTracks(existing, member.clientId);
        } else if (selfId > member.clientId) {
          this.createPeerEntry(member.clientId, true);
        }
      }

      return { ok: true };
    } catch (err) {
      this.disableMicCapture();
      return { ok: false, error: describeMediaError(err) };
    }
  }

  private disableMicCapture(): void {
    this.micEnabled = false;
    this.stopCapturePipeline();
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        track.stop();
      }
      this.localStream = null;
    }
    for (const entry of this.peers.values()) {
      entry.outboundVerified = false;
      for (const sender of entry.pc.getSenders()) {
        if (sender.track && sender.track.kind === 'audio') {
          sender.replaceTrack(null).catch(() => {});
        }
      }
    }
    this.onMicLevel?.(0);
  }

  private startCapturePipeline(stream: MediaStream): void {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;

      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(analyser);
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      const levelBins = new Uint8Array(analyser.frequencyBinCount);
      const updateLevel = () => {
        if (!this.micEnabled || !this.micAnalyser) return;
        this.micAnalyser.getByteTimeDomainData(levelBins);
        let sumSq = 0;
        for (let i = 0; i < levelBins.length; i++) {
          const norm = (levelBins[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / levelBins.length);
        this.onMicLevel?.(Math.min(1, rms * 4.5));
        this.levelRafId = window.requestAnimationFrame(updateLevel);
      };
      this.levelRafId = window.requestAnimationFrame(updateLevel);

      processor.onaudioprocess = (event) => {
        if (!this.micEnabled || !this.onVoiceChunk) return;
        if (!this.needsRelayFallback()) return;

        const input = event.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          sumSq += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSq / input.length);
        const now = performance.now();
        if (rms >= 0.004) {
          this.voiceGateHangoverUntil = now + 350;
        }
        if (now > this.voiceGateHangoverUntil) return;

        const downsampled = downsampleTo16k(input, ctx.sampleRate);
        const bytes = new Uint8Array(
          downsampled.buffer,
          downsampled.byteOffset,
          downsampled.byteLength,
        );
        this.onVoiceChunk(16000, uint8ToBase64(bytes));
      };

      this.micSourceNode = source;
      this.micAnalyser = analyser;
      this.micProcessor = processor;
      this.micSilentGain = silentGain;
    } catch {
      // Capture metering/fallback is optional if browser blocks ScriptProcessor
    }
  }

  private stopCapturePipeline(): void {
    if (this.levelRafId !== null) {
      window.cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    try {
      this.micProcessor?.disconnect();
      this.micAnalyser?.disconnect();
      this.micSourceNode?.disconnect();
      this.micSilentGain?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    if (this.micProcessor) {
      this.micProcessor.onaudioprocess = null;
    }
    this.micProcessor = null;
    this.micAnalyser = null;
    this.micSourceNode = null;
    this.micSilentGain = null;
  }

  private needsRelayFallback(): boolean {
    if (this.extraListeners > 0) return true;
    for (const member of this.roomMembers) {
      if (member.clientId === this.selfId || !member.soundOn) continue;
      const peer = this.peers.get(member.clientId);
      if (!peer || peer.pc.connectionState !== 'connected' || !peer.outboundVerified) {
        return true;
      }
    }
    return false;
  }

  private isPeerRtcReceivingAudio(peerId: string): boolean {
    const entry = this.peers.get(peerId);
    return Boolean(entry && entry.pc.connectionState === 'connected' && entry.remoteAudioVerified);
  }

  handleVoiceChunk(fromClientId: string, sampleRate: number, pcmBase64: string): void {
    if (!this.soundEnabled) return;
    if (this.isPeerRtcReceivingAudio(fromClientId)) return;

    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            this.onPlaybackBlocked?.(false);
          }
        })
        .catch(() => {
          this.onPlaybackBlocked?.(true);
        });
      this.onPlaybackBlocked?.(true);
      return;
    }
    if (ctx.state !== 'running') {
      this.onPlaybackBlocked?.(true);
      return;
    }
    this.onPlaybackBlocked?.(false);

    try {
      const int16 = base64ToInt16(pcmBase64);
      if (int16.length === 0) return;

      const audioBuffer = ctx.createBuffer(1, int16.length, sampleRate);
      const channel = audioBuffer.getChannelData(0);
      for (let i = 0; i < int16.length; i++) {
        channel[i] = int16[i] / 32768;
      }

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      const gain = ctx.createGain();
      gain.gain.value = 1.15;
      src.connect(gain);
      gain.connect(ctx.destination);

      const now = ctx.currentTime;
      const prevEnd = this.peerNextPlayTime.get(fromClientId) ?? 0;
      const startAt = prevEnd < now || prevEnd - now > 0.35 ? now + 0.03 : prevEnd;
      src.start(startAt);
      this.peerNextPlayTime.set(fromClientId, startAt + audioBuffer.duration);
    } catch {
      // Ignore malformed audio packets
    }
  }

  private async negotiatePeer(peerId: string, entry: PeerEntry): Promise<void> {
    if (entry.makingOffer || entry.pc.signalingState !== 'stable') return;
    try {
      entry.makingOffer = true;
      await entry.pc.setLocalDescription();
      if (entry.pc.localDescription) {
        this.sendSignal(peerId, { type: 'sdp', description: entry.pc.localDescription });
      }
    } catch {
      // Ignore transient negotiation race
    } finally {
      entry.makingOffer = false;
    }
  }

  private async attachLocalTracks(entry: PeerEntry, peerId?: string): Promise<void> {
    if (!this.localStream) return;
    const track = this.localStream.getAudioTracks()[0];
    if (!track) return;

    const transceivers = entry.pc.getTransceivers();
    const audioTransceiver = transceivers.find(
      (t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio',
    );

    if (audioTransceiver) {
      await audioTransceiver.sender.replaceTrack(track);
      const needsRenegotiation =
        audioTransceiver.currentDirection !== 'sendrecv' &&
        audioTransceiver.currentDirection !== 'sendonly';
      if (audioTransceiver.direction === 'recvonly' || audioTransceiver.direction === 'inactive') {
        audioTransceiver.direction = 'sendrecv';
      }
      if (needsRenegotiation && peerId && entry.pc.signalingState === 'stable') {
        await this.negotiatePeer(peerId, entry);
      }
      return;
    }

    entry.pc.addTrack(track, this.localStream);
  }

  private attachFallbackSource(entry: PeerEntry, stream: MediaStream): void {
    this.detachFallbackSource(entry);
    const ctx = getAudioContext();
    if (!ctx) {
      this.onPlaybackBlocked?.(true);
      return;
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    try {
      const src = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = this.soundEnabled ? 1 : 0;
      src.connect(gain);
      gain.connect(ctx.destination);
      entry.fallbackSource = src;
      entry.fallbackGain = gain;
      if (ctx.state !== 'running') {
        this.onPlaybackBlocked?.(true);
      }
    } catch {
      this.onPlaybackBlocked?.(true);
    }
  }

  private detachFallbackSource(entry: PeerEntry): void {
    try {
      entry.fallbackSource?.disconnect();
      entry.fallbackGain?.disconnect();
    } catch {
      // Ignore
    }
    entry.fallbackSource = null;
    entry.fallbackGain = null;
  }

  private createPeerEntry(peerId: string, createSendRecvTransceiver: boolean): PeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
      ],
    });

    const entry: PeerEntry = {
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingIce: [],
      audioEl: null,
      remoteStream: null,
      autoplayBlocked: false,
      fallbackSource: null,
      fallbackGain: null,
      prevInboundBytes: 0,
      prevOutboundBytes: 0,
      remoteAudioVerified: false,
      outboundVerified: false,
    };

    this.peers.set(peerId, entry);

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    } else if (createSendRecvTransceiver) {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    pc.onnegotiationneeded = async () => {
      await this.negotiatePeer(peerId, entry);
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal(peerId, { type: 'ice', candidate: event.candidate });
      }
    };

    pc.ontrack = (event) => {
      const remoteStream = event.streams[0] ?? new MediaStream([event.track]);
      entry.remoteStream = remoteStream;

      let audio = entry.audioEl;
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        audio.style.display = 'none';
        document.body.appendChild(audio);
        entry.audioEl = audio;
      }
      audio.srcObject = remoteStream;
      audio.muted = !this.soundEnabled;
      entry.autoplayBlocked = false;
      this.detachFallbackSource(entry);

      audio.play().catch(() => {
        entry.autoplayBlocked = true;
        // Keep muted element active so Chromium decodes incoming WebRTC audio,
        // while routing audible playback through the already-unlocked Web Audio context.
        if (entry.audioEl) {
          entry.audioEl.muted = true;
          entry.audioEl.play().catch(() => {});
        }
        this.attachFallbackSource(entry, remoteStream);
      });
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closePeer(peerId);
      }
    };

    return entry;
  }

  async handleSignal(fromClientId: string, rawSignal: unknown): Promise<void> {
    if (!rawSignal || typeof rawSignal !== 'object') return;
    const signal = rawSignal as {
      type?: string;
      description?: RTCSessionDescriptionInit;
      candidate?: RTCIceCandidateInit;
    };

    const entry = this.createPeerEntry(fromClientId, false);
    const { pc } = entry;
    const polite = this.selfId ? this.selfId < fromClientId : true;

    try {
      if (signal.type === 'sdp' && signal.description) {
        const description = signal.description;
        const readyForOffer =
          !entry.makingOffer &&
          (pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending);
        const offerCollision = description.type === 'offer' && !readyForOffer;

        entry.ignoreOffer = !polite && offerCollision;
        if (entry.ignoreOffer) return;

        entry.isSettingRemoteAnswerPending = description.type === 'answer';
        await pc.setRemoteDescription(new RTCSessionDescription(description));
        entry.isSettingRemoteAnswerPending = false;

        while (entry.pendingIce.length > 0) {
          const cand = entry.pendingIce.shift()!;
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch {
            // Ignore stale ICE
          }
        }

        if (description.type === 'offer') {
          await this.attachLocalTracks(entry);
          await pc.setLocalDescription();
          if (pc.localDescription) {
            this.sendSignal(fromClientId, { type: 'sdp', description: pc.localDescription });
          }
        }
      } else if (signal.type === 'ice' && signal.candidate) {
        if (!pc.remoteDescription) {
          entry.pendingIce.push(signal.candidate);
        } else {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } catch {
            if (!entry.ignoreOffer) {
              // Ignore stale candidate
            }
          }
        }
      }
    } catch {
      entry.isSettingRemoteAnswerPending = false;
    }
  }

  private closePeer(peerId: string): void {
    const entry = this.peers.get(peerId);
    if (entry) {
      this.detachFallbackSource(entry);
      entry.pc.onnegotiationneeded = null;
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
      if (entry.audioEl) {
        entry.audioEl.srcObject = null;
        entry.audioEl.remove();
        entry.audioEl = null;
      }
      this.peers.delete(peerId);
    }
    this.peerNextPlayTime.delete(peerId);
  }

  destroy(): void {
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    activePlaybackUnlockers.delete(this.unlockHandler);
    this.disableMicCapture();
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
    this.peerNextPlayTime.clear();
  }
}
