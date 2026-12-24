import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { api } from '../api';

interface TrailerBannerProps {
  animeId: string;
  ep: number;
  titleName?: string;
  trailerId?: string;
  posterUrl: string;
  fallbackUrl: string;
  alt: string;
  muted: boolean;
  onVideoReadyChange?: (ready: boolean) => void;
}

/**
 * Displays a razor-sharp, full-resolution HD banner with smooth cinematic motion
 * and upgrades to zero-overlay native <video> + hls.js when a direct HD streamUrl
 * is available. Never stretches low-res 160x90 sprites across the full-width hero
 * and never renders YouTube iframes.
 */
export const TrailerBanner: React.FC<TrailerBannerProps> = ({
  animeId,
  ep,
  posterUrl,
  fallbackUrl,
  alt,
  muted,
  onVideoReadyChange,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(false);
    onVideoReadyChange?.(false);
    let cancelled = false;

    const video = videoRef.current;
    if (video) {
      video.defaultMuted = true;
      video.muted = muted;
      video.playsInline = true;
    }

    api.episode(animeId, ep)
      .then((res) => {
        if (cancelled || !res.streamUrl) return;
        const v = videoRef.current;
        if (!v) return;

        v.defaultMuted = true;
        v.muted = muted;
        v.playsInline = true;

        const p = new URLSearchParams({ url: res.streamUrl });
        if (res.headers?.referer) p.set('referer', res.headers.referer);
        if (res.headers?.origin) p.set('origin', res.headers.origin);
        const proxyUrl = `/api/proxy?${p.toString()}`;

        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }

        const markReady = () => {
          if (!cancelled) {
            setReady(true);
            onVideoReadyChange?.(true);
          }
        };

        const startPlay = () => {
          if (cancelled) return;
          v.muted = muted;
          v.play()
            .then(markReady)
            .catch(() => {
              v.muted = true;
              v.play().then(markReady).catch(() => {});
            });
        };

        if (Hls.isSupported() && res.streamUrl.toLowerCase().includes('.m3u8')) {
          const hls = new Hls({
            enableWorker: true,
            startLevel: 0,
            startFragPrefetch: true,
            maxBufferLength: 6,
            maxMaxBufferLength: 10,
            abrEwmaDefaultEstimate: 250000,
          });
          hlsRef.current = hls;
          hls.loadSource(proxyUrl);
          hls.attachMedia(v);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (cancelled) return;
            hls.currentLevel = 0;
            startPlay();
          });
          hls.on(Hls.Events.FRAG_BUFFERED, () => {
            if (!cancelled && v.paused) startPlay();
          });
        } else {
          v.src = proxyUrl;
          startPlay();
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [animeId, ep]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  return (
    <>
      <img
        alt={alt}
        src={posterUrl}
        onError={(e) => {
          if (fallbackUrl && e.currentTarget.src !== fallbackUrl) {
            e.currentTarget.src = fallbackUrl;
          }
        }}
      />
      <video
        ref={videoRef}
        className={`detail-trailer-video ${ready ? 'is-ready' : ''}`}
        autoPlay
        loop
        muted
        playsInline
        disablePictureInPicture
        onLoadedData={() => { setReady(true); onVideoReadyChange?.(true); }}
        onPlaying={() => { setReady(true); onVideoReadyChange?.(true); }}
        onTimeUpdate={(e) => {
          if (!ready && e.currentTarget.currentTime > 0) {
            setReady(true);
            onVideoReadyChange?.(true);
          }
        }}
      />
    </>
  );
};
