/**
 * Client-side video descriptor for a news post.
 *
 * Only external URLs are ever stored. This module rebuilds the embed URL from
 * the stored provider/id so the browser can lazily load a facade player without
 * downloading anything from the video host until the member asks to play.
 */

export type NewsVideoProvider = "youtube" | "vimeo" | "file";

export interface NewsVideoDescriptor {
  provider: NewsVideoProvider;
  /** Canonical page URL the member can open directly. */
  url: string;
  /** URL used by the iframe / <video> element. */
  embedUrl: string;
  videoId: string | null;
  thumbnailUrl: string | null;
}

export interface NewsVideoSource {
  videoUrl?: string | null;
  videoProvider?: string | null;
  videoId?: string | null;
  videoThumbnail?: string | null;
}

function isProvider(value: string | null | undefined): value is NewsVideoProvider {
  return value === "youtube" || value === "vimeo" || value === "file";
}

/**
 * Returns null when the post has no playable video or the stored metadata is
 * not trustworthy. A partially written row degrades to a plain link rather
 * than rendering a broken player.
 */
export function describeNewsVideo(source: NewsVideoSource): NewsVideoDescriptor | null {
  const url = source.videoUrl?.trim();
  if (!url || !/^https:\/\//i.test(url)) return null;

  const validated = previewNewsVideoUrl(url);
  if (!validated) return null;
  if (isProvider(source.videoProvider) && source.videoProvider !== validated.provider) return null;
  return {
    ...validated,
    thumbnailUrl: source.videoThumbnail || validated.thumbnailUrl,
  };
}

/** Build a safe, lazy-preview descriptor for a URL before it reaches the API. */
export function previewNewsVideoUrl(raw: string): NewsVideoDescriptor | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;

  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const ipLiteral = /^(?:\d{1,3}\.){3}\d{1,3}$|^\[[0-9a-f:]+\]$|^[0-9a-f]*:[0-9a-f:]+$/i.test(host);
  if (
    ipLiteral ||
    /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(host) ||
    /\.(?:local|localhost|internal|lan)$/i.test(host)
  ) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const isYouTube = ["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host);
  if (isYouTube) {
    const id = host === "youtu.be"
      ? segments[0]
      : url.pathname === "/watch"
        ? url.searchParams.get("v") || undefined
        : ["shorts", "embed", "live"].includes(segments[0] || "")
          ? segments[1]
          : undefined;
    if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id)) return null;
    return {
      provider: "youtube",
      url: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0&autoplay=1`,
      videoId: id,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = segments[0] === "video" ? segments[1] : segments.at(-1);
    if (!id || !/^\d{5,12}$/.test(id)) return null;
    return {
      provider: "vimeo",
      url: `https://vimeo.com/${id}`,
      embedUrl: `https://player.vimeo.com/video/${id}?autoplay=1`,
      videoId: id,
      thumbnailUrl: null,
    };
  }

  if (/\.(mp4|webm)$/i.test(url.pathname) && host.includes(".")) {
    return {
      provider: "file",
      url: url.toString(),
      embedUrl: url.toString(),
      videoId: null,
      thumbnailUrl: null,
    };
  }
  return null;
}
