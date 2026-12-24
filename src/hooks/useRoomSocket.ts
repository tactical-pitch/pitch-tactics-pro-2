import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, RoomStatePayload, ServerMessage, UserRole } from '../shared/types';

export interface SocketAttachment {
  pin: string;
  clientId: string;
  isHost: boolean;
  role: UserRole | 'host';
}

export function useRoomSocket(options?: {
  onRtcSignal?: (fromClientId: string, signal: unknown) => void;
  onVoiceChunk?: (fromClientId: string, sampleRate: number, pcmBase64: string) => void;
}) {
  const wsRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<ClientMessage[]>([]);
  const lastAttachMsgRef = useRef<ClientMessage | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const pongTimeoutRef = useRef<number | null>(null);
  const disposedRef = useRef(false);

  const onRtcSignalRef = useRef(options?.onRtcSignal);
  onRtcSignalRef.current = options?.onRtcSignal;
  const onVoiceChunkRef = useRef(options?.onVoiceChunk);
  onVoiceChunkRef.current = options?.onVoiceChunk;

  const [connected, setConnected] = useState(false);
  const [attachment, setAttachment] = useState<SocketAttachment | null>(null);
  const [roomState, setRoomState] = useState<RoomStatePayload | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (pongTimeoutRef.current) {
      window.clearTimeout(pongTimeoutRef.current);
      pongTimeoutRef.current = null;
    }
  }, []);

  const flushQueue = useCallback((ws: WebSocket) => {
    while (queueRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
      const msg = queueRef.current.shift()!;
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const connect = useCallback(() => {
    if (disposedRef.current) return;
    if (
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    const sendHeartbeat = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: 'ping' }));
      if (pongTimeoutRef.current) window.clearTimeout(pongTimeoutRef.current);
      pongTimeoutRef.current = window.setTimeout(() => {
        if (wsRef.current === ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      }, 5000);
    };

    ws.onopen = () => {
      if (wsRef.current !== ws) {
        ws.close();
        return;
      }
      setConnected(true);
      const hasQueuedAttach = queueRef.current.some(
        (m) => m.type === 'host:create_or_attach' || m.type === 'member:join',
      );
      if (lastAttachMsgRef.current && !hasQueuedAttach) {
        ws.send(JSON.stringify(lastAttachMsgRef.current));
      }
      flushQueue(ws);

      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = window.setInterval(sendHeartbeat, 12000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as ServerMessage;
        if (msg.type === 'pong') {
          if (pongTimeoutRef.current) {
            window.clearTimeout(pongTimeoutRef.current);
            pongTimeoutRef.current = null;
          }
          return;
        }
        if (msg.type === 'room:attached') {
          setAttachment({
            pin: msg.pin,
            clientId: msg.clientId,
            isHost: msg.isHost,
            role: msg.role,
          });
          setErrorMessage(null);
        } else if (msg.type === 'room:state') {
          setRoomState(msg.state);
        } else if (msg.type === 'room:error') {
          if (
            msg.code === 'ROOM_NOT_FOUND' ||
            msg.code === 'INVALID_PASSCODE' ||
            msg.code === 'FORBIDDEN'
          ) {
            lastAttachMsgRef.current = null;
            setAttachment(null);
            setRoomState(null);
          }
          setErrorMessage(msg.message);
        } else if (msg.type === 'rtc:signal') {
          onRtcSignalRef.current?.(msg.fromClientId, msg.signal);
        } else if (msg.type === 'member:voice_chunk') {
          onVoiceChunkRef.current?.(msg.fromClientId, msg.sampleRate, msg.pcmBase64);
        }
      } catch {
        // Ignore malformed packets
      }
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        setConnected(false);
        clearTimers();
        if (!disposedRef.current) {
          reconnectTimerRef.current = window.setTimeout(() => {
            connect();
          }, 1200);
        }
      }
    };

    ws.onerror = () => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    };
  }, [clearTimers, flushQueue]);

  useEffect(() => {
    disposedRef.current = false;
    connect();

    const handleWake = () => {
      if (document.visibilityState === 'hidden') return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        connect();
      } else if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
        if (pongTimeoutRef.current) window.clearTimeout(pongTimeoutRef.current);
        pongTimeoutRef.current = window.setTimeout(() => {
          if (wsRef.current === ws && ws.readyState === WebSocket.OPEN) {
            ws.close();
          }
        }, 3500);
      }
    };

    document.addEventListener('visibilitychange', handleWake);
    window.addEventListener('online', handleWake);
    window.addEventListener('focus', handleWake);

    return () => {
      disposedRef.current = true;
      document.removeEventListener('visibilitychange', handleWake);
      window.removeEventListener('online', handleWake);
      window.removeEventListener('focus', handleWake);
      clearTimers();
      wsRef.current?.close();
    };
  }, [clearTimers, connect]);

  const send = useCallback((msg: ClientMessage) => {
    if (msg.type === 'host:create_or_attach' || msg.type === 'member:join') {
      lastAttachMsgRef.current = msg;
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    } else {
      // Drop high-frequency movement/voice frames while disconnected so stale queues don't burst
      if (msg.type !== 'player:move' && msg.type !== 'member:voice_chunk') {
        queueRef.current.push(msg);
      }
    }
  }, []);

  const clearError = useCallback(() => setErrorMessage(null), []);

  const resetSession = useCallback(() => {
    lastAttachMsgRef.current = null;
    queueRef.current = [];
    setAttachment(null);
    setRoomState(null);
    setErrorMessage(null);
    wsRef.current?.close();
  }, []);

  return {
    connected,
    attachment,
    roomState,
    errorMessage,
    clearError,
    send,
    resetSession,
  };
}
