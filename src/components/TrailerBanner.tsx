import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { api, type EpisodePreview } from '../api';
import { SpritePreview } from './SpritePreview';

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
 * or instant episode storyboard frames (SpritePreview) on Cloudflare Pages — zero YouTube UI,
 * zero pause buttons, zero logos, and zero black bars.
 */
export const TrailerBanner: React.FC<TrailerBannerProps> = ({
  animeId,
  ep,
  posterUrl,
  fallbackUrl,
  alt,
  muted,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [ready, setReady] = useState(false);
  const [preview, setPreview] = useState<EpisodePreview | null>(null);

  useEffect(() => {
    setReady(false);
    setPreview(null);
    let cancelled = false;

    const video = videoRef.current;
    if (video) {
      video.defaultMuted = true;
      video.muted = muted;
      video.playsInline = true;
    }

    api.episode(animeId, ep)
      .then((res) => {
        if (cancelled) return;
        if (res.preview?.spriteUrl && res.preview.frames?.length) {
          setPreview(res.preview);
        }
        if (!res.streamUrl) return;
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
      {preview && !ready && (
        <SpritePreview preview={preview} className="detail-trailer-sprite" intervalMs={800} />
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
