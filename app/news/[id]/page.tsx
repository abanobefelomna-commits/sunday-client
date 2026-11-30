"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Calendar, Globe, Pin, Share2 } from "lucide-react";
import { toast } from "sonner";
import AppHeader from "../../components/AppHeader";
import BottomNav from "../../components/BottomNav";
import { EmptyState, SkeletonRows } from "../../components/ui";
import { getImageUrl, getNewsItem, type NewsItem } from "../../lib/api";
import { formatDateFor, initials } from "../../lib/format";
import { useI18n } from "../../lib/app-i18n";

export default function NewsDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { t, locale, direction } = useI18n();
  const [item, setItem] = useState<NewsItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getNewsItem(id)
      .then((data) => {
        if (!active) return;
        setItem(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t("newsDetail.loadError"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, t]);

  const handleShare = async () => {
    const shareUrl = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({
          title: item?.title || t("nav.news"),
          text: item?.content?.slice(0, 140),
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or share failed; fall back to clipboard.
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success(t("newsDetail.copiedLink"));
    } catch {
      toast.error(t("newsDetail.loadError"));
    }
  };

  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-32">
      <AppHeader />

      <main className="pg">
        <div className="flex items-center justify-between gap-3">
          <Link href="/news" className="btn ghost sm inline-flex items-center gap-2">
            <BackIcon className="h-4 w-4" aria-hidden="true" />
            <span>{t("newsDetail.backAll")}</span>
          </Link>

          {item && (
            <button
              type="button"
              onClick={handleShare}
              className="btn ghost sm inline-flex items-center gap-2"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              <span>{t("newsDetail.share")}</span>
            </button>
          )}
        </div>

        {loading ? (
          <SkeletonRows rows={4} />
        ) : error || !item ? (
          <EmptyState
            icon="📰"
            title={t("newsDetail.notFound")}
            description={error || t("newsDetail.loadError")}
            action={
              <Link href="/news" className="btn">
                {t("newsDetail.backAll")}
              </Link>
            }
          />
        ) : (
          <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm overflow-hidden coptic-motif-card">
            {item.image && (
              <div className="bg-slate-950 max-h-[460px] overflow-hidden flex items-center justify-center">
                <img
                  src={getImageUrl(item.image)}
                  alt={item.title || t("news.imageAlt")}
                  className="w-full h-auto max-h-[460px] object-cover"
                />
              </div>
            )}

            <div className="p-5 sm:p-8 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {item.author?.avatar ? (
                    <img
                      src={getImageUrl(item.author.avatar)}
                      alt={item.authorName || item.author.name}
                      className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white text-sm font-bold shrink-0">
                      {initials(item.authorName || item.author?.name || "✝")}
                    </div>
                  )}
                  <div className="min-w-0">
                    <b className="block text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                      {item.authorName || item.author?.name || t("news.authorFallback")}
                    </b>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("newsDetail.publishedAt", {
                          date: formatDateFor(item.createdAt, locale),
                        })}
                      </span>
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    </div>
                  </div>
                </div>

                {item.isPinned && (
                  <span className="bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-xs px-3 py-1 rounded-full font-bold inline-flex items-center gap-1.5 border border-amber-300 dark:border-amber-800">
                    <Pin className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    <span>{t("newsDetail.pinned")}</span>
                  </span>
                )}
              </div>

              {item.title && (
                <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
                  {item.title}
                </h1>
              )}

              <div
                dir="auto"
                className="text-sm sm:text-base text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed"
              >
                {item.content}
              </div>
            </div>
          </article>
        )}
      </main>

      <BottomNav />
    </div>
  );
}
