"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  BookOpen,
  BrainCircuit,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  HelpCircle,
  Image as ImageIcon,
  Paperclip,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  X,
  Zap,
} from "lucide-react";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import AssistantMobileNav from "../components/ai/AssistantMobileNav";
import MarkdownMessage from "../components/ai/MarkdownMessage";
import { getStoredUser, isPrivilegedUser, type AuthUser } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import { AiModel } from "@/src/server/ai/types";
import { AI_MODELS, DEFAULT_MODEL_ID } from "@/src/server/ai/registry";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES } from "@/src/server/ai/attachment-constants";
import "./assistant.css";

/** Grow the composer up to this height, then scroll inside it. */
const COMPOSER_MAX_HEIGHT = 160;
const COMPOSER_MIN_HEIGHT = 44;
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

interface MessageAttachment {
  name: string;
  mimeType: string;
  size: number;
}

interface MessageItem {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  reasoningContent?: string;
  timestamp: string;
  durationMs?: number;
  tokens?: number;
  attachments?: MessageAttachment[];
  /** Set when the turn failed; the text is shown with a retry action. */
  error?: string;
}

interface PendingAttachment extends MessageAttachment {
  id: string;
  kind: "image" | "pdf" | "text";
  data: string;
  previewUrl?: string;
}

function attachmentKind(mimeType: string): PendingAttachment["kind"] | null {
  if (["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"].includes(mimeType)) {
    return "image";
  }
  if (mimeType === "application/pdf") return "pdf";
  if (
    ["text/plain", "text/markdown", "text/x-markdown", "text/csv", "application/json"].includes(
      mimeType,
    )
  ) {
    return "text";
  }
  return null;
}

function readAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.replace(/^data:[^;,]*;base64,/, ""));
    };
    reader.onerror = () => reject(reader.error || new Error("تعذر قراءة الملف"));
    reader.readAsDataURL(file);
  });
}

