import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import type { AnimeTitle, EpisodeNote, EpisodeServerOption, PlaybackProgress, VideoSource } from '../types';
import { api, type SubtitleTrack } from '../api';
import { Icon } from './Icons';
import { displayTitle, epKey } from '../store';

interface PlayerModalProps {
  title: AnimeTitle;
  episode: number;
  titleLang?: 'english' | 'japanese';
  defaultAudio?: 'SUB' | 'DUB';
  autoNext?: boolean;
  autoCaptions?: boolean;
  userName?: string;
  initialRoomCode?: string;
  customSources: VideoSource[];
  initialProgress?: PlaybackProgress;
  saved: boolean;
  notes: EpisodeNote[];
  noteStars: number;
  onClose: () => void;
  onEpisodeChange: (ep: number) => void;
  onToggleSave: () => void;
  onSaveProgress: (key: string, progress: PlaybackProgress) => void;
  onSaveNotes: (key: string, notes: EpisodeNote[]) => void;
  onSaveStars: (key: string, stars: number) => void;
  onAddSource: (ep: number, source: VideoSource) => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const PlayerModal: React.FC<PlayerModalProps> = ({
  title,
  episode,
  titleLang = 'english',
  defaultAudio = 'SUB',
  autoNext = true,
  autoCaptions = true,
  userName = 'Guest',
  initialRoomCode,
  customSources,
  initialProgress,
  saved,
  notes,
  noteStars,
  onClose,
  onEpisodeChange,
  onToggleSave,
  onSaveProgress,
  onSaveNotes,
  onSaveStars,
  onAddSource,
}) => {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const shownTitle = displayTitle(title, titleLang);
  const hlsRef = useRef<Hls | null>(null);
  const [servers, setServers] = useState<EpisodeServerOption[]>([]);
  const [resolvedStream, setResolvedStream] = useState<{ url: string; referer?: string; origin?: string } | null>(null);
  const [embedUrl, setEmbedUrl] = useState<string>('');
  const [tracks, setTracks] = useState<SubtitleTrack[]>([]);
  const [activeTrackIdx, setActiveTrackIdx] = useState<number>(-1);
  const [detectedEpCount, setDetectedEpCount] = useState<number>(0);
  const [activeSourceIdx, setActiveSourceIdx] = useState<number>(customSources.length ? 0 : -1);
  const [activeServerIdx, setActiveServerIdx] = useState<number>(0);
  const [playing, setPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [levels, setLevels] = useState<{ index: number; label: string }[]>([]);
  const [currentLevel, setCurrentLevel] = useState<number>(-1);
  const [status, setStatus] = useState<string>('Finding servers…');
  const [tab, setTab] = useState<'episodes' | 'notes' | 'party'>('episodes');
  const [epOffset, setEpOffset] = useState(() => Math.floor((episode - 1) / 25) * 25);
  const [noteInput, setNoteInput] = useState('');
  const [streamUrlInput, setStreamUrlInput] = useState('');

  // Watch Together state
  const [roomCode, setRoomCode] = useState<string>(initialRoomCode || '');
  const [joinInput, setJoinInput] = useState('');
  const [participants, setParticipants] = useState<string[]>([]);
  const [partyChat, setPartyChat] = useState<{ id: string; sender: string; text: string; at: number }[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [wtNotice, setWtNotice] = useState('');
  const suppressSyncRef = useRef(false);
  const clientIdRef = useRef<string>(Math.random().toString(36).slice(2, 10));

  const sendRoomSync = (action: 'play' | 'pause' | 'seek' | 'episode', extra: Record<string, unknown> = {}) => {
    if (!roomCode || suppressSyncRef.current) return;
    fetch(`/api/room/${encodeURIComponent(roomCode)}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        sender: userName || 'Guest',
        clientId: clientIdRef.current,
        currentTime: videoRef.current?.currentTime || 0,
        ...extra,
      }),
    }).catch(() => {});
  };

  useEffect(() => {
    if (!roomCode) return;
    const es = new EventSource(`/api/room/${encodeURIComponent(roomCode)}/events?user=${encodeURIComponent(userName || 'Guest')}`);
    es.onopen = () => setWtNotice(`Connected to room ${roomCode}`);
    es.onerror = () => setWtNotice('Reconnecting to room…');
    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'state' && msg.room) {
          setParticipants(msg.room.participants || []);
          setPartyChat(msg.room.messages || []);
          const v = videoRef.current;
          if (v && typeof msg.room.currentTime === 'number' && msg.room.currentTime > 1 && Math.abs(v.currentTime - msg.room.currentTime) > 2) {
            suppressSyncRef.current = true;
            v.currentTime = msg.room.currentTime;
            window.setTimeout(() => { suppressSyncRef.current = false; }, 600);
          }
        } else if (msg.type === 'presence') {
          setParticipants(msg.participants || []);
        } else if (msg.type === 'chat' && msg.message) {
          setPartyChat((prev) => [...prev.slice(-80), msg.message]);
        } else if (msg.type === 'sync' && msg.clientId !== clientIdRef.current) {
          const v = videoRef.current;
          suppressSyncRef.current = true;
          if (msg.action === 'episode' && msg.episode && msg.episode !== episode) {
            onEpisodeChange(Number(msg.episode));
          } else if (v) {
            if (typeof msg.currentTime === 'number' && Math.abs(v.currentTime - msg.currentTime) > 1.2) {
              v.currentTime = msg.currentTime;
            }
            if (msg.action === 'play') v.play().catch(() => {});
            if (msg.action === 'pause') v.pause();
          }
          window.setTimeout(() => { suppressSyncRef.current = false; }, 600);
        }
      } catch {
        // Ignore malformed SSE
      }
    };
    return () => es.close();
  }, [roomCode, userName]);

  const createRoom = async () => {
    try {
      const r = await fetch('/api/room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          animeId: title.id,
          animeTitle: shownTitle,
          episode,
          host: userName || 'Guest',
          currentTime: videoRef.current?.currentTime || 0,
        }),
      });
      const data = await r.json();
      if (data.code) {
        setRoomCode(data.code);
        setTab('party');
        setWtNotice(`Room ${data.code} created — share invite link!`);
      }
    } catch {
      setWtNotice('Could not create room');
    }
  };

  const joinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinInput.trim().toUpperCase();
    if (!code) return;
    try {
      const r = await fetch(`/api/room/${encodeURIComponent(code)}`);
      if (!r.ok) { setWtNotice('Room not found'); return; }
      const data = await r.json();
      setRoomCode(code);
      setJoinInput('');
      setWtNotice(`Joined room ${code}`);
      if (data.room?.episode && data.room.episode !== episode) {
        onEpisodeChange(Number(data.room.episode));
      }
    } catch {
      setWtNotice('Could not join room');
    }
  };

  const sendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || !roomCode) return;
    setChatInput('');
    await fetch(`/api/room/${encodeURIComponent(roomCode)}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: userName || 'Guest', text }),
    }).catch(() => {});
  };

