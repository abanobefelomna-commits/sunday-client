"use client";

import { useCallback, useRef, useState } from "react";
import { Play } from "lucide-react";
import { useI18n } from "../lib/app-i18n";
import type { NewsVideoDescriptor } from "../lib/news-video";

/**
 * Lazy video facade.
 *
 * Nothing is requested from YouTube/Vimeo (or the MP4 host) until the member
 * presses play, so a feed with videos stays light and no third-party cookies
 * are set on page load.
 */
export function NewsVideoPlayer({
  video,
  title,
  posterUrl,
}: {
  video: NewsVideoDescriptor;
  title?: string | null;
  posterUrl?: string | null;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const label = title?.trim() || t("news.videoLabel");

  const activate = useCallback(() => setActive(true), []);

  if (active) {
    return (
      <div
        className="mt-2 bg-slate-950 overflow-hidden"
        ref={frameRef}
        style={{ aspectRatio: "16 / 9" }}
      >
        {video.provider === "file" ? (
          <video
            src={video.embedUrl}
            controls
            autoPlay
            playsInline
            poster={video.thumbnailUrl || posterUrl || undefined}
            preload="none"
            className="w-full h-full object-contain bg-black"
          >
            {t("news.videoUnsupported")}
          </video>
        ) : (
          <iframe
            src={video.embedUrl}
            title={label}
            className="w-full h-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={activate}
      className="mt-2 relative block w-full bg-slate-950 overflow-hidden group"
      style={{ aspectRatio: "16 / 9" }}
      aria-label={t("news.videoPlay", { title: label })}
    >
      {video.thumbnailUrl || posterUrl ? (
        <img
          src={video.thumbnailUrl || posterUrl || undefined}
          alt=""
          loading="lazy"
          className="w-full h-full object-cover opacity-90 group-hover:opacity-100 group-hover:scale-[1.02] transition duration-300"
        />
      ) : (
        <span className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-950" aria-hidden="true" />
      )}

      <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
        <span className="w-16 h-16 rounded-full bg-white/95 text-slate-900 flex items-center justify-center shadow-2xl group-hover:scale-105 transition">
          <Play className="w-7 h-7 ms-0.5 fill-current" />
        </span>
      </span>

      <span className="absolute bottom-0 inset-x-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent px-3 py-2 text-[11px] font-semibold text-white">
        <span className="truncate">{label}</span>
        <span className="shrink-0 opacity-80 uppercase tracking-wide">
          {video.provider === "youtube" ? "YouTube" : video.provider === "vimeo" ? "Vimeo" : "MP4"}
        </span>
      </span>
    </button>
  );
}
