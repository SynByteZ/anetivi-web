import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { api } from '../api';
import type { AnimeTitle, PlaybackProgress } from '../types';
import { displayTitle, imgSrc } from '../store';

interface AnimeCardProps {
  title: AnimeTitle;
  ep?: number;
  progress?: PlaybackProgress;
  variant?: 'poster' | 'continue';
  showCaption?: boolean;
  titleLang?: 'english' | 'japanese';
  onOpen: (id: string, ep: number) => void;
}

export const AnimeCard: React.FC<AnimeCardProps> = ({
  title,
  ep,
  progress,
  variant = 'poster',
  showCaption = false,
  titleLang = 'english',
  onOpen,
}) => {
  const shownTitle = displayTitle(title, titleLang);
  const preferBanner = variant === 'continue';
  const [src, setSrc] = useState(() => imgSrc(title, preferBanner));
  const [broken, setBroken] = useState(false);

  // Disney+ Hotstar style hover trailer preview
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewYtId, setPreviewYtId] = useState<string>('');
  const [previewReady, setPreviewReady] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const activeHoverRef = useRef(false);

  useEffect(() => {
    setSrc(imgSrc(title, preferBanner));
    setBroken(false);
  }, [title.id, title.img, title.banner, title.cachedImg, title.cachedBanner, preferBanner]);

  const stopPreview = () => {
    activeHoverRef.current = false;
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    setPreviewReady(false);
    setPreviewUrl('');
    setPreviewYtId('');
  };

  useEffect(() => () => stopPreview(), []);

  useEffect(() => {
    if (!previewUrl) return;
    const v = videoRef.current;
    if (!v) return;
    v.defaultMuted = true;
    v.muted = true;
    v.playsInline = true;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (Hls.isSupported() && previewUrl.includes('.m3u8')) {
      const hls = new Hls({
        enableWorker: true,
        startLevel: 0,
        startFragPrefetch: true,
        maxBufferLength: 4,
        maxMaxBufferLength: 6,
        abrEwmaDefaultEstimate: 200000,
      });
      hlsRef.current = hls;
      hls.loadSource(previewUrl);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!activeHoverRef.current) return;
        hls.currentLevel = 0;
        v.play().then(() => { if (activeHoverRef.current) setPreviewReady(true); }).catch(() => {});
      });
    } else {
      v.src = previewUrl;
      v.play().then(() => { if (activeHoverRef.current) setPreviewReady(true); }).catch(() => {});
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [previewUrl]);

  const handlePointerEnter = () => {
    activeHoverRef.current = true;
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    // Trigger preview in 80ms (< 100ms)
    hoverTimerRef.current = window.setTimeout(() => {
      if (!activeHoverRef.current) return;
      // Fast official YouTube trailer lookup (cached per title)
      if (title.trailerId) {
        setPreviewYtId(title.trailerId);
      } else if (title.name) {
        api.meta(title.name)
          .then((m) => {
            if (activeHoverRef.current && m?.trailerId) {
              setPreviewYtId(m.trailerId);
            }
          })
          .catch(() => {});
      }
      // Prefer direct HLS preview when local Playwright backend provides streamUrl
      api.episode(title.id, ep || 1)
        .then((res) => {
          if (!activeHoverRef.current || !res.streamUrl) return;
          const p = new URLSearchParams({ url: res.streamUrl });
          if (res.headers?.referer) p.set('referer', res.headers.referer);
          if (res.headers?.origin) p.set('origin', res.headers.origin);
          setPreviewYtId('');
          setPreviewUrl(`/api/proxy?${p.toString()}`);
        })
        .catch(() => {});
    }, 80);
  };

  const count = Math.max(title.sub || 0, title.dub || 0);
  const badgeText =
    variant === 'continue'
      ? `S1 E${ep || 1}`
      : ep
        ? `EP ${ep}`
        : count
          ? `${count} EP`
          : title.format || '';

  const pct = progress?.duration
    ? Math.min(100, (100 * progress.pos) / (progress.duration || 1))
    : 0;

  return (
    <button
      className={`card ${variant === 'continue' ? 'card-continue' : 'card-poster'} ${previewReady ? 'is-previewing' : ''}`}
      onClick={() => { stopPreview(); onOpen(title.id, ep || 1); }}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={stopPreview}
      type="button"
    >
      <div className="cover">
        <span className="initial">{(shownTitle || '?').slice(0, 2)}</span>
        {src && !broken && (
          <img
            loading="lazy"
            alt={shownTitle}
            src={src}
            onError={() => {
              if (title.img && src !== title.img) {
                setSrc(title.img);
              } else {
                setBroken(true);
              }
            }}
          />
        )}
        {previewYtId && !previewUrl && (
          <iframe
            className={`card-preview-iframe ${previewReady ? 'is-ready' : ''}`}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(previewYtId)}?autoplay=1&mute=1&loop=1&playlist=${encodeURIComponent(previewYtId)}&controls=0&modestbranding=1&rel=0&playsinline=1&iv_load_policy=3&disablekb=1&fs=0`}
            title={`${shownTitle} preview`}
            allow="autoplay; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => { if (activeHoverRef.current) window.setTimeout(() => { if (activeHoverRef.current) setPreviewReady(true); }, 250); }}
          />
        )}
        {previewUrl && (
          <video
            ref={videoRef}
            className={`card-preview-video ${previewReady ? 'is-ready' : ''}`}
            autoPlay
            loop
            muted
            playsInline
            disablePictureInPicture
            onLoadedData={() => { if (activeHoverRef.current) setPreviewReady(true); }}
            onPlaying={() => { if (activeHoverRef.current) setPreviewReady(true); }}
          />
        )}
        {badgeText && <span className="cap">{badgeText}</span>}
        {variant === 'continue' && progress && progress.duration > 0 && (
          <div className="prog-inset">
            <i style={{ width: `${pct}%` }} />
          </div>
        )}
        {variant === 'poster' && (
          <div className="poster-hover">
            <strong>{shownTitle}</strong>
          </div>
        )}
      </div>
      {(variant === 'poster' || showCaption) && (
        <div className="card-caption">
          <strong>{shownTitle}</strong>
          <small>
            {progress
              ? `${progress.done ? 'Watched' : 'Resume'}${ep ? ` · Ep ${ep}` : ''}`
              : [title.format, Number(title.sub) > 0 ? 'SUB' : '', Number(title.dub) > 0 ? 'DUB' : '']
                  .filter(Boolean)
                  .join(' · ') || 'Series'}
          </small>
        </div>
      )}
    </button>
  );
};