  const key = epKey(title.id, episode);
  const totalEps = detectedEpCount > 0 ? detectedEpCount : Math.max(title.sub || 0, title.dub || 0, 1);
  const activeCustom = activeSourceIdx >= 0 ? customSources[activeSourceIdx] : undefined;

  const resolveOnlineServer = (version?: string, server?: string) => {
    setResolvedStream(null);
    setEmbedUrl('');
    setStatus(server ? `Loading ${server}…` : 'Finding servers…');
    api.episode(title.id, episode, version, server)
      .then((res) => {
        setServers(res.options || []);
        const nextTracks = res.tracks || [];
        setTracks(nextTracks);
        if (version === 'DUB' || !autoCaptions) {
          setActiveTrackIdx(-1);
        } else {
          const defIdx = nextTracks.findIndex((t) => t.default || /english/i.test(t.label));
          setActiveTrackIdx(defIdx >= 0 ? defIdx : nextTracks.length ? 0 : -1);
        }
        if (typeof res.episodeCount === 'number' && res.episodeCount > 0) {
          setDetectedEpCount(res.episodeCount);
        }
        if (typeof res.selectedIndex === 'number') {
          setActiveServerIdx(res.selectedIndex);
        }
        if (res.streamUrl) {
          setEmbedUrl('');
          setResolvedStream({
            url: res.streamUrl,
            referer: res.headers?.referer,
            origin: res.headers?.origin,
          });
          setStatus('Opening video…');
        } else if (res.embedUrl) {
          setResolvedStream(null);
          setEmbedUrl(res.embedUrl);
          setStatus('');
        } else {
          setStatus('No playable stream returned for this server. Try another server or attach a stream.');
        }
      })
      .catch(() => {
        setStatus('Could not reach episode server. Try another server or attach a file/URL.');
      });
  };

