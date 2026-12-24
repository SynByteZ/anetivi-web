import React, { useEffect, useRef, useState } from 'react';
import type { EpisodePreview } from '../api';

interface SpritePreviewProps {
  preview: EpisodePreview;
  className?: string;
  intervalMs?: number;
  onReady?: () => void;
}

const spriteImgCache = new Map<string, HTMLImageElement>();

function loadSprite(url: string): Promise<HTMLImageElement> {
  const cached = spriteImgCache.get(url);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      spriteImgCache.set(url, img);
      resolve(img);
    };
    img.onerror = reject;
    img.src = url;
  });
}

/**
 * Renders real episode storyboard frames inside a crisp, edge-to-edge <canvas>
 * using true object-fit: cover math. Zero YouTube UI, zero pause buttons, zero logos,
 * zero black bars, and instant frame playback once cached.
 */
export const SpritePreview: React.FC<SpritePreviewProps> = ({
  preview,
  className = '',
  intervalMs = 650,
  onReady,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    setReady(false);

    if (!preview?.spriteUrl || !preview.frames?.length) return;

    loadSprite(preview.spriteUrl)
      .then((img) => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Skip first couple frames if they tend to be studio/title black cards
        const startIdx = preview.frames.length > 6 ? 2 : 0;
        let idx = startIdx;

        const drawFrame = (frameIdx: number) => {
          const f = preview.frames[frameIdx];
          if (!f) return;
          const rect = canvas.getBoundingClientRect();
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const cw = Math.max(1, Math.round(rect.width * dpr));
          const ch = Math.max(1, Math.round(rect.height * dpr));
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
          }
          // True object-fit: cover crop from sprite cell
          const scale = Math.max(cw / f.w, ch / f.h);
          const dw = f.w * scale;
          const dh = f.h * scale;
          const dx = (cw - dw) / 2;
          const dy = (ch - dh) / 2;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, f.x, f.y, f.w, f.h, dx, dy, dw, dh);
        };

        drawFrame(idx);
        setReady(true);
        onReady?.();

        timer = window.setInterval(() => {
          if (cancelled) return;
          idx = (idx + 1) % preview.frames.length;
          drawFrame(idx);
        }, intervalMs);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [preview, intervalMs]);

  return (
    <canvas
      ref={canvasRef}
      className={`sprite-preview-canvas ${className} ${ready ? 'is-ready' : ''}`}
      aria-hidden="true"
    />
  );
};
