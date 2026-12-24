import React, { useEffect, useState } from 'react';
import { api } from '../api';
import type { CommentItem } from '../types';

interface CommentsSectionProps {
  animeId: string;
  userName: string;
}

const EMOJIS = ['🔥', '😭', '😍', '😂', '🤯', '✨', '💯', '👏', '🥹', '😤', '👀', '⚔️', '❤️', '🙏', '🎉', '😴'];

const STICKERS = [
  { id: 'hype', label: 'PEAK!', emoji: '🔥' },
  { id: 'cry', label: 'TEARS', emoji: '😭' },
  { id: 'love', label: 'UWU', emoji: '🥰' },
  { id: 'shock', label: 'NANI?!', emoji: '😱' },
  { id: 'clap', label: '10/10', emoji: '👏' },
  { id: 'goat', label: 'GOAT', emoji: '🐐' },
  { id: 'sleep', label: 'MID', emoji: '💤' },
  { id: 'fight', label: 'FIGHT!', emoji: '⚔️' },
];

const CURATED_GIFS = [
  { label: 'Hype', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExaXJqdzR1cDFlcXB0OHp2cG5qOWJ4dHJpOTNiaTZrOTk1NW56ZzE2diZlcD12MV9naWZzX3NlYXJjaCZjdD1n/naiatn5LxTOsU/giphy.gif' },
  { label: 'Clap', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExaDl1Yzh6dWJrdDhlZ3lrcnM3NHBqOW1oYWV6YnE0NXd6bDZpMThzOCZlcD12MV9naWZzX3NlYXJjaCZjdD1n/Diym3aZO1dHzO/giphy.gif' },
  { label: 'Shocked', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExZ3B2ZTF6ejhucTV5ZGxqdGZvdnQ4bDZqODFjcHVjM2J1eTdpbjB5dCZlcD12MV9naWZzX3NlYXJjaCZjdD1n/1L5YuA6wpFcO4/giphy.gif' },
  { label: 'Laugh', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExcjV0dHVwM3M5eDZrY215YjE0NXF0bnAydXVrZ2s3YnQ5dmM0czV6bSZlcD12MV9naWZzX3NlYXJjaCZjdD1n/lszAB3TzFtRaU/giphy.gif' },
  { label: 'Crying', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExcm94NTF4M2c2M2Z6bmJzOGs5dDVuNzVscHN1bnR4bDdkNWN1ajM5NyZlcD12MV9naWZzX3NlYXJjaCZjdD1n/L95W4wv8nnb9K/giphy.gif' },
  { label: 'Respect', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExMnV2ajB1OHM0bTV1N3c1OXM3ZjI0OTd6cG5sOW43ZG1tNGZ6cXV5biZlcD12MV9naWZzX3NlYXJjaCZjdD1n/1000WjcUQeqOaY/giphy.gif' },
];

function timeAgo(ts: number): string {
  const diff = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function renderStickerBadge(stickerId?: string) {
  if (!stickerId) return null;
  const s = STICKERS.find((x) => x.id === stickerId);
  if (!s) return null;
  return (
    <div className="comment-sticker">
      <span>{s.emoji}</span>
      <b>{s.label}</b>
    </div>
  );
}

export const CommentsSection: React.FC<CommentsSectionProps> = ({ animeId, userName }) => {
  const [items, setItems] = useState<CommentItem[]>([]);
  const [text, setText] = useState('');
  const [sticker, setSticker] = useState('');
  const [gif, setGif] = useState('');
  const [gifQuery, setGifQuery] = useState('');
  const [gifResults, setGifResults] = useState(CURATED_GIFS.map((g, i) => ({ id: String(i), ...g })));
  const [customGif, setCustomGif] = useState('');
  const [picker, setPicker] = useState<null | 'emoji' | 'sticker' | 'gif'>(null);

  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replySticker, setReplySticker] = useState('');
  const [replyGif, setReplyGif] = useState('');
  const [replyPicker, setReplyPicker] = useState<null | 'emoji' | 'sticker' | 'gif'>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (picker !== 'gif' && replyPicker !== 'gif') return;
    const t = window.setTimeout(() => {
      api.gifs(gifQuery)
        .then((res) => {
          if (res.items?.length) setGifResults(res.items);
        })
        .catch(() => {});
    }, 280);
    return () => window.clearTimeout(t);
  }, [gifQuery, picker, replyPicker]);

  useEffect(() => {
    api.comments(animeId)
      .then((res) => setItems(res.items || []))
      .catch(() => setItems([]));
  }, [animeId]);

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!text.trim() && !sticker && !gif) || sending) return;
    setSending(true);
    try {
      const res = await api.postComment(animeId, {
        author: userName || 'Guest',
        text: text.trim(),
        sticker,
        gif,
      });
      setItems(res.items);
      setText('');
      setSticker('');
      setGif('');
      setPicker(null);
    } finally {
      setSending(false);
    }
  };

  const submitReply = async (cid: string, e: React.FormEvent) => {
    e.preventDefault();
    if ((!replyText.trim() && !replySticker && !replyGif) || sending) return;
    setSending(true);
    try {
      const res = await api.postReply(animeId, cid, {
        author: userName || 'Guest',
        text: replyText.trim(),
        sticker: replySticker,
        gif: replyGif,
      });
      setItems(res.items);
      setReplyTo(null);
      setReplyText('');
      setReplySticker('');
      setReplyGif('');
      setReplyPicker(null);
    } finally {
      setSending(false);
    }
  };

  const handleLike = async (cid: string) => {
    try {
      const res = await api.likeComment(animeId, cid);
      setItems(res.items);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="comments-box">
      <div className="comments-head">
        <h3>Community Comments ({items.length})</h3>
        <span className="hint">Visible to everyone</span>
      </div>

      <form className="comment-composer" onSubmit={submitComment}>
        <textarea
          rows={2}
          maxLength={800}
          placeholder={`Comment as ${userName || 'Guest'}…`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />

        {(sticker || gif) && (
          <div className="composer-preview">
            {sticker && (
              <div className="preview-chip">
                {renderStickerBadge(sticker)}
                <button type="button" onClick={() => setSticker('')}>×</button>
              </div>
            )}
            {gif && (
              <div className="preview-chip">
                <img src={gif} alt="Selected GIF" />
                <button type="button" onClick={() => setGif('')}>×</button>
              </div>
            )}
          </div>
        )}

        <div className="composer-toolbar">
          <div className="composer-tools">
            <button
              type="button"
              className={`chip ${picker === 'emoji' ? 'active' : ''}`}
              onClick={() => setPicker(picker === 'emoji' ? null : 'emoji')}
            >
              😊 Emoji
            </button>
            <button
              type="button"
              className={`chip ${picker === 'sticker' ? 'active' : ''}`}
              onClick={() => setPicker(picker === 'sticker' ? null : 'sticker')}
            >
              🏷 Sticker
            </button>
            <button
              type="button"
              className={`chip ${picker === 'gif' ? 'active' : ''}`}
              onClick={() => setPicker(picker === 'gif' ? null : 'gif')}
            >
              GIF
            </button>
          </div>
          <button type="submit" className="primary small" disabled={sending}>
            {sending ? 'Posting…' : 'Post'}
          </button>
        </div>

        {picker === 'emoji' && (
          <div className="picker-tray emoji-tray">
            {EMOJIS.map((em) => (
              <button key={em} type="button" onClick={() => setText((t) => t + em)}>
                {em}
              </button>
            ))}
          </div>
        )}

        {picker === 'sticker' && (
          <div className="picker-tray sticker-tray">
            {STICKERS.map((s) => (
              <button
                key={s.id}
                type="button"
                className="sticker-pick"
                onClick={() => {
                  setSticker(s.id);
                  setPicker(null);
                }}
              >
                <span>{s.emoji}</span>
                <b>{s.label}</b>
              </button>
            ))}
          </div>
        )}

        {picker === 'gif' && (
          <div className="picker-tray gif-tray">
            <div className="gif-url-row">
              <input
                type="search"
                placeholder="Search GIPHY anime GIFs…"
                value={gifQuery}
                onChange={(e) => setGifQuery(e.target.value)}
              />
              <input
                type="url"
                placeholder="Or paste GIF URL…"
                value={customGif}
                onChange={(e) => setCustomGif(e.target.value)}
              />
              <button
                type="button"
                className="ghost small"
                onClick={() => {
                  if (customGif.startsWith('https://')) {
                    setGif(customGif.trim());
                    setCustomGif('');
                    setPicker(null);
                  }
                }}
              >
                Use
              </button>
            </div>
            <div className="gif-grid">
              {gifResults.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setGif(g.url);
                    setPicker(null);
                  }}
                >
                  <img src={g.url} alt={g.label} loading="lazy" />
                  <span>{g.label}</span>
                </button>
              ))}
            </div>
            <div className="giphy-credit">Powered by <b>GIPHY</b></div>
          </div>
        )}
      </form>

      <div className="comments-list">
        {items.length === 0 ? (
          <p className="hint" style={{ textAlign: 'center', padding: '18px 0' }}>
            Be the first to share your thoughts!
          </p>
        ) : (
          items.map((c) => (
            <div className="comment-card" key={c.id}>
              <div className="comment-meta">
                <div className="comment-author">
                  <span className="comment-avatar">{c.author.slice(0, 1).toUpperCase()}</span>
                  <strong>{c.author}</strong>
                </div>
                <small>{timeAgo(c.at)}</small>
              </div>

              {c.text && <p className="comment-text">{c.text}</p>}
              {renderStickerBadge(c.sticker)}
              {c.gif && <img className="comment-gif" src={c.gif} alt="GIF" loading="lazy" />}

              <div className="comment-actions">
                <button type="button" className="smallbtn" onClick={() => handleLike(c.id)}>
                  👍 {c.likes || 0}
                </button>
                <button
                  type="button"
                  className="smallbtn"
                  onClick={() => setReplyTo(replyTo === c.id ? null : c.id)}
                >
                  Reply
                </button>
              </div>

              {c.replies && c.replies.length > 0 && (
                <div className="replies-list">
                  {c.replies.map((r) => (
                    <div className="reply-card" key={r.id}>
                      <div className="comment-meta">
                        <strong>{r.author}</strong>
                        <small>{timeAgo(r.at)}</small>
                      </div>
                      {r.text && <p className="comment-text">{r.text}</p>}
                      {renderStickerBadge(r.sticker)}
                      {r.gif && <img className="comment-gif" src={r.gif} alt="GIF" loading="lazy" />}
                    </div>
                  ))}
                </div>
              )}

              {replyTo === c.id && (
                <form className="reply-form" onSubmit={(e) => submitReply(c.id, e)}>
                  <input
                    type="text"
                    placeholder={`Reply to ${c.author}…`}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                  />
                  <div className="composer-toolbar">
                    <div className="composer-tools">
                      <button
                        type="button"
                        className="chip"
                        onClick={() => setReplyPicker(replyPicker === 'emoji' ? null : 'emoji')}
                      >
                        😊
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => setReplyPicker(replyPicker === 'sticker' ? null : 'sticker')}
                      >
                        🏷
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => setReplyPicker(replyPicker === 'gif' ? null : 'gif')}
                      >
                        GIF
                      </button>
                    </div>
                    <button type="submit" className="primary small" disabled={sending}>
                      Reply
                    </button>
                  </div>
                  {replyPicker === 'emoji' && (
                    <div className="picker-tray emoji-tray">
                      {EMOJIS.map((em) => (
                        <button key={em} type="button" onClick={() => setReplyText((t) => t + em)}>
                          {em}
                        </button>
                      ))}
                    </div>
                  )}
                  {replyPicker === 'sticker' && (
                    <div className="picker-tray sticker-tray">
                      {STICKERS.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className="sticker-pick"
                          onClick={() => {
                            setReplySticker(s.id);
                            setReplyPicker(null);
                          }}
                        >
                          <span>{s.emoji}</span>
                          <b>{s.label}</b>
                        </button>
                      ))}
                    </div>
                  )}
                  {replyPicker === 'gif' && (
                    <div className="picker-tray gif-tray">
                      <div className="gif-url-row">
                        <input
                          type="search"
                          placeholder="Search GIPHY GIFs…"
                          value={gifQuery}
                          onChange={(e) => setGifQuery(e.target.value)}
                        />
                      </div>
                      <div className="gif-grid">
                        {gifResults.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => {
                              setReplyGif(g.url);
                              setReplyPicker(null);
                            }}
                          >
                            <img src={g.url} alt={g.label} loading="lazy" />
                            <span>{g.label}</span>
                          </button>
                        ))}
                      </div>
                      <div className="giphy-credit">Powered by <b>GIPHY</b></div>
                    </div>
                  )}
                </form>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
