import { createElement, useEffect } from 'react';

/** Browser demo version of MapFrame.native.tsx: the same map page inside an iframe. */
export default function MapFrame({ uri, onMessage }: { uri: string; onMessage: (data: string) => void }) {
  useEffect(() => {
    const origin = new URL(uri).origin;
    const h = (e: MessageEvent) => {
      if (e.origin === origin && typeof e.data === 'string') onMessage(e.data);
    };
    window.addEventListener('message', h);
    return () => window.removeEventListener('message', h);
  }, [uri, onMessage]);
  return createElement('iframe', { src: uri, title: 'Map', style: { flex: 1, border: 0, width: '100%', height: '100%' } });
}
