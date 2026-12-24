"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronDown,
  Globe,
  Image as ImageIcon,
  MessageCircle,
  Pencil,
  Pin,
  RefreshCw,
  Share2,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import OfflineDataNotice from "./OfflineDataNotice";
import { NewsVideoPlayer } from "./NewsVideoPlayer";
import { describeNewsVideo, previewNewsVideoUrl } from "../lib/news-video";
import {
  canWriteNews,
  createNews,
  createNewsComment,
  deleteNews,
  deleteNewsComment,
  getImageUrl,
  getNews,
  getNewsComments,
  likeNews,
  unlikeNews,
  updateNews,
  type AuthUser,
  type NewsComment,
  type NewsItem,
  type NewsResponse,
} from "../lib/api";
import { formatShortDateFor, initials } from "../lib/format";
import { useI18n } from "../lib/app-i18n";
import { invalidateDataCache, useCachedQuery } from "../lib/data-cache";

const COMMENT_PAGE_SIZE = 20;
const NEWS_COMMENT_MAX_LENGTH = 1000;

interface EngagementState {
  likesCount: number;
  commentsCount: number;
  likedByMe: boolean;
}

interface CommentThreadState {
  items: NewsComment[];
  page: number;
  totalPages: number;
  total: number;
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
}

const EMPTY_COMMENT_THREAD: CommentThreadState = {
  items: [],
  page: 0,
  totalPages: 0,
  total: 0,
  loaded: false,
  loading: false,
  loadingMore: false,
  error: null,
};

interface NewsFeedProps {
  user: AuthUser | null;
  variant?: "page" | "home";
  pageSize?: number;
}

