import { useCallback, useEffect, useState } from 'react';

interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export function useFullscreen() {
  const [isFullscreen, setIsFullscreen] = useState(false);

  const canUseFullscreen =
    typeof document !== 'undefined' &&
    Boolean(
      document.fullscreenEnabled ||
        (document as FullscreenDocument).webkitFullscreenEnabled ||
        (document.documentElement as FullscreenElement).requestFullscreen ||
        (document.documentElement as FullscreenElement).webkitRequestFullscreen,
    );

  const checkFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return false;
    const doc = document as FullscreenDocument;
    return Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
  }, []);

  useEffect(() => {
    setIsFullscreen(checkFullscreen());
    const onChange = () => setIsFullscreen(checkFullscreen());
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, [checkFullscreen]);

  const enterFullscreen = useCallback(async (): Promise<boolean> => {
    if (typeof document === 'undefined') return false;
    const el = document.documentElement as FullscreenElement;
    try {
      if (el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: 'hide' });
        return true;
      }
      if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
        return true;
      }
    } catch {
      // Fallback without options if browser rejects navigationUI option
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
          return true;
        }
      } catch {
        return false;
      }
    }
    return false;
  }, []);

  const exitFullscreen = useCallback(async (): Promise<void> => {
    if (typeof document === 'undefined') return;
    const doc = document as FullscreenDocument;
    try {
      if (document.exitFullscreen && document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (doc.webkitExitFullscreen && doc.webkitFullscreenElement) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // Ignore
    }
  }, []);

  const toggleFullscreen = useCallback(async (): Promise<boolean> => {
    if (checkFullscreen()) {
      await exitFullscreen();
      return false;
    }
    return enterFullscreen();
  }, [checkFullscreen, enterFullscreen, exitFullscreen]);

  return {
    isFullscreen,
    canUseFullscreen,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  };
}
