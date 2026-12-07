/**
 * Validation for news video media.
 *
 * Videos are never written to PostgreSQL/Neon. Only a validated external HTTPS
 * URL is stored and the browser plays it through a lazy facade player. This
 * module is pure so it can be unit-tested and reused by both API routes.
 */

export type VideoProvider = "youtube" | "vimeo" | "file";

export interface ValidatedVideo {
  provider: VideoProvider;
  /** Canonical URL stored in the database. */
  url: string;
  /** URL used inside the iframe/video element. */
  embedUrl: string;
  /** Provider-specific id (null for direct files). */
  videoId: string | null;
  /** Optional poster image; direct files have none. */
  thumbnailUrl: string | null;
}

export type NewsMediaErrorCode =
  | "NEWS_TITLE_TOO_LONG"
  | "NEWS_CONTENT_TOO_LONG"
  | "VIDEO_URL_REQUIRED"
  | "VIDEO_URL_INVALID"
  | "VIDEO_URL_TOO_LONG"
  | "VIDEO_URL_NOT_HTTPS"
  | "VIDEO_HOST_UNSUPPORTED"
  | "VIDEO_ID_INVALID"
  | "VIDEO_FILE_TYPE_UNSUPPORTED"
  | "VIDEO_FILE_UPLOAD_UNSUPPORTED";

export class NewsMediaError extends Error {
  code: NewsMediaErrorCode;
  status: number;

  constructor(code: NewsMediaErrorCode, message: string, status = 400) {
    super(message);
    this.name = "NewsMediaError";
    this.code = code;
    this.status = status;
  }
}

const MAX_URL_LENGTH = 2048;
/** Keep multipart news uploads below the platform request-body ceiling. */
export const NEWS_MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const NEWS_TITLE_MAX_LENGTH = 240;
export const NEWS_CONTENT_MAX_LENGTH = 12_000;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "youtu.be",
]);
const VIMEO_HOSTS = new Set(["vimeo.com", "player.vimeo.com"]);
const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|::1$)/i;
const IP_LITERAL_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$|^\[[0-9a-f:]+\]$|^[0-9a-f]*:[0-9a-f:]+$/i;

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
}

function validateHttpsUrl(raw: string): URL {
  const value = raw.trim();
  if (!value) {
    throw new NewsMediaError("VIDEO_URL_REQUIRED", "رابط الفيديو مطلوب");
  }
  if (value.length > MAX_URL_LENGTH) {
    throw new NewsMediaError("VIDEO_URL_TOO_LONG", "رابط الفيديو أطول من الحد المسموح");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new NewsMediaError("VIDEO_URL_INVALID", "رابط الفيديو غير صالح");
  }

  if (url.protocol !== "https:") {
    throw new NewsMediaError("VIDEO_URL_NOT_HTTPS", "يجب أن يبدأ رابط الفيديو بـ https");
  }
  if (url.username || url.password) {
    throw new NewsMediaError("VIDEO_URL_INVALID", "رابط الفيديو لا يقبل بيانات دخول");
  }
  return url;
}

function youtubeId(url: URL): string | null {
  const host = normalizeHost(url.hostname);
  const segments = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") return segments[0] ?? null;
  if (url.pathname === "/watch") return url.searchParams.get("v");
  if (segments[0] === "shorts" || segments[0] === "embed" || segments[0] === "live") {
    return segments[1] ?? null;
  }
  return null;
}

function isYoutubeId(value: string | null): value is string {
  return Boolean(value && /^[A-Za-z0-9_-]{6,20}$/.test(value));
}

function vimeoId(url: URL): string | null {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] === "video") return segments[1] ?? null;
  const last = segments[segments.length - 1];
  return last && /^\d+$/.test(last) ? last : null;
}

function isVimeoId(value: string | null): value is string {
  return Boolean(value && /^\d{5,12}$/.test(value));
}

function fileExtension(url: URL): string | null {
  const match = url.pathname.toLowerCase().match(/\.(mp4|webm)$/);
  return match ? match[1] : null;
}

/**
 * Validate a video URL and return the canonical URL plus the player URL.
 * Throws `NewsMediaError` with a stable code for every rejection path.
 */
export function validateVideoUrl(raw: string): ValidatedVideo {
  const url = validateHttpsUrl(raw);
  const host = normalizeHost(url.hostname);

  if (YOUTUBE_HOSTS.has(host)) {
    const id = youtubeId(url);
    if (!isYoutubeId(id)) {
      throw new NewsMediaError("VIDEO_ID_INVALID", "تعذّر قراءة معرّف فيديو يوتيوب");
    }
    return {
      provider: "youtube",
      url: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0`,
      videoId: id,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }

  if (VIMEO_HOSTS.has(host)) {
    const id = vimeoId(url);
    if (!isVimeoId(id)) {
      throw new NewsMediaError("VIDEO_ID_INVALID", "تعذّر قراءة معرّف فيديو Vimeo");
    }
    return {
      provider: "vimeo",
      url: `https://vimeo.com/${id}`,
      embedUrl: `https://player.vimeo.com/video/${id}`,
      videoId: id,
      thumbnailUrl: null,
    };
  }

  // Direct files are played by the <video> element. Reject local/private hosts
  // and unsupported extensions so a stored link can never point at an internal
  // service or a non-media resource.
  if (
    PRIVATE_HOST_PATTERN.test(host) ||
    IP_LITERAL_PATTERN.test(host) ||
    /\.(?:local|localhost|internal|lan)$/i.test(host) ||
    !host.includes(".")
  ) {
    throw new NewsMediaError("VIDEO_HOST_UNSUPPORTED", "مصدر الفيديو غير مسموح");
  }
  const extension = fileExtension(url);
  if (!extension) {
    throw new NewsMediaError(
      "VIDEO_FILE_TYPE_UNSUPPORTED",
      "المسموح: يوتيوب، Vimeo، أو رابط مباشر بصيغة MP4/WebM",
    );
  }

  return {
    provider: "file",
    url: url.toString(),
    embedUrl: url.toString(),
    videoId: null,
    thumbnailUrl: null,
  };
}

/** Explicit rejection used when a client tries to upload a video file. */
export function rejectVideoFileUpload(): never {
  throw new NewsMediaError(
    "VIDEO_FILE_UPLOAD_UNSUPPORTED",
    "رفع ملفات الفيديو غير متاح بعد. استخدم رابط يوتيوب أو Vimeo أو رابط MP4/WebM مباشر.",
    415,
  );
}

/** A post must contain text, a title, or validated media. */
export function validateNewsPostText(input: {
  title: unknown;
  content: unknown;
}): { title: string | null; content: string } {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const content = typeof input.content === "string" ? input.content.trim() : "";
  if (title.length > NEWS_TITLE_MAX_LENGTH) {
    throw new NewsMediaError("NEWS_TITLE_TOO_LONG", `عنوان المنشور أطول من ${NEWS_TITLE_MAX_LENGTH} حرفًا`);
  }
  if (content.length > NEWS_CONTENT_MAX_LENGTH) {
    throw new NewsMediaError("NEWS_CONTENT_TOO_LONG", `نص المنشور أطول من ${NEWS_CONTENT_MAX_LENGTH} حرفًا`);
  }
  return { title: title || null, content };
}