async function prepareImage(file: File): Promise<{ data: string; mimeType: string; size: number; name: string }> {
  // Compress large phone photos so the request stays below the platform limit.
  if (file.size <= 1.4 * 1024 * 1024 || typeof createImageBitmap !== "function") {
    return { data: await readAsBase64(file), mimeType: file.type, size: file.size, name: file.name };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const maxDimension = 1600;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) throw new Error("Compression failed");
    return {
      data: await readAsBase64(blob),
      mimeType: "image/jpeg",
      size: blob.size,
      name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
    };
  } catch {
    return { data: await readAsBase64(file), mimeType: file.type, size: file.size, name: file.name };
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} ميجابايت`;
}

function normalizeFileType(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  const fallback: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    pdf: "application/pdf",
    txt: "text/plain",
    md: "text/markdown",
    csv: "text/csv",
    json: "application/json",
  };
  return fallback[extension] || "";
}

const STORAGE_CHAT_KEY = "ss_ai_assistant_chat";

/**
 * Wall-clock read for event handlers. Kept at module level so the React purity
 * lint (which flags direct `Date.now()` in component bodies) sees it as the
 * event-time code it is: it only runs when a message is sent.
 */
const clockNow = () => Date.now();

const QUICK_PROMPTS = [
  {
    key: "prep",
    icon: BookOpen,
    color: "var(--pri)",
    sub: "مثل السامري الصالح لسن ابتدائي",
    prompt:
      "حضّر لي درس مدارس أحد كامل عن (مثل السامري الصالح) لسن رابعة وخامسة ابتدائي. يشمل: الهدف الروحي، الآية الذهبية بالشاهد، مقدمة مشوقة، عناصر الدرس بأسلوب سردي ممتع، وسائل إيضاح عملية، وتطبيق حياتي للطفل.",
  },
  {
    key: "questions",
    icon: HelpCircle,
    color: "#d97706",
    sub: "15 سؤال متنوع مع الشواهد الكتابية",
    prompt:
      "ولّد لي 15 سؤال مسابقات دينية تعليمية شيقة ومتدرجة الصعوبة للأطفال في مدارس الأحد، مع الإجابة النموذجية والشاهد الكتابي لكل سؤال.",
  },
  {
    key: "analysis",
    icon: TrendingUp,
    color: "#059669",
    sub: "تحليل تقرير الغياب وخطة افتقاد",
    prompt:
      "لدينا فصل به 25 طفلاً، في الأسابيع الأربعة الماضية تغيب 6 أطفال لأكثر من 3 مرات متتالية. حلل أسباب الغياب المحتملة واقترح خطة افتقاد ورعاية تفصيلية للخادم لمتابعتهم واستعادتهم بحب.",
  },
  {
    key: "icebreaker",
    icon: Zap,
    color: "#db2777",
    sub: "ألعاب وأنشطة تفاعلية للدرس",
    prompt:
      "اقترح 3 ألعاب تفاعلية مبتكرة لكسر الجليد في بداية درس مدارس الأحد تعزز التعاون والمحبة بين الأطفال دون الحاجة لأدوات معقدة.",
  },
] as const;

const PROMPT_LABEL_KEYS = {
  prep: "ai.quickPrep",
  questions: "ai.quickQuestions",
  analysis: "ai.quickAnalysis",
  icebreaker: "ai.quickIcebreaker",
} as const;

export default function AssistantPage() {
  const { t, locale } = useI18n();
  const tr = (ar: string, en: string) => (locale === "ar" ? ar : en);
  const [user, setUser] = useState<AuthUser | null>(null);
  // The assistant uses the church's default model. There is deliberately no
  // picker, and the model is never shown anywhere in the UI.
  const [model, setModel] = useState<AiModel>(
    AI_MODELS.find((m) => m.id === DEFAULT_MODEL_ID) || AI_MODELS[0],
  );
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [input, setInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  /** True while the reader is at (or near) the bottom, so streaming follows. */
  const stickToBottomRef = useRef(true);
  /** Flips once the saved conversation has been read back after mount. */
  const hydratedRef = useRef(false);

  // Auto-growing composer: reset height, measure the wrapped content, then
  // clamp it so long messages scroll inside the field.
  const resizeComposer = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    // A wrapped placeholder inflates scrollHeight, so an empty field would
    // render taller than one with a single line of text. Empty is one row.
    if (!textarea.value) {
      textarea.style.height = `${COMPOSER_MIN_HEIGHT}px`;
      textarea.style.overflowY = "hidden";
      return;
    }
    textarea.style.height = "auto";
    textarea.style.overflowY = "hidden";
    const nextHeight = Math.min(
      Math.max(textarea.scrollHeight, COMPOSER_MIN_HEIGHT),
      COMPOSER_MAX_HEIGHT,
    );
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > COMPOSER_MAX_HEIGHT ? "auto" : "hidden";
  }, []);

  useIsomorphicLayoutEffect(() => {
    resizeComposer();
  }, [input, resizeComposer]);

  useEffect(() => {
    window.addEventListener("resize", resizeComposer);
    return () => window.removeEventListener("resize", resizeComposer);
  }, [resizeComposer]);

  // Lock page scrolling only while this page is on screen. Next keeps the
  // previous route mounted but hidden (cacheComponents), so a CSS
  // `:has(.asst-shell)` rule would outlive the navigation. A class set by a
  // layout effect is removed as soon as the route is hidden or unmounted.
  useIsomorphicLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add("asst-lock");
    return () => root.classList.remove("asst-lock");
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  // Full-screen sizing for phones: follow the *visual* viewport so the
  // composer stays above the on-screen keyboard (plain `100dvh` does not shrink
  // for the keyboard on iOS Safari or recent Chrome Android).
  useEffect(() => {
    const shell = shellRef.current;
    const viewport = window.visualViewport;
    if (!shell || !viewport) return;
    let frame = 0;
    const apply = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Leave pinch-zoomed pages alone: shrinking the shell would fight it.
        if (viewport.scale > 1.01) return;
        shell.style.setProperty("--asst-vh", `${Math.round(viewport.height)}px`);
        shell.style.setProperty("--asst-vt", `${Math.round(viewport.offsetTop)}px`);
        if (stickToBottomRef.current) scrollToBottom();
      });
    };
    apply();
    viewport.addEventListener("resize", apply);
    viewport.addEventListener("scroll", apply);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", apply);
      viewport.removeEventListener("scroll", apply);
      shell.style.removeProperty("--asst-vh");
      shell.style.removeProperty("--asst-vt");
    };
  }, [scrollToBottom]);

  // Release object URLs created for image previews.
  useEffect(
    () => () => {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
    },
    [],
  );

  // Follow new content while the reader is at the bottom. Skip while the
  // conversation is empty so the page does not jump on first load.
  useEffect(() => {
    if (messages.length === 0) return;
    if (stickToBottomRef.current) scrollToBottom();
  }, [messages, isGenerating, scrollToBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  };

  // Load user, default model, and the saved conversation.
  useEffect(() => {
    // Restore local state after mount so server rendering stays deterministic.
    const frame = requestAnimationFrame(() => {
      setUser(getStoredUser());
      hydratedRef.current = true;
      try {
        const savedChat = sessionStorage.getItem(STORAGE_CHAT_KEY);
        if (savedChat) {
          const parsed = JSON.parse(savedChat);
          if (Array.isArray(parsed)) {
            // Drop placeholders left behind by a reply that never finished.
            setMessages(
              parsed.filter(
                (m: MessageItem) => m && (m.role !== "assistant" || m.content || m.error),
              ),
            );
          }
        }
      } catch {
        // Ignore malformed saved conversations.
      }
    });

    fetch("/api/ai/models", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.models) return;
        const live: AiModel[] = data.models.filter((m: AiModel) => m.status === "live");
        const next = live.find((m) => m.id === data.defaultModelId) || live[0];
        if (next) setModel(next);
      })
      .catch(() => {
        // Fall back to the built-in registry default.
      });

    return () => cancelAnimationFrame(frame);
  }, []);

  // Chat may contain children's names, so keep it for this tab session only.
  useEffect(() => {
    // Do not touch storage before the saved conversation is restored (the
    // empty first render would wipe it) or while a reply is streaming in.
    if (!hydratedRef.current || isGenerating) return;
    if (messages.length > 0) {
      sessionStorage.setItem(STORAGE_CHAT_KEY, JSON.stringify(messages));
    } else {
      sessionStorage.removeItem(STORAGE_CHAT_KEY);
    }
  }, [messages, isGenerating]);

  // Pick, validate, and encode attachments
  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttachmentError(null);

    const incoming = Array.from(files);
    if (pendingAttachments.length + incoming.length > MAX_ATTACHMENTS) {
      setAttachmentError(`الحد الأقصى ${MAX_ATTACHMENTS} مرفقات في الرسالة الواحدة.`);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    let totalBytes = pendingAttachments.reduce((sum, item) => sum + item.size, 0);
    const accepted: PendingAttachment[] = [];

    for (const file of incoming) {
      const mimeType = normalizeFileType(file);
      const kind = attachmentKind(mimeType);
      if (!kind) {
        setAttachmentError(
          "نوع الملف غير مدعوم. المسموح: صور PNG/JPG/WEBP/GIF، ملفات PDF، وملفات نصية.",
        );
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setAttachmentError(`حجم الملف "${file.name}" أكبر من 2.5 ميجابايت.`);
        continue;
      }

      try {
        const prepared =
          kind === "image"
            ? await prepareImage(file)
            : {
                data: await readAsBase64(file),
                mimeType,
                size: file.size,
                name: file.name,
              };

        if (prepared.size > MAX_ATTACHMENT_BYTES) {
          setAttachmentError(`حجم الملف "${file.name}" أكبر من 2.5 ميجابايت بعد الضغط.`);
          continue;
        }
        if (totalBytes + prepared.size > 3 * 1024 * 1024) {
          setAttachmentError("إجمالي حجم المرفقات أكبر من 3 ميجابايت.");
          break;
        }

        totalBytes += prepared.size;
        const previewUrl = kind === "image" ? URL.createObjectURL(file) : undefined;
        if (previewUrl) previewUrlsRef.current.add(previewUrl);

        accepted.push({
          id:
            typeof crypto !== "undefined" && "randomUUID" in crypto
              ? crypto.randomUUID()
              : `att-${Date.now()}-${accepted.length}`,
          name: prepared.name,
          mimeType: prepared.mimeType,
          size: prepared.size,
          kind,
          data: prepared.data,
          previewUrl,
        });
      } catch {
        setAttachmentError(`تعذر قراءة الملف "${file.name}".`);
      }
    }

    if (accepted.length > 0) {
      setPendingAttachments((prev) => [...prev, ...accepted]);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const timeLabel = () =>
    new Date().toLocaleTimeString(locale === "ar" ? "ar-EG" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
    });

  // Send Message
  const sendMessage = async (
    options: { prompt?: string; base?: MessageItem[]; retry?: boolean } = {},
  ) => {
    const { prompt, base = messages, retry = false } = options;
    const promptToSend = (prompt ?? input).trim();
    // A retry resends the text of the failed turn only; attachments are never
    // kept after sending, so they are not part of it.
    const attachmentsToSend = retry ? [] : pendingAttachments;
    if ((!promptToSend && attachmentsToSend.length === 0) || isGenerating) return;

    if (
      attachmentsToSend.some((item) => item.kind === "image") &&
      !model.capabilities.supportsVision
    ) {
      setAttachmentError(
        tr(
          "المساعد لا يدعم تحليل الصور حاليًا. أزل الصورة وأعد المحاولة.",
          "The assistant can't analyze images right now. Remove the image and try again.",
        ),
      );
      return;
    }
    if (
      attachmentsToSend.some((item) => item.kind === "pdf") &&
      !model.capabilities.supportsFiles
    ) {
      setAttachmentError(
        tr(
          "المساعد لا يدعم قراءة ملفات PDF حاليًا. أزل الملف وأعد المحاولة.",
          "The assistant can't read PDF files right now. Remove the file and try again.",
        ),
      );
      return;
    }

    setAttachmentError(null);
    const effectivePrompt =
      promptToSend || "حلّل الملفات المرفقة وأعطني ملخصًا مفيدًا وخطوات عملية للاستفادة منها في الخدمة.";

    if (prompt === undefined) setInput("");
    stickToBottomRef.current = true;

    const userMessage: MessageItem = {
      id: "msg-" + clockNow() + "-user",
      role: "user",
      content: effectivePrompt,
      timestamp: timeLabel(),
      attachments: attachmentsToSend.map(({ name, mimeType, size }) => ({
        name,
        mimeType,
        size,
      })),
    };

    // Attachments belong to the sent message only; never keep base64 in
    // storage or resend it with later turns.
    if (!retry) {
      setPendingAttachments([]);
      attachmentsToSend.forEach((item) => {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
          previewUrlsRef.current.delete(item.previewUrl);
        }
      });
    }

    const assistantPlaceholderId = "msg-" + (clockNow() + 1) + "-assistant";
    const initialAssistantMessage: MessageItem = {
      id: assistantPlaceholderId,
      role: "assistant",
      content: "",
      timestamp: timeLabel(),
    };

    const nextMessages = [...base, userMessage, initialAssistantMessage];
    setMessages(nextMessages);
    setIsGenerating(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const startTime = clockNow();
    // Abort the request when the provider stops sending data so a stalled
    // stream cannot leave the composer busy indefinitely.
    let watchdog: number | undefined;
    let timedOut = false;
    const STREAM_IDLE_TIMEOUT_MS = 60_000;
    const armWatchdog = () => {
      if (watchdog !== undefined) window.clearTimeout(watchdog);
      watchdog = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, STREAM_IDLE_TIMEOUT_MS);
    };

    const failAssistant = (text: string) =>
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === assistantPlaceholderId
            ? { ...msg, error: text, durationMs: Date.now() - startTime }
            : msg,
        ),
      );

    try {
      // Arm before the request: a stalled provider can prevent the response
      // headers from ever arriving, so arming after `fetch` is too late.
      armWatchdog();

      // Keep only the most recent turns so the request stays well below the
      // server-side history limit.
      const apiMessages = nextMessages
        .slice(0, -1) // omit the placeholder
        .filter((m) => !m.error)
        .slice(-30)
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify({
          modelId: model.id,
          messages: apiMessages,
          stream: true,
          attachments: attachmentsToSend.map((item) => ({
            name: item.name,
            mimeType: item.mimeType,
            data: item.data,
          })),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let errText = t("ai.errorOccurred");
        try {
          const errJson = await res.json();
          if (errJson?.message) errText = errJson.message;
        } catch {
          // ignore
        }
        throw new Error(errText);
      }

      if (!res.body) {
        throw new Error("No response stream received.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let streamedContent = "";
      let streamedReasoning = "";
      let totalUsageTokens: number | undefined;
      // SSE lines can be split across network chunks, so keep the unfinished
      // tail and only parse complete lines.
      let buffer = "";
      armWatchdog();

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data: ")) return;
        const dataStr = trimmed.slice(6);
        if (dataStr === "[DONE]") return;

        let parsed: {
          error?: unknown;
          contentDelta?: string;
          reasoningDelta?: string;
          usage?: { totalTokens?: number };
        };
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          return; // not a complete JSON event
        }
        if (parsed.error) {
          throw new Error(typeof parsed.error === "string" ? parsed.error : t("ai.errorOccurred"));
        }

        if (parsed.contentDelta) streamedContent += parsed.contentDelta;
        if (parsed.reasoningDelta) streamedReasoning += parsed.reasoningDelta;
        if (parsed.usage?.totalTokens) totalUsageTokens = parsed.usage.totalTokens;

        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantPlaceholderId
              ? {
                  ...msg,
                  content: streamedContent,
                  reasoningContent: streamedReasoning || undefined,
                  durationMs: Date.now() - startTime,
                  tokens: totalUsageTokens,
                }
              : msg,
          ),
        );
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        armWatchdog();

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      }
      buffer += decoder.decode();
      if (buffer) handleLine(buffer);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        if (timedOut) {
          failAssistant(
            tr(
              "توقفت خدمة الذكاء الاصطناعي عن الرد. حاول مرة أخرى.",
              "The AI service stopped responding. Please try again.",
            ),
          );
        } else {
          // The reader stopped generation: keep any partial answer, but do not
          // leave an empty bubble behind.
          setMessages((prev) =>
            prev.filter((msg) => !(msg.id === assistantPlaceholderId && !msg.content)),
          );
        }
      } else {
        const rawMessage = err instanceof Error ? err.message : String(err);
        failAssistant(
          rawMessage === "Failed to fetch"
            ? tr(
                "انقطع الاتصال بخدمة الذكاء الاصطناعي. تحقق من الإنترنت وحاول مرة أخرى.",
                "The connection to the AI service was interrupted. Please try again.",
              )
            : rawMessage,
        );
      }
    } finally {
      if (watchdog !== undefined) window.clearTimeout(watchdog);
      setIsGenerating(false);
      abortControllerRef.current = null;
    }
  };

  // Stop Generation
  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsGenerating(false);
    }
  };

  // Retry a failed turn: drop it and send the same question again.
  const handleRetry = (assistantId: string) => {
    if (isGenerating) return;
    const index = messages.findIndex((m) => m.id === assistantId);
    const question = index > 0 ? messages[index - 1] : undefined;
    if (!question || question.role !== "user") return;
    const base = messages.slice(0, index - 1);
    setMessages(base);
    void sendMessage({ prompt: question.content, base, retry: true });
  };

  // Clear conversation
  const handleClear = () => {
    if (messages.length === 0 || isGenerating) return;
    if (window.confirm(t("ai.clearConfirm"))) {
      setMessages([]);
      sessionStorage.removeItem(STORAGE_CHAT_KEY);
    }
  };

  // Copy message
  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard may be unavailable in insecure contexts.
    }
  };

  const toggleReasoning = (id: string) => {
    setExpandedReasoning((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const isPrivileged = isPrivilegedUser(user);
  const isEmpty = messages.length === 0;
  const canSend = input.trim().length > 0 || pendingAttachments.length > 0;
  const lastMessageId = messages.length > 0 ? messages[messages.length - 1].id : null;

  return (
    <div className="in-app asst-shell" ref={shellRef} data-testid="asst-shell">
      {/* Desktop keeps the normal app header and side rail. Below 1024px they
          are hidden and replaced by the simple header + drawer. */}
      <div className="asst-desktop-only" style={{ flex: "none" }}>
        <AppHeader />
      </div>

      <AssistantMobileNav canClear={!isEmpty} onClear={handleClear} busy={isGenerating} />

      <div className="asst-toolbar">
        <div className="asst-toolbar-inner">
          <h1 className="asst-title">
            <span className="asst-logo" aria-hidden="true">
              <Sparkles size={17} />
            </span>
            {t("ai.title")}
          </h1>
          {!isEmpty ? (
            <button
              type="button"
              className="asst-ghost-btn"
              onClick={handleClear}
              disabled={isGenerating}
              title={t("ai.clearChat")}
            >
              <Trash2 size={15} aria-hidden="true" />
              {t("ai.clearChat")}
            </button>
          ) : null}
        </div>
      </div>

      <div
        className="asst-scroll"
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="asst-scroll"
      >
        <div
          className={`asst-col${isEmpty ? " asst-col--empty" : ""}`}
          role="log"
          aria-label={t("ai.title")}
        >
          {isEmpty ? (
            <div className="asst-empty">
              <span className="asst-empty-icon" aria-hidden="true">
                <Sparkles size={28} />
              </span>
              <div>
                <h2>{t("ai.emptyTitle")}</h2>
                <p>{t("ai.emptyDesc")}</p>
              </div>

              {user ? (
                <span className="asst-scope" data-wide={isPrivileged}>
                  <ShieldCheck size={13} aria-hidden="true" />
                  {isPrivileged
                    ? tr("وصول كامل لكل الفصول", "Full access to every class")
                    : tr("بيانات فصلك فقط", "Your class data only")}
                </span>
              ) : null}

              <div className="asst-prompts">
                {QUICK_PROMPTS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className="asst-prompt"
                      onClick={() => void sendMessage({ prompt: item.prompt })}
                    >
                      <Icon size={18} style={{ color: item.color }} aria-hidden="true" />
                      <span>
                        <strong>{t(PROMPT_LABEL_KEYS[item.key])}</strong>
                        <small>{item.sub}</small>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="asst-privacy" role="note">
                <ShieldCheck size={16} aria-hidden="true" />
                <span>
                  {tr(
                    "تنبيه الخصوصية: لا ترسل أسماء أطفال أو أرقام هواتف أو عناوين أو أي بيانات شخصية في المحادثة. أسماء الأطفال غير مفعّلة افتراضيًا، والمساعد يعرض الإحصائيات والأعداد فقط.",
                    "Privacy notice: don't send children's names, phone numbers, addresses or any personal data in the chat. Children's names are off by default and the assistant only shows statistics and counts.",
                  )}
                </span>
              </div>
            </div>
          ) : (
            messages.map((m) => {
              const isUser = m.role === "user";
              const isLast = m.id === lastMessageId;
              const isStreamingThis = isGenerating && isLast && !isUser;
              const reasoningOpen = expandedReasoning[m.id] ?? false;
              const previous = messages[messages.indexOf(m) - 1];
              const canRetry =
                Boolean(m.error) &&
                isLast &&
                !isGenerating &&
                previous?.role === "user" &&
                !(previous.attachments && previous.attachments.length > 0);

              if (isUser) {
                return (
                  <div key={m.id} className="asst-msg asst-msg--user" data-testid="asst-msg-user">
                    <div className="asst-body">
                      <div className="asst-bubble" dir="auto">
                        {m.content}
                        {m.attachments && m.attachments.length > 0 ? (
                          <div className="asst-bubble-files">
                            {m.attachments.map((attachment, index) => (
                              <span key={`${attachment.name}-${index}`} className="asst-file-pill">
                                {attachment.mimeType.startsWith("image/") ? (
                                  <ImageIcon size={13} aria-hidden="true" />
                                ) : (
                                  <FileText size={13} aria-hidden="true" />
                                )}
                                <span>{attachment.name}</span>
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={m.id}
                  className="asst-msg asst-msg--ai"
                  data-testid="asst-msg-assistant"
                  data-streaming={isStreamingThis}
                >
                  <span className="asst-avatar" aria-hidden="true">
                    <Sparkles size={16} />
                  </span>
                  <div className="asst-body">
                    {m.reasoningContent ? (
                      <div className="asst-reason">
                        <button
                          type="button"
                          onClick={() => toggleReasoning(m.id)}
                          aria-expanded={reasoningOpen}
                        >
                          <span>
                            <BrainCircuit size={14} aria-hidden="true" />
                            {t("ai.reasoning")}
                          </span>
                          {reasoningOpen ? (
                            <ChevronUp size={14} aria-hidden="true" />
                          ) : (
                            <ChevronDown size={14} aria-hidden="true" />
                          )}
                        </button>
                        {reasoningOpen ? (
                          <div className="asst-reason-text" dir="auto">
                            {m.reasoningContent}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {m.content ? (
                      <div className="asst-answer">
                        <MarkdownMessage
                          content={m.content}
                          streaming={isStreamingThis}
                          onChoose={
                            !isGenerating && isLast && !m.error
                              ? (choice) => void sendMessage({ prompt: choice })
                              : undefined
                          }
                        />
                      </div>
                    ) : isStreamingThis && !m.error ? (
                      <div
                        className="asst-typing"
                        role="status"
                        aria-label={tr("جارٍ توليد الإجابة", "Generating a reply")}
                        data-testid="asst-typing"
                      >
                        <i />
                        <i />
                        <i />
                      </div>
                    ) : null}

                    {m.error ? (
                      <div className="asst-error" role="alert" data-testid="asst-error">
                        <b>
                          <span aria-hidden="true">⚠️</span>
                          {t("ai.errorOccurred")}
                        </b>
                        <span dir="auto">{m.error}</span>
                        {canRetry ? (
                          <button type="button" onClick={() => handleRetry(m.id)}>
                            {tr("إعادة المحاولة", "Try again")}
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    {m.content && !isStreamingThis ? (
                      <div className="asst-actions">
                        <button
                          type="button"
                          className="asst-action"
                          onClick={() => void handleCopy(m.id, m.content)}
                        >
                          {copiedId === m.id ? (
                            <>
                              <Check size={13} style={{ color: "var(--ok)" }} aria-hidden="true" />
                              <span style={{ color: "var(--ok)" }}>{t("ai.copied")}</span>
                            </>
                          ) : (
                            <>
                              <Copy size={13} aria-hidden="true" />
                              <span>{t("ai.copy")}</span>
                            </>
                          )}
                        </button>
                        <span>{m.timestamp}</span>
                        {m.durationMs ? <span>· {(m.durationMs / 1000).toFixed(1)} {tr("ث", "s")}</span> : null}
                        {m.tokens ? <span>· {m.tokens} {tr("توكن", "tokens")}</span> : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="asst-composer-wrap">
        <form
          className="asst-composer"
          data-testid="asst-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
        >
          {pendingAttachments.length > 0 ? (
            <div className="asst-chips">
              {pendingAttachments.map((attachment) => (
                <div key={attachment.id} className="asst-chip">
                  {attachment.kind === "image" && attachment.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={attachment.previewUrl} alt={attachment.name} />
                  ) : (
                    <span className="asst-chip-icon" aria-hidden="true">
                      {attachment.kind === "pdf" ? <FileText size={18} /> : <BookOpen size={18} />}
                    </span>
                  )}
                  <span style={{ minWidth: 0 }}>
                    <span className="asst-chip-name" dir="auto">
                      {attachment.name}
                    </span>
                    <small>{formatFileSize(attachment.size)}</small>
                  </span>
                  <button
                    type="button"
                    onClick={() => removePendingAttachment(attachment.id)}
                    title="إزالة المرفق"
                    aria-label={`إزالة المرفق ${attachment.name}`}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {attachmentError ? (
            <div role="alert" className="asst-alert">
              <span>{attachmentError}</span>
              <button
                type="button"
                onClick={() => setAttachmentError(null)}
                aria-label="إغلاق التنبيه"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/markdown,text/csv,application/json"
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
            }}
            style={{ display: "none" }}
          />

          <div className="asst-row">
            <button
              type="button"
              className="asst-circle asst-attach"
              data-active={pendingAttachments.length > 0}
              onClick={() => fileInputRef.current?.click()}
              disabled={isGenerating}
              title="إرفاق صورة أو ملف PDF أو ملف نصي"
              aria-label="إرفاق ملف"
            >
              <Paperclip size={19} aria-hidden="true" />
            </button>

            <textarea
              ref={textareaRef}
              className="asst-input"
              data-testid="asst-input"
              dir="auto"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                // On touch keyboards Enter inserts a new line; the send button
                // sends. With a hardware keyboard Enter sends.
                if (window.matchMedia?.("(pointer: coarse)").matches) return;
                e.preventDefault();
                void sendMessage();
              }}
              placeholder={t("ai.inputPlaceholder")}
              aria-label={t("ai.inputPlaceholder")}
              rows={1}
              enterKeyHint="send"
            />

            {isGenerating ? (
              <button
                type="button"
                className="asst-circle asst-stop"
                data-testid="asst-stop"
                onClick={handleStop}
                title={t("ai.stop")}
                aria-label={t("ai.stop")}
              >
                <Square size={14} fill="currentColor" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                className="asst-circle asst-send"
                data-testid="asst-send"
                disabled={!canSend}
                title={t("ai.send")}
                aria-label={t("ai.send")}
              >
                <ArrowUp size={20} strokeWidth={2.4} aria-hidden="true" />
              </button>
            )}
          </div>
        </form>

        <p className="asst-hint">
          {tr(
            "لا ترسل أسماء أطفال أو بيانات شخصية في المحادثة.",
            "Don't send children's names or personal data in the chat.",
          )}
        </p>
      </div>

      {/* The side rail: visible from 1024px, hidden below it on this page. */}
      <div className="asst-desktop-only">
        <BottomNav />
      </div>
    </div>
  );
}
