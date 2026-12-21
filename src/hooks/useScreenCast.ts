import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface PresentationConnectionLike {
  state: 'connecting' | 'connected' | 'closed' | 'terminated';
  terminate?: () => void;
  close?: () => void;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface PresentationRequestLike {
  start: () => Promise<PresentationConnectionLike>;
}

type PresentationRequestCtor = new (urls: string[]) => PresentationRequestLike;

export type CastConnectionState = 'idle' | 'connecting' | 'connected';

export function useScreenCast(pin: string) {
  const [castingState, setCastingState] = useState<CastConnectionState>('idle');
  const [castError, setCastError] = useState<string | null>(null);
  const connectionRef = useRef<PresentationConnectionLike | null>(null);

  const cleanPin = pin.trim().toUpperCase();

  const tvUrl = useMemo(() => {
    if (typeof window === 'undefined' || !cleanPin) return '';
    return `${window.location.origin}/?pin=${encodeURIComponent(cleanPin)}&view=tv`;
  }, [cleanPin]);

  const tvCastUrl = useMemo(() => {
    if (!tvUrl) return '';
    return `${tvUrl}&cast=1`;
  }, [tvUrl]);

  const supportsPresentationApi = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return typeof (window as unknown as { PresentationRequest?: unknown }).PresentationRequest === 'function';
  }, []);

  const stopWirelessCast = useCallback(() => {
    const conn = connectionRef.current;
    if (conn) {
      try {
        if (conn.terminate) {
          conn.terminate();
        } else {
          conn.close?.();
        }
      } catch {
        // Ignore close errors
      }
      connectionRef.current = null;
    }
    setCastingState('idle');
  }, []);

  useEffect(() => {
    return () => {
      stopWirelessCast();
    };
  }, [cleanPin, stopWirelessCast]);

  const startWirelessCast = useCallback(async () => {
    if (!tvCastUrl) return;
    setCastError(null);

    const PresentationReq = (
      window as unknown as { PresentationRequest?: PresentationRequestCtor }
    ).PresentationRequest;

    if (!PresentationReq) {
      setCastError(
        'Direct wireless cast is only available in Chrome/Edge (Android & Desktop). Use Open TV Tab or the TV Link/QR below for Safari, AirPlay, or Smart TVs.',
      );
      return;
    }

    try {
      setCastingState('connecting');
      const request = new PresentationReq([tvCastUrl]);
      const connection = await request.start();
      connectionRef.current = connection;
      setCastingState(connection.state === 'connected' ? 'connected' : 'connecting');

      connection.addEventListener?.('connect', () => {
        setCastingState('connected');
      });
      connection.addEventListener?.('close', () => {
        connectionRef.current = null;
        setCastingState('idle');
      });
      connection.addEventListener?.('terminate', () => {
        connectionRef.current = null;
        setCastingState('idle');
      });
    } catch (err) {
      setCastingState('idle');
      const name = err instanceof DOMException ? err.name : (err as { name?: string })?.name;
      if (name === 'AbortError') {
        return;
      }
      if (name === 'NotFoundError') {
        setCastError(
          'No Chromecast or wireless display was found on this Wi-Fi. Open the TV Link on your TV/second screen or scan the QR below.',
        );
        return;
      }
      if (name === 'SecurityError' || name === 'NotSupportedError' || name === 'NotAllowedError') {
        setCastError(
          'Wireless cast picker is blocked in this browser/embedded view. Use "Open TV Display Tab" or open the TV Link directly on your screen.',
        );
        return;
      }
      setCastError('Could not start wireless cast. Use the TV Link or QR code below instead.');
    }
  }, [tvCastUrl]);

  return {
    tvUrl,
    tvCastUrl,
    supportsPresentationApi,
    castingState,
    castError,
    startWirelessCast,
    stopWirelessCast,
    clearCastError: () => setCastError(null),
  };
}
