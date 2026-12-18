"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, Download, ExternalLink, FileText, Image as ImageIcon, RefreshCw, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import AppHeader from "../../../components/AppHeader";
import BottomNav from "../../../components/BottomNav";
import { useI18n } from "../../../lib/app-i18n";
import {
  CLASS_LIBRARY_CATEGORIES,
  canManageClass,
  deleteClassLibraryFile,
  fetchClassLibraryFileBlob,
  getClass,
  getClassLibrary,
  getStoredUser,
  isPrivilegedUser,
  uploadClassLibraryFile,
  type AuthUser,
  type ClassItem,
  type ClassLibraryCategory,
  type ClassLibraryFile,
} from "../../../lib/api";

const STR = {
  ar: {
    title: "مكتبة الفصل",
    subtitle: "ملفات الدرس والأنشطة والمراجع الخاصة بهذا الفصل.",
    back: "العودة إلى الفصل",
    uploadTitle: "إضافة ملف إلى المكتبة",
    uploadHint: "PDF أو صورة أو Word أو PowerPoint، بحد أقصى 4 ميجا. الملفات خاصة بخدام هذا الفصل فقط.",
    file: "الملف",
    titleLabel: "عنوان الملف",
    titlePlaceholder: "مثال: درس الأحد ١٢",
    description: "وصف مختصر",
    descriptionPlaceholder: "لماذا هذا الملف مفيد للفصل؟",
    category: "التصنيف",
    upload: "رفع الملف",
    uploading: "جارٍ الرفع…",
    uploaded: "تمت إضافة الملف إلى المكتبة",
    search: "ابحث في المكتبة",
    filter: "التصنيف",
    all: "الكل",
    empty: "المكتبة فارغة حتى الآن.",
    noResults: "لا توجد ملفات مطابقة للبحث.",
    loading: "جارٍ تحميل المكتبة…",
    failed: "تعذّر تحميل المكتبة",
    deletingFile: "جارٍ الحذف…",
    retry: "إعادة المحاولة",
    open: "فتح",
    download: "تحميل",
    remove: "حذف",
    removeConfirm: "هل تريد حذف هذا الملف من مكتبة الفصل؟",
    removed: "تم حذف الملف",
    note: "لا يمكن لخدام الفصول الأخرى رؤية هذه الملفات.",
    uploadedBy: "رفعه",
    noFile: "اختر ملفًا أولًا",
    tooLarge: "حجم الملف أكبر من 4 ميجا",
    unsupported: "الملفات المسموح بها: PDF أو صورة أو Word أو PowerPoint",
    categories: {
      lesson: "درس",
      worksheet: "ورقة عمل",
      activity: "نشاط",
      exam: "امتحان",
      reference: "مرجع",
      other: "أخرى",
    },
    readOnly: "المكتبة متاحة للعرض والتحميل لخدام الفصل. الرفع والحذف لخادم الفصل المسؤول.",
  },
  en: {
    title: "Class library",
    subtitle: "Lesson files, activities and references for this class only.",
    back: "Back to class",
    uploadTitle: "Add a file to the library",
    uploadHint: "PDF, image, Word or PowerPoint, up to 4 MB. Files are private to this class's servants.",
    file: "File",
    titleLabel: "File title",
    titlePlaceholder: "e.g. Sunday lesson 12",
    description: "Short description",
    descriptionPlaceholder: "Why is this file useful to the class?",
    category: "Category",
    upload: "Upload file",
    uploading: "Uploading…",
    uploaded: "File added to the library",
    search: "Search the library",
    filter: "Category",
    all: "All",
    empty: "The library is empty.",
    noResults: "No files match your search.",
    loading: "Loading the library…",
    failed: "Could not load the library",
    deletingFile: "Deleting…",
    retry: "Retry",
    open: "Open",
    download: "Download",
    remove: "Delete",
    removeConfirm: "Delete this file from the class library?",
    removed: "File deleted",
    note: "Servants of other classes cannot see these files.",
    uploadedBy: "Uploaded by",
    noFile: "Choose a file first",
    tooLarge: "The file is larger than 4 MB",
    unsupported: "Allowed files: PDF, image, Word or PowerPoint",
    categories: {
      lesson: "Lesson",
      worksheet: "Worksheet",
      activity: "Activity",
      exam: "Exam",
      reference: "Reference",
      other: "Other",
    },
    readOnly: "The library is readable and downloadable by this class's servants. Uploading and deleting are limited to the responsible class servant.",
  },
} as const;

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const ACCEPT = ".pdf,.docx,.pptx,image/jpeg,image/png,image/webp";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileIcon(mime: string) {
  if (mime.startsWith("image/")) return ImageIcon;
  return FileText;
}

