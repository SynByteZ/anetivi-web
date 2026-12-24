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
}

/**
 * Plays a clean, zero-overlay, edge-to-edge looping preview in the Detail banner.
 * Uses native <video> + hls.js when a direct streamUrl is available (local Playwright backend),
 * and seamlessly falls back to the official muted looping YouTube trailer (AniList) on static/edge deploys.
 */
export const TrailerBanner: React.FC<TrailerBannerProps> = ({
  animeId,
  ep,
  titleName,
  trailerId: propTrailerId,
  posterUrl,
  fallbackUrl,
  alt,
  muted,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [ready, setReady] = useState(false);
  const [ytId, setYtId] = useState<string>(propTrailerId || '');
  const [ytReady, setYtReady] = useState(false);

  useEffect(() => {
    setReady(false);
    setYtReady(false);
    setYtId(propTrailerId || '');
    let cancelled = false;

    const video = videoRef.current;
    if (video) {
      video.defaultMuted = true;
      video.muted = muted;
      video.playsInline = true;
    }

    const loadYoutubeFallback = () => {
      if (cancelled || propTrailerId) return;
      const lookup = (titleName || alt || '').trim();
      if (!lookup) return;
      api.meta(lookup)
        .then((m) => {
          if (!cancelled && m?.trailerId) setYtId(m.trailerId);
        })
        .catch(() => {});
    };

    // Start YouTube trailer lookup immediately so it plays fast if no direct stream exists
    loadYoutubeFallback();

    api.episode(animeId, ep)
      .then((res) => {
        if (cancelled || !res.streamUrl) return;
        const v = videoRef.current;
        if (!v) return;

        // Direct stream available — prefer native video over YouTube iframe
        setYtId('');
        setYtReady(false);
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

        const startPlay = () => {
          if (cancelled) return;
          v.muted = muted;
          v.play()
            .then(() => {
              if (!cancelled) setReady(true);
            })
            .catch(() => {
              v.muted = true;
              v.play()
                .then(() => {
                  if (!cancelled) setReady(true);
                })
                .catch(() => {});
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
  }, [animeId, ep, propTrailerId, titleName, alt]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  const ytSrc = ytId
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?autoplay=1&mute=${muted ? 1 : 0}&loop=1&playlist=${encodeURIComponent(ytId)}&controls=0&modestbranding=1&rel=0&playsinline=1&iv_load_policy=3&disablekb=1&fs=0&showinfo=0`
    : '';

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
      {ytSrc && !ready && (
        <iframe
          key={`${ytId}-${muted ? 'm' : 'u'}`}
          className={`detail-trailer-iframe ${ytReady ? 'is-ready' : ''}`}
          src={ytSrc}
          title={`${alt} trailer`}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => window.setTimeout(() => setYtReady(true), 1100)}
        />
      )}
      <video
        ref={videoRef}
        className={`detail-trailer-video ${ready ? 'is-ready' : ''}`}
        autoPlay
        loop
        muted
        playsInline
        disablePictureInPicture
        onLoadedData={() => setReady(true)}
        onPlaying={() => setReady(true)}
        onTimeUpdate={(e) => {
          if (!ready && e.currentTarget.currentTime > 0) setReady(true);
        }}
      />
    </>
  );
};