export function NewsFeed({
  user,
  variant = "page",
  pageSize = variant === "home" ? 4 : 20,
}: NewsFeedProps) {
  const { t, locale, direction } = useI18n();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [editingPost, setEditingPost] = useState<NewsItem | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [removeExistingImage, setRemoveExistingImage] = useState(false);
  const [videoUrl, setVideoUrl] = useState("");

  const isNewsAuthor = canWriteNews(user);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadGeneration = useRef(0);
  const [additionalNews, setAdditionalNews] = useState<NewsItem[]>([]);
  const [nextPage, setNextPage] = useState(2);
  const [loadingMore, setLoadingMore] = useState(false);
  const [relativeNow, setRelativeNow] = useState<number | null>(null);

  // Server-backed likes and comments. `engagement` holds optimistic/local
  // overrides for posts while the feed itself keeps the server snapshot.
  const [engagement, setEngagement] = useState<Record<string, EngagementState>>({});
  const [pendingLikes, setPendingLikes] = useState<Record<string, boolean>>({});
  const pendingLikesRef = useRef<Set<string>>(new Set());
  const [activeCommentPostId, setActiveCommentPostId] = useState<string | null>(null);
  const [commentThreads, setCommentThreads] = useState<Record<string, CommentThreadState>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [postingComments, setPostingComments] = useState<Record<string, boolean>>({});
  const postingCommentsRef = useRef<Set<string>>(new Set());
  const [deletingComments, setDeletingComments] = useState<Record<string, boolean>>({});
  const deletingCommentsRef = useRef<Set<string>>(new Set());
  const commentLoadSeq = useRef<Record<string, number>>({});

  // Lightbox
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const isHome = variant === "home";
  const newsQuery = useCachedQuery<NewsResponse>({
    type: isHome ? "news.latest" : "news",
    params: isHome
      ? { page: 1, limit: pageSize }
      : { search: debouncedSearch || null, page: 1, limit: pageSize },
    tags: ["news"],
    fetcher: (signal) =>
      getNews(isHome ? undefined : debouncedSearch || undefined, 1, pageSize, signal),
    enabled: !!user,
  });

  const news = [...(newsQuery.data?.data ?? []), ...additionalNews];
  const loading = !user || newsQuery.loading;
  const modalVideoPreview = previewNewsVideoUrl(videoUrl);

  useEffect(() => {
    if (isHome) return;
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [isHome, search]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setRelativeNow(Date.now());
    });
    const timer = window.setInterval(() => setRelativeNow(Date.now()), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    loadGeneration.current += 1;
    const resetTimer = window.setTimeout(() => {
      setAdditionalNews([]);
      setNextPage(2);
      setLoadingMore(false);
      setEngagement({});
      setCommentThreads({});
      setCommentDrafts({});
      setActiveCommentPostId(null);
    }, 0);
    return () => window.clearTimeout(resetTimer);
  }, [debouncedSearch, pageSize]);

  useEffect(() => () => {
    if (filePreview?.startsWith("blob:")) URL.revokeObjectURL(filePreview);
  }, [filePreview]);

  const refreshNews = async () => {
    setAdditionalNews([]);
    setNextPage(2);
    setEngagement({});
    setCommentThreads({});
    setCommentDrafts({});
    setActiveCommentPostId(null);
    invalidateDataCache({ types: ["news", "news.latest"], tags: ["news"] });
    await newsQuery.refetch();
  };

  const loadMore = async () => {
    if (loadingMore || nextPage > (newsQuery.data?.totalPages ?? 1)) return;
    const generation = loadGeneration.current;
    const pageToLoad = nextPage;
    setLoadingMore(true);
    try {
      const response = await getNews(
        isHome ? undefined : debouncedSearch || undefined,
        pageToLoad,
        pageSize,
      );
      if (generation === loadGeneration.current) {
        setAdditionalNews((current) => {
          const seen = new Set([...(newsQuery.data?.data ?? []), ...current].map((item) => item.id));
          return [...current, ...response.data.filter((item) => !seen.has(item.id))];
        });
        setNextPage(pageToLoad + 1);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("news.loadMoreError"));
    } finally {
      if (generation === loadGeneration.current) setLoadingMore(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const extension = file.name.split(".").pop()?.toLowerCase();
      if (file.size > 3 * 1024 * 1024) {
        toast.error(t("news.tooLarge"));
        e.target.value = "";
        return;
      }
      if (
        !(
          ["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
          ["jpg", "jpeg", "png", "webp"].includes(extension || "")
        )
      ) {
        toast.error(t("news.unsupportedImage"));
        e.target.value = "";
        return;
      }
      setSelectedFile(file);
      setFilePreview(URL.createObjectURL(file));
      setRemoveExistingImage(false);
    }
  };

  const openCreateModal = (pin = false) => {
    setEditingPost(null);
    setTitle("");
    setContent("");
    setIsPinned(pin);
    setSelectedFile(null);
    setFilePreview(null);
    setRemoveExistingImage(false);
    setVideoUrl("");
    setShowModal(true);
  };

  const openEditModal = (item: NewsItem) => {
    setEditingPost(item);
    setTitle(item.title || "");
    setContent(item.content || "");
    setIsPinned(item.isPinned);
    setSelectedFile(null);
    setFilePreview(item.image ? getImageUrl(item.image) : null);
    setRemoveExistingImage(false);
    setVideoUrl(item.videoUrl || "");
    setShowModal(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasImage = !!selectedFile || (!!editingPost?.image && !removeExistingImage);
    const hasVideo = !!videoUrl.trim();
    if (!content.trim() && !title.trim() && !hasImage && !hasVideo) {
      toast.error(t("news.required"));
      return;
    }

    setSaving(true);
    const toastId = toast.loading(editingPost ? t("news.savingEditToast") : t("news.publishingToast"));

    try {
      if (editingPost) {
        const originalVideo = editingPost.videoUrl || "";
        const nextVideo = videoUrl.trim();
        await updateNews(editingPost.id, {
          title: title.trim(),
          content: content.trim(),
          isPinned,
          imageFile: selectedFile,
          removeImage: !!editingPost.image && removeExistingImage && !selectedFile,
          videoUrl: nextVideo !== originalVideo ? nextVideo : undefined,
          removeVideo: !!originalVideo && !nextVideo,
        });
      } else {
        await createNews({
          title: title.trim() || undefined,
          content: content.trim(),
          isPinned,
          imageFile: selectedFile,
          videoUrl: videoUrl.trim() || undefined,
        });
      }

      setShowModal(false);
      toast.success(editingPost ? t("news.updateSuccess") : t("news.publishSuccess"), { id: toastId });
      setEditingPost(null);
      await refreshNews();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("news.publishError");
      toast.error(msg, { id: toastId });
    } finally {
      setSaving(false);
    }
  };

  const canManagePost = (item: NewsItem) =>
    canWriteNews(user) || (!!user?.id && item.authorId === user.id);

  const handleDelete = async (id: string) => {
    if (!confirm(t("news.deleteConfirm"))) return;
    const toastId = toast.loading(t("news.deletingToast"));
    try {
      await deleteNews(id);
      toast.success(t("news.deleteSuccess"), { id: toastId });
      await refreshNews();
    } catch {
      toast.error(t("news.deleteError"), { id: toastId });
    }
  };

  const engagementFor = (item: NewsItem): EngagementState =>
    engagement[item.id] ?? {
      likesCount: item.likesCount ?? 0,
      commentsCount: item.commentsCount ?? 0,
      likedByMe: Boolean(item.likedByMe),
    };

  const patchEngagement = (item: NewsItem, patch: Partial<EngagementState>) => {
    setEngagement((prev) => {
      const current = prev[item.id] ?? {
        likesCount: item.likesCount ?? 0,
        commentsCount: item.commentsCount ?? 0,
        likedByMe: Boolean(item.likedByMe),
      };
      return { ...prev, [item.id]: { ...current, ...patch } };
    });
  };

  const toggleLike = async (item: NewsItem) => {
    if (!user || pendingLikesRef.current.has(item.id)) return;
    pendingLikesRef.current.add(item.id);
    setPendingLikes((prev) => ({ ...prev, [item.id]: true }));

    const previous = engagementFor(item);
    const nextLiked = !previous.likedByMe;
    // Optimistic update: the button reacts immediately, then the server's
    // authoritative count replaces it (or the state rolls back on failure).
    setEngagement((prev) => ({
      ...prev,
      [item.id]: {
        ...(prev[item.id] ?? previous),
        likedByMe: nextLiked,
        likesCount: Math.max(0, previous.likesCount + (nextLiked ? 1 : -1)),
      },
    }));

    try {
      const result = nextLiked ? await likeNews(item.id) : await unlikeNews(item.id);
      setEngagement((prev) => {
        const current = prev[item.id] ?? previous;
        return {
          ...prev,
          [item.id]: {
            ...current,
            likedByMe: result.liked,
            likesCount: result.likesCount,
          },
        };
      });
      if (result.liked) {
        toast.success(t("news.likeToast"), { duration: 1500 });
      }
    } catch (error) {
      setEngagement((prev) => {
        const current = prev[item.id] ?? previous;
        return {
          ...prev,
          [item.id]: {
            ...current,
            likedByMe: previous.likedByMe,
            likesCount: previous.likesCount,
          },
        };
      });
      toast.error(
        error instanceof Error && error.message ? error.message : t("news.likeError"),
      );
    } finally {
      pendingLikesRef.current.delete(item.id);
      setPendingLikes((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const loadComments = async (item: NewsItem, page: number, replace: boolean) => {
    const postId = item.id;
    if (replace) {
      commentLoadSeq.current[postId] = (commentLoadSeq.current[postId] ?? 0) + 1;
    }
    const seq = commentLoadSeq.current[postId] ?? 0;
    setCommentThreads((prev) => {
      const current = prev[postId] ?? EMPTY_COMMENT_THREAD;
      return {
        ...prev,
        [postId]: {
          ...current,
          loading: replace,
          loadingMore: !replace,
          error: null,
        },
      };
    });

    try {
      const response = await getNewsComments(postId, page, COMMENT_PAGE_SIZE);
      if (seq !== (commentLoadSeq.current[postId] ?? 0)) return;
      setCommentThreads((prev) => {
        const current = prev[postId] ?? EMPTY_COMMENT_THREAD;
        const existing = replace ? [] : current.items;
        const seen = new Set(existing.map((comment) => comment.id));
        const items = [
          ...existing,
          ...response.data.filter((comment) => !seen.has(comment.id)),
        ];
        return {
          ...prev,
          [postId]: {
            items,
            page: response.page,
            totalPages: response.totalPages,
            total: response.total,
            loaded: true,
            loading: false,
            loadingMore: false,
            error: null,
          },
        };
      });
      patchEngagement(item, { commentsCount: response.total });
    } catch (error) {
      if (seq !== (commentLoadSeq.current[postId] ?? 0)) return;
      setCommentThreads((prev) => {
        const current = prev[postId] ?? EMPTY_COMMENT_THREAD;
        return {
          ...prev,
          [postId]: {
            ...current,
            loading: false,
            loadingMore: false,
            error:
              error instanceof Error && error.message
                ? error.message
                : t("news.commentsLoadError"),
          },
        };
      });
    }
  };

  const toggleComments = (item: NewsItem) => {
    if (activeCommentPostId === item.id) {
      setActiveCommentPostId(null);
      return;
    }
    setActiveCommentPostId(item.id);
    const thread = commentThreads[item.id];
    if (!thread?.loaded && !thread?.loading) {
      void loadComments(item, 1, true);
    }
  };

  const handleShare = (item: NewsItem) => {
    const shareText = `${item.title ? item.title + "\n\n" : ""}${item.content}\n\n${t("news.shareSuffix")}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(shareText);
      toast.success(t("news.copied"));
    } else {
      toast.info(t("news.copyReady"));
    }
  };

  const handleAddComment = async (item: NewsItem) => {
    const postId = item.id;
    if (!user || postingCommentsRef.current.has(postId)) return;
    const content = (commentDrafts[postId] ?? "").trim();
    if (!content) {
      toast.error(t("news.commentRequired"));
      return;
    }
    if (Array.from(content).length > NEWS_COMMENT_MAX_LENGTH) {
      toast.error(t("news.commentTooLong"));
      return;
    }
    const thread = commentThreads[postId];
    if (thread?.loading) return;

    postingCommentsRef.current.add(postId);
    setPostingComments((prev) => ({ ...prev, [postId]: true }));
    try {
      const response = await createNewsComment(postId, content);
      setCommentDrafts((prev) => ({ ...prev, [postId]: "" }));
      setCommentThreads((prev) => {
        const current = prev[postId] ?? { ...EMPTY_COMMENT_THREAD, loaded: true };
        const exists = current.items.some((comment) => comment.id === response.comment.id);
        const items = exists ? current.items : [...current.items, response.comment];
        const total = response.commentsCount;
        return {
          ...prev,
          [postId]: {
            ...current,
            items,
            total,
            totalPages: Math.max(1, Math.ceil(total / COMMENT_PAGE_SIZE)),
            loaded: true,
            loading: false,
            loadingMore: false,
            error: null,
          },
        };
      });
      patchEngagement(item, { commentsCount: response.commentsCount });
      toast.success(t("news.commentAdded"));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : t("news.commentError"),
      );
    } finally {
      postingCommentsRef.current.delete(postId);
      setPostingComments((prev) => {
        const next = { ...prev };
        delete next[postId];
        return next;
      });
    }
  };

  const handleDeleteComment = async (item: NewsItem, comment: NewsComment) => {
    const postId = item.id;
    if (!user || deletingCommentsRef.current.has(comment.id)) return;
    deletingCommentsRef.current.add(comment.id);
    setDeletingComments((prev) => ({ ...prev, [comment.id]: true }));

    const previousThread = commentThreads[postId];
    const previousIndex = previousThread?.items.findIndex((entry) => entry.id === comment.id) ?? -1;
    const previousEngagement = engagementFor(item);

    // Optimistic removal; restored if the server rejects the delete.
    setCommentThreads((prev) => {
      const current = prev[postId];
      if (!current) return prev;
      return {
        ...prev,
        [postId]: {
          ...current,
          items: current.items.filter((entry) => entry.id !== comment.id),
          total: Math.max(0, current.total - 1),
        },
      };
    });
    patchEngagement(item, {
      commentsCount: Math.max(0, previousEngagement.commentsCount - 1),
    });

    try {
      const response = await deleteNewsComment(postId, comment.id);
      setCommentThreads((prev) => {
        const current = prev[postId];
        if (!current) return prev;
        return {
          ...prev,
          [postId]: {
            ...current,
            total: response.commentsCount,
            totalPages: Math.max(1, Math.ceil(response.commentsCount / COMMENT_PAGE_SIZE)),
          },
        };
      });
      patchEngagement(item, { commentsCount: response.commentsCount });
      toast.success(t("news.commentDeleted"));
    } catch (error) {
      setCommentThreads((prev) => {
        const current = prev[postId];
        if (!current || current.items.some((entry) => entry.id === comment.id)) return prev;
        const items = [...current.items];
        const insertAt =
          previousIndex >= 0 && previousIndex <= items.length ? previousIndex : items.length;
        items.splice(insertAt, 0, comment);
        return {
          ...prev,
          [postId]: {
            ...current,
            items,
            total: current.total + 1,
          },
        };
      });
      patchEngagement(item, { commentsCount: previousEngagement.commentsCount });
      toast.error(
        error instanceof Error && error.message ? error.message : t("news.commentDeleteError"),
      );
    } finally {
      deletingCommentsRef.current.delete(comment.id);
      setDeletingComments((prev) => {
        const next = { ...prev };
        delete next[comment.id];
        return next;
      });
    }
  };

  const timeAgo = (dateStr: string) => {
    if (relativeNow === null) return formatShortDateFor(dateStr, locale);
    const now = relativeNow;
    const diff = now - new Date(dateStr).getTime();
    const rtf = new Intl.RelativeTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { numeric: "auto" });
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return rtf.format(0, "minute");
    if (mins < 60) return rtf.format(-mins, "minute");
    const hours = Math.floor(mins / 60);
    if (hours < 24) return rtf.format(-hours, "hour");
    const days = Math.floor(hours / 24);
    if (days < 7) return rtf.format(-days, "day");
    return formatShortDateFor(dateStr, locale);
  };

  const ViewAllArrow = direction === "rtl" ? ArrowLeft : ArrowRight;

  return (
    <>
      {isHome ? (
        <div className="surface-head">
          <div>
            <h2>{t("dashboard.latestNews")}</h2>
            <p>{t("dashboard.latestNewsHint")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isNewsAuthor ? (
              <button
                type="button"
                className="btn sm"
                onClick={() => openCreateModal()}
              >
                {t("news.newPost")}
              </button>
            ) : null}
            <Link href="/news" className="link-quiet">
              {t("common.all")} <ViewAllArrow className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex justify-between items-center mb-4 xm-hero-banner">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <span>{t("nav.news")}</span>
              <Sparkles className="w-5 h-5 text-amber-500" />
            </h1>
            <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm mt-0.5">
              {t("news.subtitle")}
            </p>
          </div>

          {isNewsAuthor && (
            <button
              type="button"
              className="btn sm flex items-center gap-1.5 shadow-md"
              onClick={() => openCreateModal()}
            >
              <span>{t("news.newPost")}</span>
            </button>
          )}
        </div>
      )}

      {/* Facebook-style Composer Box */}
      {isNewsAuthor && !isHome && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 mb-4 shadow-sm">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="w-11 h-11 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 overflow-hidden flex items-center justify-center text-white font-bold shrink-0 shadow-sm">
              {user?.avatar ? (
                <img
                  src={getImageUrl(user.avatar)}
                  alt={user.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{initials(user?.name) === "?" ? "✝" : initials(user?.name)}</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => openCreateModal()}
              className="flex-1 text-start bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700/80 text-slate-500 dark:text-slate-400 text-sm px-4 py-2.5 rounded-full transition cursor-pointer"
            >
              {t("news.composerPlaceholder", { name: user?.name?.split(" ")[0] || t("news.commentAuthorFallback") })}
            </button>
          </div>

          <div className="flex items-center justify-around pt-3">
            <button
              type="button"
              onClick={() => {
                openCreateModal();
                setTimeout(() => fileInputRef.current?.click(), 100);
              }}
              className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 px-3 py-1.5 rounded-xl transition"
            >
              <Camera className="w-4 h-4 text-emerald-500" />
              <span>{t("news.photoAd")}</span>
            </button>

            <button
              type="button"
              onClick={() => openCreateModal(true)}
              className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 px-3 py-1.5 rounded-xl transition"
            >
              <Pin className="w-4 h-4 text-amber-500" />
              <span>{t("news.pinnedAd")}</span>
            </button>

            <button
              type="button"
              onClick={() => openCreateModal()}
              className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 px-3 py-1.5 rounded-xl transition"
            >
              <Sparkles className="w-4 h-4 text-blue-500" />
              <span>{t("news.activity")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Search Input on dedicated News page */}
      {!isHome && (
        <div className="relative mb-4">
          <input
            placeholder={`🔍 ${t("news.searchPlaceholder")}`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t("common.search")}
            className="w-full px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      )}

      {!isHome && (
        <OfflineDataNotice
          visible={newsQuery.stale}
          cached={newsQuery.fromCache}
          unavailable={!newsQuery.data}
          error={newsQuery.error}
          updatedAt={newsQuery.updatedAt}
          onRetry={newsQuery.refetch}
        />
      )}

      {/* Feed of Posts */}
      <div className="space-y-4">
        {loading ? (
          <div className="space-y-4" aria-label={t("news.loading")} aria-live="polite">
            {[0, 1].map((row) => (
              <div key={row} className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm animate-pulse">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-800" />
                  <div className="space-y-2 flex-1">
                    <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-2 w-1/4 rounded bg-slate-100 dark:bg-slate-800/70" />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="h-3 w-full rounded bg-slate-100 dark:bg-slate-800/70" />
                  <div className="h-3 w-4/5 rounded bg-slate-100 dark:bg-slate-800/70" />
                </div>
                <div className="mt-4 h-36 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
              </div>
            ))}
          </div>
        ) : newsQuery.error && !newsQuery.data ? (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 p-5 text-center">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-3">
              {t("dashboard.loadError")}
            </p>
            <button type="button" className="btn ghost sm" onClick={newsQuery.refetch}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              {t("dashboard.retry")}
            </button>
          </div>
        ) : newsQuery.data === undefined ? null : news.length > 0 ? (
          news.map((item) => {
            const authorName = item.authorName || item.author?.name || t("news.authorFallback");
            const authorRole = item.authorRole || item.author?.role || "";
            const authorAvatar = item.author?.avatar;
            const authorInitial = initials(authorName) === "?" ? "✝" : initials(authorName);
            const imageUrl = item.image ? getImageUrl(item.image) : null;
            const video = describeNewsVideo(item);
            const engagementState = engagementFor(item);
            const isLiked = engagementState.likedByMe;
            const likesCount = engagementState.likesCount;
            const commentsCount = engagementState.commentsCount;
            const isLiking = !!pendingLikes[item.id];
            const thread = commentThreads[item.id];
            const commentDraft = commentDrafts[item.id] ?? "";
            const isPostingComment = !!postingComments[item.id];
            const initialCommentsLoading = !thread || (thread.loading && !thread.loaded);

            return (
              <article
                key={item.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm hover:shadow-md transition duration-200 overflow-hidden"
              >
                {/* Post Header */}
                <div className="flex items-center gap-3 px-4 pt-4 pb-2">
                  <div className="relative shrink-0">
                    {authorAvatar ? (
                      <img
                        src={getImageUrl(authorAvatar)}
                        alt={authorName}
                        loading="lazy"
                        decoding="async"
                        className="w-10 h-10 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white text-sm font-bold shadow-sm">
                        {authorInitial}
                      </div>
                    )}
                    <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 border-2 border-white dark:border-slate-900 rounded-full"></span>
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <b className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {authorName}
                      </b>
                      {item.isPinned && (
                        <span className="bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 text-[10px] px-2 py-0.5 rounded-full font-bold flex items-center gap-1 shrink-0 border border-amber-300 dark:border-amber-800">
                          <Pin className="w-3 h-3 fill-current" />
                          <span>{t("news.pinned")}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-slate-400 mt-0.5">
                      <span className="font-medium text-slate-500 dark:text-slate-400">
                        {authorRole === "admin" || authorRole === "مسؤول"
                          ? t("profile.roleAdmin")
                          : authorRole === "priest" || authorRole === "أب كاهن"
                            ? t("profile.rolePriest")
                            : t("news.roleFamily")}
                      </span>
                      <span>•</span>
                      <span>{timeAgo(item.createdAt)}</span>
                      <span>•</span>
                      <Globe className="w-3 h-3 inline-block" aria-hidden="true" />
                    </div>
                  </div>

                  {canManagePost(item) ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 p-2 rounded-full transition"
                        title={t("news.editTitle")}
                        aria-label={t("news.editTitle")}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item.id)}
                        className="text-slate-400 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800 p-2 rounded-full transition"
                        title={t("news.deleteTitle")}
                        aria-label={t("news.deleteTitle")}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Post Content */}
                <div className="px-4 py-2">
                  {item.title && (
                    <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-1.5">
                      {item.title}
                    </h3>
                  )}
                  {item.content ? (
                    <p className="text-sm sm:text-base text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed font-normal">
                      {item.content}
                    </p>
                  ) : null}
                </div>

                {/* Post Media */}
                {imageUrl && (
                  <button
                    type="button"
                    className="mt-2 block w-full bg-slate-950 flex items-center justify-center cursor-pointer overflow-hidden max-h-[520px] group"
                    onClick={() => setLightboxImage(imageUrl)}
                    aria-label={item.title || t("news.imageAlt")}
                  >
                    <img
                      src={imageUrl}
                      alt={item.title || t("news.imageAlt")}
                      className="w-full h-auto object-cover max-h-[520px] group-hover:scale-[1.01] transition duration-300"
                      loading="lazy"
                    />
                  </button>
                )}

                {/* Lazy external video facade; nothing loads before play. */}
                {video && <NewsVideoPlayer video={video} title={item.title} posterUrl={imageUrl} />}

                {/* Reaction Summary Bar */}
                <div className="px-4 py-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800/80">
                  <div className="flex items-center gap-1.5">
                    {likesCount > 0 ? (
                      <>
                        <div className="flex -space-x-1 rtl:space-x-reverse" aria-hidden="true">
                          <span className="w-4 h-4 rounded-full bg-blue-600 flex items-center justify-center text-white text-[9px] shadow-sm">
                            👍
                          </span>
                        </div>
                        <span className="font-semibold">
                          {t("news.reactions", { count: likesCount })}
                        </span>
                      </>
                    ) : (
                      <span>{t("news.noReactions")}</span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span>
                      {commentsCount > 0
                        ? t("news.comments", { count: commentsCount })
                        : t("news.noComments")}
                    </span>
                    <span>•</span>
                    <span>{t("news.share")}</span>
                  </div>
                </div>

                {/* Post Interactive Buttons Row */}
                <div className="flex items-center divide-x divide-slate-100 dark:divide-slate-800/80 rtl:divide-x-reverse py-1">
                  <button
                    type="button"
                    onClick={() => void toggleLike(item)}
                    disabled={isLiking}
                    aria-pressed={isLiked}
                    aria-busy={isLiking}
                    className={`flex-1 flex items-center justify-center gap-2 py-2 text-sm font-semibold transition rounded-lg mx-1 disabled:opacity-60 disabled:cursor-wait ${
                      isLiked
                        ? "text-blue-600 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-950/30"
                        : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    <ThumbsUp className={`w-4 h-4 ${isLiked ? "fill-current" : ""}`} />
                    <span>{isLiked ? t("news.liked") : t("news.like")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleComments(item)}
                    aria-expanded={activeCommentPostId === item.id}
                    className="flex-1 flex items-center justify-center gap-2 py-2 text-sm font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition rounded-lg mx-1"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{t("news.comment")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShare(item)}
                    className="flex-1 flex items-center justify-center gap-2 py-2 text-sm font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition rounded-lg mx-1"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>{t("news.share")}</span>
                  </button>
                </div>

                {/* Comments Box (Toggleable) */}
                {activeCommentPostId === item.id && (
                  <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800">
                    {initialCommentsLoading ? (
                      <div
                        className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-3"
                        role="status"
                        aria-live="polite"
                      >
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        <span>{t("news.commentsLoading")}</span>
                      </div>
                    ) : null}

                    {thread?.error ? (
                      <div
                        className="flex items-center justify-between gap-2 text-xs text-rose-600 dark:text-rose-400 mb-3"
                        role="alert"
                      >
                        <span>{thread.error || t("news.commentsLoadError")}</span>
                        <button
                          type="button"
                          className="underline shrink-0"
                          onClick={() =>
                            void loadComments(
                              item,
                              thread.loaded ? thread.page + 1 : 1,
                              !thread.loaded,
                            )
                          }
                        >
                          {t("dashboard.retry")}
                        </button>
                      </div>
                    ) : null}

                    {thread && thread.items.length > 0 ? (
                      <div className="space-y-2 mb-3">
                        {thread.items.map((comment) => {
                          const commentAuthorName =
                            comment.authorName ||
                            comment.author?.name ||
                            t("news.commentAuthorFallback");
                          const commentAuthorAvatar = comment.author?.avatar;
                          const commentInitial =
                            initials(commentAuthorName) === "?" ? "✝" : initials(commentAuthorName);
                          const isDeleting = !!deletingComments[comment.id];
                          return (
                            <div
                              key={comment.id}
                              className={`flex items-start gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 transition ${
                                isDeleting ? "opacity-50" : ""
                              }`}
                            >
                              {commentAuthorAvatar ? (
                                <img
                                  src={getImageUrl(commentAuthorAvatar)}
                                  alt={commentAuthorName}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-7 h-7 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                />
                              ) : (
                                <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white text-[10px] font-bold shrink-0">
                                  {commentInitial}
                                </div>
                              )}
                              <div className="flex-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-0.5">
                                  <b className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                                    {commentAuthorName}
                                  </b>
                                  <time
                                    dateTime={comment.createdAt}
                                    title={formatShortDateFor(comment.createdAt, locale)}
                                    className="text-[10px] text-slate-400"
                                  >
                                    {timeAgo(comment.createdAt)}
                                  </time>
                                </div>
                                <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                                  {comment.content}
                                </p>
                              </div>
                              {comment.canDelete ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteComment(item, comment)}
                                  disabled={isDeleting}
                                  className="text-slate-400 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800 p-1.5 rounded-full transition shrink-0 disabled:opacity-50"
                                  title={t("news.deleteComment")}
                                  aria-label={t("news.deleteComment")}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : thread?.loaded && !thread.error ? (
                      <p className="text-xs text-slate-400 mb-3">{t("news.noComments")}</p>
                    ) : null}

                    {thread?.loaded && thread.page < thread.totalPages ? (
                      <div className="flex justify-center mb-3">
                        <button
                          type="button"
                          className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                          onClick={() =>
                            void loadComments(item, (thread?.page ?? 0) + 1, false)
                          }
                          disabled={!!thread.loadingMore}
                        >
                          {thread.loadingMore
                            ? t("news.loadingMore")
                            : t("news.commentsLoadMore")}
                        </button>
                      </div>
                    ) : null}

                    <form
                      className="flex items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleAddComment(item);
                      }}
                    >
                      <input
                        type="text"
                        placeholder={t("news.commentPlaceholder")}
                        aria-label={t("news.commentPlaceholder")}
                        value={commentDraft}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        maxLength={NEWS_COMMENT_MAX_LENGTH}
                        disabled={initialCommentsLoading || isPostingComment}
                        className="flex-1 min-w-0 text-xs px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        className="btn sm shrink-0"
                        disabled={
                          initialCommentsLoading || isPostingComment || !commentDraft.trim()
                        }
                      >
                        {isPostingComment ? t("news.commentSending") : t("common.send")}
                      </button>
                    </form>
                  </div>
                )}
              </article>
            );
          })
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center shadow-sm">
            <span className="text-4xl block mb-2">📰</span>
            <b className="block text-slate-800 dark:text-slate-100 text-base mb-1">
              {isHome ? t("dashboard.noNews") : t("news.empty")}
            </b>
            <p className="text-slate-500 text-sm mb-4">
              {isHome ? t("dashboard.noNewsBody") : t("news.emptyHint")}
            </p>
            {isNewsAuthor && (
              <button
                type="button"
                className="btn sm"
                onClick={() => openCreateModal()}
              >
                {t("news.createFirst")}
              </button>
            )}
          </div>
        )}
      </div>

      {!loading && news.length > 0 && nextPage <= (newsQuery.data?.totalPages ?? 1) ? (
        <div className="flex flex-wrap justify-center gap-2 pt-4">
          <button type="button" className="btn ghost sm" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? t("news.loadingMore") : t("news.loadMore")}
            {!loadingMore ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : null}
          </button>
        </div>
      ) : null}

      {/* Publish News Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="news-modal-title" className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                <span id="news-modal-title">{editingPost ? t("news.editModalTitle") : t("news.modalTitle")}</span>
              </h3>
              <button
                type="button"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => setShowModal(false)}
                aria-label={t("common.close")}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white text-sm font-bold">
                {initials(user?.name) === "?" ? "✝" : initials(user?.name)}
              </div>
              <div>
                <b className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {user?.name || t("profile.defaultName")}
                </b>
                <p className="text-xs text-slate-400 flex items-center gap-1">
                  <Globe className="w-3 h-3" />
                  <span>{t("news.visibleToAll")}</span>
                </p>
              </div>
            </div>

            <form onSubmit={handleCreate} className="space-y-4 text-start">
              <div>
                <label htmlFor="n_title" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {t("news.titleLabel")}
                </label>
                <input
                  id="n_title"
                  type="text"
                  placeholder={t("news.titlePlaceholder")}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={240}
                  disabled={saving}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
              </div>

              <div>
                <label htmlFor="n_content" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {t("news.contentLabel")}
                </label>
                <textarea
                  id="n_content"
                  rows={4}
                  placeholder={t("news.contentPlaceholder")}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  maxLength={12000}
                  disabled={saving}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
              </div>

              <label className="flex items-center gap-2 cursor-pointer select-none bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded-xl border border-amber-200 dark:border-amber-900/50">
                <input
                  type="checkbox"
                  className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                  disabled={saving}
                />
                <span className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1">
                  <Pin className="w-3.5 h-3.5 fill-current" />
                  <span>{t("news.pinLabel")}</span>
                </span>
              </label>

              <div>
                <label htmlFor="n_video" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {t("news.videoLabelField")}
                </label>
                <input
                  id="n_video"
                  type="url"
                  inputMode="url"
                  dir="ltr"
                  placeholder={t("news.videoPlaceholder")}
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  disabled={saving}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
                <p className="mt-1 text-[11px] text-slate-400">{t("news.videoHint")}</p>
                {modalVideoPreview ? (
                  <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
                    <NewsVideoPlayer video={modalVideoPreview} title={title || t("news.videoLabel")} posterUrl={filePreview} />
                  </div>
                ) : null}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {t("news.imageLabel")}
                </label>
                <div
                  className="relative border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-4 text-center cursor-pointer hover:border-blue-500 transition bg-slate-50 dark:bg-slate-800/40"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <input
                    ref={fileInputRef}
                    id="n_img"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    onChange={handleFileChange}
                    disabled={saving}
                    className="hidden"
                  />

                  {filePreview ? (
                    <div className="relative">
                      <img
                        src={filePreview}
                        alt={t("news.previewAlt")}
                        className="w-full max-h-52 object-cover rounded-xl"
                      />
                      <button
                        type="button"
                        className="absolute top-2 left-2 bg-red-600 text-white rounded-full p-1.5 shadow-lg hover:bg-red-700 transition"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedFile(null);
                          setFilePreview(null);
                          setRemoveExistingImage(!!editingPost?.image);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                        }}
                        aria-label={t("news.removeImage")}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="py-5 flex flex-col items-center">
                      <div className="w-12 h-12 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-2">
                        <ImageIcon className="w-6 h-6" />
                      </div>
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-300">
                        {t("news.uploadHint")}
                      </p>
                      <p className="text-xs text-slate-400 mt-1">
                        {t("news.uploadTypes")}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="submit"
                className="btn big w-full mt-4 flex items-center justify-center gap-2"
                disabled={saving}
              >
                {saving
                  ? editingPost ? t("news.savingEdit") : t("news.publishing")
                  : editingPost ? t("news.saveEdit") : t("news.publish")}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex items-center justify-center p-4 cursor-pointer"
          onClick={() => setLightboxImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label={t("news.lightboxAlt")}
        >
          <button
            type="button"
            className="absolute top-4 left-4 text-white hover:text-slate-300 transition z-10 p-2"
            onClick={() => setLightboxImage(null)}
            aria-label={t("common.close")}
          >
            <X className="w-8 h-8" />
          </button>
          <img
            src={lightboxImage}
            alt={t("news.lightboxAlt")}
            className="max-w-full max-h-[92vh] rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}
    </>
  );
}
