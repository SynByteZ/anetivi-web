export interface AnimeTitle {
  id: string;
  name: string;
  titleEnglish?: string;
  titleJapanese?: string;
  titleRomaji?: string;
  trailerId?: string;
  trailerSite?: string;
  img?: string;
  banner?: string;
  cachedImg?: string;
  cachedBanner?: string;
  format?: string;
  sub?: number;
  dub?: number;
  total?: number;
  genre?: string;
  desc?: string;
  status?: string;
  premiere?: string;
  duration?: number;
  seasons?: AnimeTitle[];
  origin?: string;
}

export interface VideoSource {
  version: string;
  server: string;
  quality: string;
  uri: string;
}

export interface PlaybackProgress {
  pos: number;
  duration: number;
  done?: boolean;
  opened?: boolean;
  embedded?: boolean;
  at: number;
  series?: string;
}

export interface EpisodeNote {
  text: string;
  at: number;
}

export interface UserReaction {
  stars?: number | null;
  feeling?: number | null;
}

export interface ScheduleItem {
  time: number;
  ep: number;
  name: string;
  img: string;
}

export interface EpisodeServerOption {
  version: string;
  server: string;
  dataId?: string;
}

export type FilterOptions = Record<string, [string, string][]>;

export type TabName = 'Home' | 'Browse' | 'Schedule' | 'My List' | 'Profile' | 'Detail';

export interface CommentReply {
  id: string;
  author: string;
  text: string;
  sticker?: string;
  gif?: string;
  at: number;
}

export interface CommentItem {
  id: string;
  author: string;
  text: string;
  sticker?: string;
  gif?: string;
  likes: number;
  at: number;
  replies: CommentReply[];
}

export interface AppState {
  name: string;
  theme: 'dark' | 'light';
  titleLang: 'english' | 'japanese';
  quality: string;
  defaultAudio: 'SUB' | 'DUB';
  autoNext: boolean;
  autoTrailer: boolean;
  autoCaptions: boolean;
  heroIntervalSec: number;
  cover?: string;
  saved: string[];
  recent: Record<string, { ep: number; at: number }>;
  progress: Record<string, PlaybackProgress>;
  sources: Record<string, VideoSource[]>;
  reactions: Record<string, UserReaction>;
  notes: Record<string, EpisodeNote[]>;
  noteStars: Record<string, number>;
  terms: string[];
  titles: Record<string, AnimeTitle>;
}