  useEffect(() => {
    setEpOffset(Math.floor((episode - 1) / 25) * 25);
    setActiveSourceIdx(customSources.length ? 0 : -1);
    setLevels([]);
    setCurrentLevel(-1);
    setResolvedStream(null);
    if (customSources.length) {
      setStatus('Opening video…');
    } else {
      const dubAvailable = !(typeof title.dub === 'number' && episode > title.dub);
      if (defaultAudio === 'DUB' && dubAvailable) {
        resolveOnlineServer('DUB', 'Vidstream-1');
      } else {
        resolveOnlineServer();
      }
    }
  }, [title.id, episode, customSources.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        persistProgress();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [key]);

  const rawStreamUrl = activeCustom ? activeCustom.uri : resolvedStream?.url || '';
  const streamReferer = resolvedStream?.referer || '';
  const streamOrigin = resolvedStream?.origin || '';

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!rawStreamUrl) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      setCurrentTime(0);
      setDuration(0);
      return;
    }

    let playUrl = rawStreamUrl;
    if (rawStreamUrl.startsWith('https://')) {
      const p = new URLSearchParams({ url: rawStreamUrl });
      if (streamReferer) p.set('referer', streamReferer);
      if (streamOrigin) p.set('origin', streamOrigin);
      playUrl = `/api/proxy?${p.toString()}`;
    }

    const resumeSec = initialProgress && !initialProgress.done ? (initialProgress.pos || 0) / 1000 : 0;
    const isHls = rawStreamUrl.toLowerCase().includes('.m3u8');

    const onLoaded = () => {
      setStatus('');
      if (resumeSec > 1 && video.duration > resumeSec + 2) {
        video.currentTime = resumeSec;
      }
      video.play().catch(() => setPlaying(false));
    };

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        startFragPrefetch: true,
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: 600000,
        maxBufferLength: 45,
        maxMaxBufferLength: 90,
        backBufferLength: 30,
        fragLoadingTimeOut: 20000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 500,
      });
      hlsRef.current = hls;
      hls.loadSource(playUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_evt, data) => {
        if (!data.subtitleTracks?.length) return;
        setTracks((prev) => {
          if (prev.length > 0) return prev;
          const eng = data.subtitleTracks.findIndex((t) => /eng/i.test(t.lang || '') || /english/i.test(t.name || ''));
          const chosen = eng >= 0 ? eng : 0;
          hls.subtitleTrack = chosen;
          hls.subtitleDisplay = true;
          setActiveTrackIdx(chosen);
          return data.subtitleTracks.map((t) => ({
            file: t.url || `hls:${t.id}`,
            label: t.name || t.lang || `Subtitle ${t.id + 1}`,
            kind: 'captions',
            default: t.id === chosen,
          }));
        });
      });
      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        setLevels(
          data.levels.map((l, i) => ({
            index: i,
            label: l.height ? `${l.height}p` : `Level ${i + 1}`,
          }))
        );
        onLoaded();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          setStatus('Stream playback failed. Try another server.');
        }
      });
    } else {
      video.src = playUrl;
      video.onloadedmetadata = onLoaded;
      video.onerror = () => {
        setStatus('Could not play this video source.');
      };
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [rawStreamUrl, streamReferer, streamOrigin]);

  const lastSavedAt = useRef<number>(0);

  const persistProgress = (done = false) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    lastSavedAt.current = Date.now();
    onSaveProgress(key, {
      pos: Math.floor(video.currentTime * 1000),
      duration: Math.floor(video.duration * 1000),
      done,
      at: Date.now(),
      series: title.name,
    });
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    const text = noteInput.trim();
    if (!text) return;
    const atMs = videoRef.current ? Math.floor(videoRef.current.currentTime * 1000) : -1;
    onSaveNotes(key, [{ text, at: atMs }, ...notes]);
    setNoteInput('');
  };

  const handleAttachQuick = (e: React.FormEvent) => {
    e.preventDefault();
    const uri = streamUrlInput.trim();
    if (!uri.startsWith('https://')) return;
    let server = 'Stream';
    try { server = new URL(uri).hostname; } catch { /* ignore */ }
    onAddSource(episode, { version: 'Original', server, quality: 'Source default', uri });
    setStreamUrlInput('');
  };

  const handlePickLocalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const uri = URL.createObjectURL(file);
    onAddSource(episode, { version: 'Original', server: file.name, quality: 'Local file', uri });
  };

  const hasVideo = Boolean(activeCustom || resolvedStream?.url);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const syncTracks = () => {
      for (let i = 0; i < video.textTracks.length; i++) {
        video.textTracks[i].mode = i === activeTrackIdx ? 'showing' : 'hidden';
      }
      if (hlsRef.current && hlsRef.current.subtitleTracks?.length) {
        hlsRef.current.subtitleTrack = activeTrackIdx;
        hlsRef.current.subtitleDisplay = activeTrackIdx >= 0;
      }
    };
    syncTracks();
    const onAdd = () => syncTracks();
    video.textTracks.addEventListener?.('addtrack', onAdd);
    const t1 = window.setTimeout(syncTracks, 350);
    const t2 = window.setTimeout(syncTracks, 1000);
    return () => {
      video.textTracks.removeEventListener?.('addtrack', onAdd);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [activeTrackIdx, tracks, rawStreamUrl]);

  return (
    <div className="player-backdrop" role="dialog" aria-modal="true" aria-label={`Playing ${shownTitle}`}>
      <div className="player-shell" ref={shellRef}>
        <div className="player-top">
          <button
            className="icon-btn"
            type="button"
            aria-label="Back"
            onClick={() => { persistProgress(); onClose(); }}
          >
            <Icon name="back" />
          </button>
          <div className="player-title">
            <strong>{shownTitle} · Ep {episode}</strong>
            <small>
              {activeCustom
                ? `${activeCustom.version} · ${activeCustom.server} · ${activeCustom.quality}`
                : servers[activeServerIdx]
                  ? `${servers[activeServerIdx].version} · ${servers[activeServerIdx].server}`
                  : 'Resolving server…'}
            </small>
          </div>
          <button
            type="button"
            className={`icon-btn ${roomCode ? 'saved' : ''}`}
            aria-label="Watch Together"
            onClick={() => {
              setTab('party');
              setTimeout(() => {
                panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }, 30);
            }}
          >
            <Icon name="users" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fullscreen"
            onClick={() => {
              if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
              } else {
                (shellRef.current || videoRef.current)?.requestFullscreen?.().catch(() => {});
              }
            }}
          >
            <Icon name="fullscreen" />
          </button>
          <button
            className={`icon-btn fav-icon ${saved ? 'saved' : ''}`}
            type="button"
            aria-label={saved ? 'Remove from favourites' : 'Add to favourites'}
            onClick={onToggleSave}
          >
            {saved ? '♥' : '♡'}
          </button>
        </div>

        <div className="player-stage">
          {!activeCustom && !resolvedStream?.url && embedUrl ? (
            <iframe
              key={embedUrl}
              className="player-embed-frame"
              src={embedUrl}
              title={`${shownTitle} Episode ${episode}`}
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : (
            <video
              ref={videoRef}
              className="player-video"
              controls
              playsInline
              crossOrigin="anonymous"
              onPlay={() => { setPlaying(true); sendRoomSync('play'); }}
              onPause={() => { setPlaying(false); persistProgress(); sendRoomSync('pause'); }}
              onSeeked={() => sendRoomSync('seek')}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                setCurrentTime(v.currentTime);
                setDuration(v.duration || 0);
                if (Date.now() - lastSavedAt.current > 4000) {
                  persistProgress(false);
                }
              }}
              onEnded={() => {
                persistProgress(true);
                if (autoNext && episode < totalEps) {
                  const nextEp = episode + 1;
                  sendRoomSync('episode', { episode: nextEp, animeId: title.id, animeTitle: shownTitle });
                  onEpisodeChange(nextEp);
                }
              }}
            >
              {tracks.filter((tr) => tr.file.startsWith('https://')).map((tr, i) => {
                const tp = new URLSearchParams({ url: tr.file });
                if (streamReferer) tp.set('referer', streamReferer);
                if (streamOrigin) tp.set('origin', streamOrigin);
                return (
                  <track
                    key={`${tr.file}-${i}`}
                    kind="subtitles"
                    label={tr.label}
                    src={`/api/proxy?${tp.toString()}`}
                    default={i === activeTrackIdx}
                  />
                );
              })}
            </video>
          )}
          {status && (
            <div className="player-status" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(5,5,10,0.72)', color: '#fff', pointerEvents: 'none', padding: 20, textAlign: 'center' }}>
              {status}
            </div>
          )}
        </div>

        {hasVideo && (
          <div className="player-controls">
            <button
              type="button"
              className="icon-btn"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={() => {
                const v = videoRef.current;
                if (!v) return;
                if (v.paused) v.play(); else v.pause();
              }}
            >
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Back 10 seconds"
              onClick={() => { if (videoRef.current) videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10); }}
            >
              <Icon name="rewind" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Forward 10 seconds"
              onClick={() => { if (videoRef.current) videoRef.current.currentTime += 10; }}
            >
              <Icon name="forward" />
            </button>
            <span className="player-time">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
            {tracks.length > 0 && (
              <select
                className="quality-select"
                aria-label="Subtitles"
                value={activeTrackIdx}
                onChange={(e) => setActiveTrackIdx(Number(e.target.value))}
              >
                <option value={-1}>CC Off</option>
                {tracks.map((tr, i) => (
                  <option key={`${tr.label}-${i}`} value={i}>{tr.label}</option>
                ))}
              </select>
            )}
            {levels.length > 0 && (
              <select
                className="quality-select"
                aria-label="Video quality"
                value={currentLevel}
                onChange={(e) => {
                  const lvl = Number(e.target.value);
                  setCurrentLevel(lvl);
                  if (hlsRef.current) hlsRef.current.currentLevel = lvl;
                }}
              >
                <option value={-1}>Auto</option>
                {levels.map((l) => (
                  <option key={l.index} value={l.index}>{l.label}</option>
                ))}
              </select>
            )}
          </div>
        )}

        <div className="player-panel" ref={panelRef}>
          <div className="player-tabs">
            <button
              type="button"
              className={tab === 'episodes' ? 'active' : ''}
              onClick={() => setTab('episodes')}
            >
              Episodes
            </button>
            <button
              type="button"
              className={tab === 'notes' ? 'active' : ''}
              onClick={() => setTab('notes')}
            >
              My notes ({notes.length})
            </button>
            <button
              type="button"
              className={tab === 'party' ? 'active' : ''}
              onClick={() => setTab('party')}
            >
              Watch Together {roomCode ? `(${participants.length})` : ''}
            </button>
          </div>

          {tab === 'party' ? (
            <div className="player-body wt-panel">
              {!roomCode ? (
                <div className="wt-setup">
                  <button type="button" className="primary small" onClick={createRoom}>
                    Create room
                  </button>
                  <form className="wt-join-form" onSubmit={joinRoom}>
                    <input
                      type="text"
                      maxLength={8}
                      placeholder="Enter room code…"
                      value={joinInput}
                      onChange={(e) => setJoinInput(e.target.value)}
                    />
                    <button type="submit" className="ghost small">Join</button>
                  </form>
                </div>
              ) : (
                <>
                  <div className="wt-room-header">
                    <div>
                      <span className="hint">Room code: </span>
                      <span className="wt-code">{roomCode}</span>
                      <span className="hint" style={{ marginLeft: 10 }}>
                        • {participants.length} watching ({participants.join(', ')})
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="primary small"
                        onClick={() => {
                          const url = `${window.location.origin}/?room=${roomCode}`;
                          navigator.clipboard?.writeText(url).catch(() => {});
                          setWtNotice('Invite link copied!');
                        }}
                      >
                        Copy link
                      </button>
                      <button
                        type="button"
                        className="ghost small"
                        onClick={() => { setRoomCode(''); setParticipants([]); setPartyChat([]); setWtNotice(''); }}
                      >
                        Leave
                      </button>
                    </div>
                  </div>
                  <div className="wt-chat-list">
                    {partyChat.length === 0 ? (
                      <p className="hint" style={{ margin: 0 }}>Synced play/pause/seek active. Say hi!</p>
                    ) : (
                      partyChat.map((m) => (
                        <div className="wt-chat-msg" key={m.id}>
                          <strong>{m.sender}</strong>
                          <span>{m.text}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <form className="wt-chat-form" onSubmit={sendChat}>
                    <input
                      type="text"
                      placeholder="Message watch party…"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                    />
                    <button type="submit" className="primary small">Send</button>
                  </form>
                </>
              )}
              {wtNotice && <small className="hint">{wtNotice}</small>}
            </div>
          ) : tab === 'episodes' ? (
            <div className="player-body">
              {customSources.length > 0 && (
                <div className="server-row">
                  <span className="server-label">ATTACHED</span>
                  {customSources.map((s, idx) => (
                    <button
                      key={`${s.uri}-${idx}`}
                      type="button"
                      className={`chip ${activeSourceIdx === idx ? 'active' : ''}`}
                      onClick={() => setActiveSourceIdx(idx)}
                    >
                      {s.version} · {s.server}
                    </button>
                  ))}
                </div>
              )}

              {(['SUB', 'DUB'] as const).map((lang) => {
                if (lang === 'DUB' && typeof title.dub === 'number' && episode > title.dub) return null;
                const list = servers
                  .map((s, i) => ({ ...s, idx: i }))
                  .filter((s) => s.version === lang);
                if (!list.length) return null;
                return (
                  <div className="server-row" key={lang}>
                    <span className="server-label">{lang}</span>
                    {list.map((s) => (
                      <button
                        key={`${lang}-${s.idx}`}
                        type="button"
                        className={`chip ${activeSourceIdx < 0 && activeServerIdx === s.idx ? 'active' : ''}`}
                        onClick={() => {
                          setActiveSourceIdx(-1);
                          setActiveServerIdx(s.idx);
                          resolveOnlineServer(s.version, s.server);
                        }}
                      >
                        {s.server}
                      </button>
                    ))}
                  </div>
                );
              })}

              <div className="ep-pager">
                <strong>Episodes ({episode} / {totalEps})</strong>
                <div>
                  {epOffset > 0 && (
                    <button type="button" className="smallbtn" onClick={() => setEpOffset((o) => Math.max(0, o - 25))}>
                      ‹ Prev
                    </button>
                  )}
                  {epOffset + 25 < totalEps && (
                    <button type="button" className="smallbtn" onClick={() => setEpOffset((o) => o + 25)}>
                      Next ›
                    </button>
                  )}
                </div>
              </div>
              <div className="ep-grid-player">
                {Array.from({ length: Math.min(25, totalEps - epOffset) }, (_, i) => epOffset + i + 1).map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`chip ${n === episode ? 'active' : ''}`}
                    onClick={() => {
                      persistProgress();
                      sendRoomSync('episode', { episode: n, animeId: title.id, animeTitle: shownTitle });
                      onEpisodeChange(n);
                    }}
                  >
                    Ep {n}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="player-body">
              <div className="star-row">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="star"
                    aria-label={`${n} stars`}
                    onClick={() => onSaveStars(key, noteStars === n ? 0 : n)}
                  >
                    {n <= noteStars ? '★' : '☆'}
                  </button>
                ))}
                <span className="hint">Private to this browser</span>
              </div>
              <form className="note-form" onSubmit={handleAddNote}>
                <textarea
                  rows={2}
                  maxLength={600}
                  placeholder="Your thoughts on this episode…"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                />
                <button className="primary small" type="submit">Save note</button>
              </form>
              <div className="notes-list">
                {notes.map((n, idx) => (
                  <div className="note-card" key={idx}>
                    <div className="note-meta">
                      <span>You</span>
                      {n.at >= 0 && (
                        <button
                          type="button"
                          className="smallbtn"
                          onClick={() => {
                            if (videoRef.current) videoRef.current.currentTime = n.at / 1000;
                          }}
                        >
                          {formatTime(n.at / 1000)}
                        </button>
                      )}
                      <button
                        type="button"
                        className="smallbtn"
                        onClick={() => onSaveNotes(key, notes.filter((_, j) => j !== idx))}
                      >
                        Delete
                      </button>
                    </div>
                    <p>{n.text}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
