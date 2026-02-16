// src/youtube/interfaces/youtube.interface.ts

/**
 * Информация о YouTube видео
 */
export interface IYouTubeVideoInfo {
  title: string;
  author: string;
  lengthSeconds: string;
  viewCount: string;
  thumbnailUrl?: string;
}

/**
 * Результат загрузки аудио
 */
export interface IAudioDownloadResult {
  buffer: Buffer;
  info: IYouTubeVideoInfo;
  filename: string;
  mimeType: string;
}

/**
 * Ответ от yt-dlp --dump-json
 * Это полная структура JSON, который возвращает yt-dlp
 */
export interface IYtDlpVideoInfo {
  id: string; // ID видео
  title: string; // Название видео
  thumbnail: string; // URL превью
  description: string; // Описание
  uploader: string; // Автор (основное поле)
  uploader_id: string; // ID автора
  uploader_url: string; // URL канала
  channel_id: string; // ID канала
  channel_url: string; // URL канала
  duration: number; // Длительность в секундах
  view_count: number; // Количество просмотров
  average_rating: number | null; // Средний рейтинг
  age_limit: number; // Возрастное ограничение
  webpage_url: string; // URL страницы
  categories: string[]; // Категории
  tags: string[]; // Теги
  playable_in_embed: boolean; // Можно ли встроить
  live_status: string; // Статус (not_live, is_live, was_live)
  release_timestamp: number | null; // Timestamp релиза

  // Дополнительные поля (могут отсутствовать)
  channel?: string; // Название канала
  upload_date?: string; // Дата загрузки (YYYYMMDD)
  timestamp?: number; // Unix timestamp
  availability?: string; // Доступность видео
  like_count?: number; // Лайки
  dislike_count?: number; // Дизлайки
  comment_count?: number; // Комментарии

  // Форматы (массив доступных качеств)
  formats?: IYtDlpFormat[];

  // Автоматические субтитры
  automatic_captions?: Record<string, any>;

  // Субтитры
  subtitles?: Record<string, any>;
}

/**
 * Информация о формате видео/аудио
 */
export interface IYtDlpFormat {
  format_id: string;
  format_note: string;
  ext: string; // Расширение (mp4, webm, m4a)
  protocol: string;
  acodec: string; // Аудио кодек
  vcodec: string; // Видео кодек
  url: string;
  width: number | null;
  height: number | null;
  fps: number | null;
  rows: number;
  columns: number;
  fragments: any[];
  resolution: string;
  aspect_ratio: number | null;
  http_headers: Record<string, string>;
  audio_ext: string;
  video_ext: string;
  format: string;
  filesize: number | null;
  tbr: number | null; // Total bitrate
  abr: number | null; // Audio bitrate
  vbr: number | null; // Video bitrate
}