export default function ClassLibraryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { locale } = useI18n();
  const s = locale === "ar" ? STR.ar : STR.en;
  const [user, setUser] = useState<AuthUser | null>(null);
  const [classData, setClassData] = useState<ClassItem | null>(null);
  const [files, setFiles] = useState<ClassLibraryFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<ClassLibraryCategory | "all">("all");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<ClassLibraryCategory>("lesson");
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const canManage = canManageClass(user, id);
  const canDeleteFile = (item: ClassLibraryFile) =>
    canManage &&
    (isPrivilegedUser(user) ||
      item.uploadedById === user?.id ||
      (user?.ledClassIds ?? []).includes(id));

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const [cls, library] = await Promise.all([getClass(id), getClassLibrary(id)]);
      setClassData(cls);
      setFiles(library.data || []);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(() => setUser(getStoredUser()));
    void Promise.resolve().then(() => load());
  }, [load]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return files.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (!term) return true;
      return (
        item.title.toLowerCase().includes(term) ||
        item.fileName.toLowerCase().includes(term) ||
        (item.description ?? "").toLowerCase().includes(term) ||
        (item.uploadedByName ?? "").toLowerCase().includes(term)
      );
    });
  }, [files, search, categoryFilter]);

  const pickFile = (selected: File | null) => {
    if (!selected) {
      setFile(null);
      return;
    }
    if (selected.size > MAX_FILE_BYTES) {
      toast.error(s.tooLarge);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setFile(selected);
    if (!title.trim()) setTitle(selected.name.replace(/\.[^.]+$/, ""));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) {
      toast.error(s.noFile);
      return;
    }
    if (!title.trim()) {
      toast.error(s.titleLabel);
      return;
    }
    setUploading(true);
    try {
      await uploadClassLibraryFile(id, { file, title: title.trim(), description: description.trim(), category });
      toast.success(s.uploaded);
      setFile(null);
      setTitle("");
      setDescription("");
      setCategory("lesson");
      if (inputRef.current) inputRef.current.value = "";
      await load();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : s.failed);
    } finally {
      setUploading(false);
    }
  };

  const remove = async (item: ClassLibraryFile) => {
    if (!window.confirm(s.removeConfirm)) return;
    setDeleting(item.id);
    try {
      await deleteClassLibraryFile(id, item.id);
      toast.success(s.removed);
      await load();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : s.failed);
    } finally {
      setDeleting(null);
    }
  };

  const openFile = async (item: ClassLibraryFile, inline: boolean) => {
    let win: Window | null = null;
    if (inline) {
      win = window.open("", "_blank");
      if (win) win.opener = null;
    }
    try {
      const blob = await fetchClassLibraryFileBlob(id, item.id);
      const url = URL.createObjectURL(blob);
      if (inline && win) {
        win.location.href = url;
      } else {
        win?.close();
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = item.fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error: unknown) {
      win?.close();
      toast.error(error instanceof Error ? error.message : s.failed);
    }
  };

  const dateLabel = (value: string) =>
    new Date(value).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-GB", {
      day: "numeric", month: "short", year: "numeric",
    });

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-32">
      <AppHeader />
      <main className="pg max-w-4xl">
        <Link href={`/classes/${id}`} className="hint inline-flex items-center gap-1 mb-2">
          <ArrowRight size={14} className="rotate-180" aria-hidden="true" />
          {s.back}
        </Link>
        <div className="mb-4 xm-hero-banner">
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900 dark:text-slate-100">
            <BookOpen className="h-6 w-6 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            {s.title}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {classData ? `${classData.name} · ` : ""}{s.subtitle}
          </p>
        </div>

        {!loading && !failed && (
          <div className="notice mb-5"><BookOpen size={18} aria-hidden="true" /><span>{canManage ? s.note : s.readOnly}</span></div>
        )}

        {!loading && canManage && (
          <section className="card mb-5" aria-label={s.uploadTitle}>
            <h2 className="mb-1 text-lg font-bold text-slate-900 dark:text-slate-100">{s.uploadTitle}</h2>
            <p className="hint mb-4">{s.uploadHint}</p>
            <form onSubmit={submit} className="space-y-3">
              <div className="fld">
                <label htmlFor="library-file">{s.file}</label>
                <input id="library-file" ref={inputRef} type="file" accept={ACCEPT} onChange={(event) => pickFile(event.target.files?.[0] ?? null)} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="fld">
                  <label htmlFor="library-title">{s.titleLabel}</label>
                  <input id="library-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={180} placeholder={s.titlePlaceholder} required />
                </div>
                <div className="fld">
                  <label htmlFor="library-category">{s.category}</label>
                  <select id="library-category" value={category} onChange={(event) => setCategory(event.target.value as ClassLibraryCategory)}>
                    {CLASS_LIBRARY_CATEGORIES.map((key) => <option key={key} value={key}>{s.categories[key]}</option>)}
                  </select>
                </div>
              </div>
              <div className="fld">
                <label htmlFor="library-description">{s.description}</label>
                <input id="library-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} placeholder={s.descriptionPlaceholder} />
              </div>
              <button type="submit" className="btn big inline-flex items-center gap-2" disabled={uploading || !file}>
                <Upload size={17} aria-hidden="true" />
                {uploading ? s.uploading : s.upload}
              </button>
            </form>
          </section>
        )}

        <section aria-label={s.title}>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row">
            <input aria-label={s.search} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={s.search} className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-800 dark:bg-slate-900" />
            <select aria-label={s.filter} value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as ClassLibraryCategory | "all")} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-800 dark:bg-slate-900">
              <option value="all">{s.filter}: {s.all}</option>
              {CLASS_LIBRARY_CATEGORIES.map((key) => <option key={key} value={key}>{s.categories[key]}</option>)}
            </select>
            <button type="button" className="btn ghost sm inline-flex items-center gap-1" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={14} aria-hidden="true" />{s.retry}
            </button>
          </div>

          {loading && <p className="py-8 text-center text-sm text-slate-500">{s.loading}</p>}
          {!loading && failed && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              {s.failed}
              <button type="button" className="btn ghost sm ms-2" onClick={() => void load()}>{s.retry}</button>
            </div>
          )}
          {!loading && !failed && filtered.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-slate-500 dark:border-slate-700 dark:text-slate-400">
              <BookOpen className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
              <p className="text-sm font-semibold">{files.length === 0 ? s.empty : s.noResults}</p>
            </div>
          )}

          <div className="space-y-3">
            {!loading && !failed && filtered.map((item) => {
              const Icon = fileIcon(item.mimeType);
              const canInline = item.mimeType === "application/pdf" || item.mimeType.startsWith("image/");
              return (
                <article key={item.id} className="card">
                  <div className="flex items-start gap-3">
                    <span className="rounded-2xl bg-indigo-50 p-2 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300">
                      <Icon size={22} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{item.title}</h3>
                      {item.description && <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">{item.description}</p>}
                      <p className="mt-1 text-[11px] text-slate-400">
                        {s.categories[item.category]} · {formatSize(item.sizeBytes)} · {s.uploadedBy} {item.uploadedByName ?? "—"} · {dateLabel(item.createdAt)}
                      </p>
                      <p className="mt-1 truncate text-[11px] text-slate-400" dir="ltr">{item.fileName}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {canInline && (
                      <button type="button" onClick={() => void openFile(item, true)} className="btn ghost sm inline-flex items-center gap-1">
                        <ExternalLink size={14} aria-hidden="true" />{s.open}
                      </button>
                    )}
                    <button type="button" onClick={() => void openFile(item, false)} className="btn ghost sm inline-flex items-center gap-1">
                      <Download size={14} aria-hidden="true" />{s.download}
                    </button>
                    {canDeleteFile(item) && (
                      <button type="button" className="btn ghost sm inline-flex items-center gap-1 text-red-600 dark:text-red-400" onClick={() => void remove(item)} disabled={deleting === item.id}>
                        <Trash2 size={14} aria-hidden="true" />{deleting === item.id ? s.deletingFile : s.remove}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </main>
      <BottomNav />
    </div>
  );
}