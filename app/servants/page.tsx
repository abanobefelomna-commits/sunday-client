"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AppHeader from "../components/AppHeader";
import BottomNav from "../components/BottomNav";
import OfflineDataNotice from "../components/OfflineDataNotice";
import { Modal, PageHeader } from "../components/ui";
import { toast } from "sonner";
import { CalendarPlus, CalendarCheck, MoreVertical, Pencil, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { ServicePlacesSelector } from "../components/ServicePlacesSelector";
import ChurchMembershipTools from "./church-membership-tools";
import {
  canManageServantRecordUI,
  canManageServantsUI,
  canViewServantContactUI,
  getServants,
  createServant,
  updateServant,
  deleteServant,
  getClasses,
  uploadServantAvatar,
  deleteServantAvatar,
  getImageUrl,
  getStoredUser,
  getChildren,
  bookServantVisitation,
  isClassLeaderUser,
  updateServantMembership,
  type AuthUser,
  type ClassItem,
  type ServantItem,
} from "../lib/api";
import { initials, SERVICE_ROLE_KEYS } from "../lib/format";
import { useI18n } from "../lib/app-i18n";
import { invalidateDataCache, useCachedQuery } from "../lib/data-cache";

const ROLE_COLORS: Record<string, string> = {
  "خادم": "#3b6ff5",
  "خادم فقرة عامة": "#0ea5b7",
  "قائد فصل": "#e8a317",
  "مسؤول": "#d64545",
  "أب كاهن": "#8b5cf6",
  "خادم رئيسي": "#e8a317",
  "مشرف": "#2fa36b",
};

const SERVICE_ROLES = [
  "خادم",
  "خادم فقرة عامة",
  "مسؤول",
  "أب كاهن",
  "خادم رئيسي",
  "مشرف",
] as const;

const ROLE_KEYS: Record<string, string> = SERVICE_ROLE_KEYS;

type MemberClassAction = {
  kind: "promote" | "cancel-promotion" | "transfer" | "cancel-transfer";
  servantId: string;
  memberName: string;
  classId: string;
  className: string;
  isLeader: boolean;
  otherClassNames: string[];
  toClassId?: string;
  toClassName?: string;
};

export default function ServantsPage() {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filterClassId, setFilterClassId] = useState("");

  // Modal
  const [showModal, setShowModal] = useState(false);
  const [editingServant, setEditingServant] = useState<ServantItem | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("خادم");
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [generalService, setGeneralService] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Image upload
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Delete
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingServantId, setBookingServantId] = useState("");
  const [bookingChildren, setBookingChildren] = useState<Array<{ id: string; name: string }>>([]);
  const [bookingChildId, setBookingChildId] = useState("");
  const [bookingDate, setBookingDate] = useState("");
  const [bookingSaving, setBookingSaving] = useState(false);

  // Promotion / promotion cancellation / class transfer confirmation dialog.
  const [memberAction, setMemberAction] = useState<MemberClassAction | null>(null);
  const [memberActionSaving, setMemberActionSaving] = useState(false);
  const [transferTargetClassId, setTransferTargetClassId] = useState("");
  const [memberMenuId, setMemberMenuId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncIdentity = () => {
      setCurrentUser(getStoredUser());
    };
    window.addEventListener("ss:identity-change", syncIdentity);
    queueMicrotask(syncIdentity);
    const queryClass = new URLSearchParams(window.location.search).get("classId");
    if (queryClass) queueMicrotask(() => setFilterClassId(queryClass));
    return () => window.removeEventListener("ss:identity-change", syncIdentity);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
  }, []);

  const servantsQuery = useCachedQuery<{ data: ServantItem[]; total: number }>({
    type: "servants",
    params: {
      search: debouncedSearch || null,
      classId: filterClassId || null,
    },
    tags: ["servants"],
    fetcher: (signal) =>
      getServants(
        debouncedSearch || undefined,
        filterClassId || undefined,
        signal,
      ),
    enabled: !!currentUser,
  });
  const classesQuery = useCachedQuery<ClassItem[]>({
    type: "classes",
    tags: ["classes"],
    fetcher: (signal) => getClasses(undefined, false, signal),
    enabled: !!currentUser,
  });

  const servants = servantsQuery.data?.data ?? [];
  const classes = useMemo(() => classesQuery.data ?? [], [classesQuery.data]);
  const loading = !currentUser || servantsQuery.loading;

  const isAdminOrPriest =
    currentUser?.role === "admin" ||
    currentUser?.role === "priest" ||
    currentUser?.servantRole === "مسؤول" ||
    currentUser?.servantRole === "أب كاهن";
  const isLeader = isClassLeaderUser(currentUser);
  const canManage = canManageServantsUI(currentUser);
  // Contact details are private; class leaders only manage names and places.
  const canViewContact = canViewServantContactUI(currentUser);
  const visibleClasses = useMemo(
    () =>
      isLeader
        ? classes.filter((item) => (currentUser?.ledClassIds ?? []).includes(item.id))
        : classes,
    [classes, currentUser?.ledClassIds, isLeader],
  );
  const bookingServantName = servants.find((servant) => servant.id === bookingServantId)?.name;

  const roleLabel = (value: string) => {
    const key = ROLE_KEYS[value];
    return key ? t(key as Parameters<typeof t>[0]) : value;
  };

  const openBooking = async (servant: ServantItem) => {
    try {
      const result = await getChildren({ limit: 100 });
      setBookingChildren(result.data.map(({ id, name }) => ({ id, name })));
      setBookingChildId(result.data[0]?.id || "");
      setBookingServantId(servant.id);
      setBookingDate(new Date().toISOString().slice(0, 10));
      setBookingOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("followUpDetail.loadError"));
    }
  };

  const handleBooking = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!bookingServantId || !bookingChildId || !bookingDate) return;
    setBookingSaving(true);
    try {
      await bookServantVisitation({ childId: bookingChildId, servantId: bookingServantId, date: bookingDate });
      toast.success(t("servants.bookSuccess"));
      setBookingOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("servants.bookError"));
    } finally {
      setBookingSaving(false);
    }
  };

  const refreshServants = () =>
    Promise.all([
      invalidateDataCache({ types: ["servants"], tags: ["servants"] }),
      invalidateDataCache({ types: ["classes"], tags: ["classes"] }),
    ]);

  const openMemberAction = (
    servant: ServantItem,
    memberClass: { id: string; name: string; isClassLeader?: boolean },
    kind: MemberClassAction["kind"],
  ) => {
    const alternatives = visibleClasses.filter((item) => item.id !== memberClass.id);
    let toClassId: string | undefined;
    let toClassName: string | undefined;
    if (kind === "transfer") {
      toClassId = alternatives[0]?.id;
      toClassName = alternatives[0]?.name;
    } else if (kind === "cancel-transfer") {
      toClassId = servant.lastTransfer?.fromClassId;
      toClassName = servant.lastTransfer?.fromClassName;
    }
    setTransferTargetClassId(toClassId ?? "");
    setMemberMenuId(null);
    setMemberAction({
      kind,
      servantId: servant.id,
      memberName: servant.name,
      classId: memberClass.id,
      className: memberClass.name,
      isLeader: memberClass.isClassLeader === true,
      otherClassNames: (servant.classes || [])
        .filter((assignedClass) => assignedClass.id !== memberClass.id)
        .map((assignedClass) => assignedClass.name),
      toClassId,
      toClassName,
    });
  };

  const canUseMemberActions = (servant: ServantItem) =>
    isAdminOrPriest &&
    servant.id !== currentUser?.servantId &&
    !["مسؤول", "أب كاهن"].includes(servant.role) &&
    ((servant.classes?.length ?? 0) > 0 || Boolean(servant.lastTransfer));

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleCardLongPressStart = (servant: ServantItem, event: React.PointerEvent) => {
    if (!canUseMemberActions(servant)) return;
    const target = event.target as HTMLElement;
    if (target.closest("a,button,select,input,textarea,summary")) return;
    cancelLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      setMemberMenuId(servant.id);
      longPressTimerRef.current = null;
    }, 500);
  };

  const handleCardDoubleClick = (servant: ServantItem, event: React.MouseEvent) => {
    if (!canUseMemberActions(servant)) return;
    const target = event.target as HTMLElement;
    if (target.closest("a,button,select,input,textarea,summary")) return;
    setMemberMenuId(servant.id);
  };

  const closeMemberAction = () => {
    if (memberActionSaving) return;
    setMemberAction(null);
  };

  const executeMemberAction = async () => {
    if (!memberAction) return;
    let toClassId = memberAction.toClassId;
    if (memberAction.kind === "transfer") {
      if (!transferTargetClassId || transferTargetClassId === memberAction.classId) {
        toast.error("اختر فصلًا مختلفًا عن الفصل الحالي");
        return;
      }
      toClassId = transferTargetClassId;
    }
    if (memberAction.kind === "cancel-transfer" && !toClassId) {
      toast.error("لا يوجد فصل أصلي يمكن العودة إليه");
      return;
    }
    setMemberActionSaving(true);
    try {
      const result = await updateServantMembership(
        memberAction.servantId,
        memberAction.kind,
        memberAction.classId,
        toClassId,
      );
      await refreshServants();
      toast.success(
        memberAction.kind === "promote"
          ? `تمت ترقية ${memberAction.memberName} إلى قائد فصل.`
          : memberAction.kind === "cancel-promotion"
            ? `تم إلغاء ترقية ${memberAction.memberName}.`
            : memberAction.kind === "transfer"
              ? `تم نقل ${memberAction.memberName} إلى ${result.toClassName || "الفصل الجديد"}.`
              : `تم إلغاء نقل ${memberAction.memberName} وإعادته إلى ${result.toClassName || "فصله الأصلي"}.`,
      );
      setMemberAction(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تنفيذ الإجراء");
    } finally {
      setMemberActionSaving(false);
    }
  };

  const defaultsKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const items = classesQuery.data;
    if (!items) return;
    if (defaultsKeyRef.current === filterClassId) return;
    defaultsKeyRef.current = filterClassId;

    const stored = getStoredUser();
    const allowed = isClassLeaderUser(stored)
      ? items.filter((item) => (stored?.ledClassIds ?? []).includes(item.id))
      : items;
    const preferredItem =
      (filterClassId ? allowed.find((item) => item.id === filterClassId) : null) ??
      allowed.find((item) => item.grade !== "general") ??
      null;
    setSelectedClassIds(
      preferredItem && preferredItem.grade !== "general" ? [preferredItem.id] : [],
    );
    setGeneralService(Boolean(preferredItem && preferredItem.grade === "general"));
  }, [classesQuery.data, filterClassId]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      const url = URL.createObjectURL(file);
      setFilePreview(url);
    }
  };

  const openAddModal = () => {
    setEditingServant(null);
    setName("");
    setPhone("");
    setEmail("");
    setRole("خادم");
    const defaultClass =
      filterClassId &&
      visibleClasses.some((item) => item.id === filterClassId && item.grade !== "general")
        ? [filterClassId]
        : visibleClasses.find((item) => item.grade !== "general")?.id
          ? [visibleClasses.find((item) => item.grade !== "general")!.id]
          : [];
    setSelectedClassIds(defaultClass);
    setGeneralService(
      Boolean(
        filterClassId &&
          visibleClasses.some((item) => item.id === filterClassId && item.grade === "general"),
      ),
    );
    setSelectedFile(null);
    setFilePreview(null);
    setError(null);
    setShowModal(true);
  };

  const openEditModal = (servant: ServantItem) => {
    setEditingServant(servant);
    setName(servant.name);
    setPhone(servant.phone ?? "");
    setEmail(servant.email || "");
    setRole(servant.role || "خادم");
    const servantClasses = servant.classes || [];
    setSelectedClassIds(
      servantClasses.filter((c) => c.grade !== "general").map((c) => c.id),
    );
    setGeneralService(
      Boolean(servant.generalService || servantClasses.some((c) => c.grade === "general")),
    );
    setSelectedFile(null);
    setFilePreview(null);
    setError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    // A class leader editing a servant never sees or sends contact details.
    const contactEditable = !editingServant || canViewContact;
    if (!name.trim() || (contactEditable && !phone.trim())) {
      setError(t("servants.required"));
      return;
    }

    if (role === "قائد فصل" && selectedClassIds.length !== 1) {
      setError("قائد الفصل يجب أن يكون مسؤولًا عن فصل ابتدائي واحد فقط");
      return;
    }

    if (["خادم", "خادم فقرة عامة"].includes(role) && selectedClassIds.length === 0 && !generalService) {
      setError("اختر فصلًا ابتدائيًا واحدًا على الأقل أو الفكرة العامة");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const payloadClassIds = ["خادم", "خادم فقرة عامة", "قائد فصل"].includes(role)
        ? selectedClassIds
        : [];
      const payloadGeneral = ["خادم", "خادم فقرة عامة"].includes(role) ? generalService : false;

      if (editingServant) {
        await updateServant(editingServant.id, {
          name: name.trim(),
          ...(canViewContact ? { phone: phone.trim(), email: email.trim() || null } : {}),
          role,
          classIds: payloadClassIds,
          generalService: payloadGeneral,
        });
        toast.success("تم تحديث بيانات الخادم وأماكن خدمته");
      } else {
        const savedServant = await createServant({
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          role,
          classIds: payloadClassIds,
          generalService: payloadGeneral,
        });

        // Upload avatar if selected
        if (selectedFile) {
          await uploadServantAvatar(savedServant.id, selectedFile);
        }
        toast.success(t("servants.added"));
      }

      setShowModal(false);
      void refreshServants();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("servants.saveError");
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveAvatar = async (id: string) => {
    try {
      await deleteServantAvatar(id);
      toast.success(t("servants.photoDeleted"));
      void refreshServants();
    } catch {
      toast.error(t("servants.photoDeleteError"));
    }
  };

  const handleDelete = async (id: string) => {
    const target = servants.find((servant) => servant.id === id) ?? null;
    if (!canManageServantRecordUI(currentUser, target)) {
      toast.error(t("servants.cannotDelete"));
      setDeletingId(null);
      return;
    }
    try {
      await deleteServant(id);
      setDeletingId(null);
      toast.success(t("servants.deleted"));
      void refreshServants();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t("servants.deleteError");
      toast.error(msg);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-32">
      <AppHeader />

      <main className="pg">
        <PageHeader
          eyebrow={t("servants.roleLabel")}
          title={t("nav.servants")}
          subtitle={t("servants.subtitle")}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/servants/attendance" className="btn ghost">
                <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                تحضير الخدام
              </Link>
              {canManage ? (
                <button type="button" className="btn" onClick={openAddModal}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t("servants.add")}
                                </button>
                              ) : null}
                            </div>
          }
        />

        <OfflineDataNotice
          visible={servantsQuery.stale}
          cached={servantsQuery.fromCache}
          unavailable={!servantsQuery.data || !classesQuery.data}
          error={servantsQuery.error ?? classesQuery.error}
          updatedAt={servantsQuery.updatedAt}
          onRetry={() => {
            servantsQuery.refetch();
            classesQuery.refetch();
          }}
        />

        {isAdminOrPriest ? <ChurchMembershipTools /> : null}

        {/* Search Input */}
        <label className="sb">
          <Search className="h-4 w-4 opacity-50" aria-hidden="true" />
          <input
            placeholder={t("servants.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t("servants.searchAria")}
          />
        </label>

        {visibleClasses.length > 0 ? (
          <div className="fld" style={{ maxWidth: 360 }}>
            <label htmlFor="servants-class-filter">{t("servants.classLabel")}</label>
            <select
              id="servants-class-filter"
              value={filterClassId}
              onChange={(event) => setFilterClassId(event.target.value)}
            >
              <option value="">{t("common.all")}</option>
              {visibleClasses.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {/* Servants List */}
        <div className="lst">
          {loading ? (
            <div className="text-center py-10 text-slate-400">{t("servants.loading")}</div>
          ) : servantsQuery.data === undefined ? null : servants.length > 0 ? (
            servants.map((s) => {
              const color = ROLE_COLORS[s.role] || "#3b6ff5";
              const hasAvatar = Boolean(s.hasAvatar ?? s.avatar);
              const featuredRole = ["قائد فصل", "مسؤول", "أب كاهن"].includes(s.role);
              const canManageRecord = canManageServantRecordUI(currentUser, s);

              return (
                <article
                  key={s.id}
                  className={`pc ${
                    s.role === "قائد فصل"
                      ? "border-2 border-amber-400 bg-amber-50/70 dark:bg-amber-950/20"
                      : s.role === "مسؤول"
                        ? "border-2 border-rose-400 bg-rose-50/70 dark:bg-rose-950/20"
                        : s.role === "أب كاهن"
                          ? "border-2 border-violet-400 bg-violet-50/70 dark:bg-violet-950/20 shadow-lg"
                          : ""
                  }`}
                  onDoubleClick={(event) => handleCardDoubleClick(s, event)}
                  onPointerDown={(event) => handleCardLongPressStart(s, event)}
                  onPointerUp={cancelLongPress}
                  onPointerLeave={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                >
                  {hasAvatar && s.avatar ? (
                    <img
                      src={getImageUrl(s.avatar)}
                      alt={s.name}
                      loading="lazy"
                      decoding="async"
                      className="av2"
                      style={{
                        ["--c" as string]: color,
                        objectFit: "cover",
                        borderRadius: "50%",
                      }}
                    />
                  ) : (
                    <span className="av2" style={{ ["--c" as string]: color }}>
                      {initials(s.name)}
                    </span>
                  )}

                  <div className="pi">
                    <small>
                      <span
                        className="cb"
                        style={{
                          ["--c" as string]: color,
                          ...(featuredRole ? { fontWeight: 800, padding: "4px 10px" } : {}),
                        }}
                      >
                        {roleLabel(s.role)}
                      </span>
                    </small>
                    <b className="text-slate-900 dark:text-slate-100 mt-0.5">{s.name}</b>
                    {canViewContact && s.phone ? (
                      <span>
                        <a
                          href={`tel:${s.phone}`}
                          className="hover:underline text-blue-600 dark:text-blue-400"
                          dir="ltr"
                        >
                          {s.phone}
                        </a>
                      </span>
                    ) : null}
                    {canViewContact && s.email && (
                      <span className="text-xs text-slate-400" dir="ltr">
                        {s.email}
                      </span>
                    )}
                    {s.classes && s.classes.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {s.classes.map((c) => {
                          const isGeneral = c.grade === "general";
                          return (
                            <span
                              key={c.id}
                              className={
                                isGeneral
                                  ? "inline-flex items-center gap-1 text-[11px] bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 px-2 py-0.5 rounded-md font-semibold"
                                  : "text-[11px] bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded-md font-semibold"
                              }
                            >
                              {isGeneral ? (
                                <>
                                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                                  <span>الفكرة العامة</span>
                                </>
                              ) : (
                                <>🏫 {c.name}</>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="ac flex-row flex-wrap items-center justify-end">
                    {isAdminOrPriest && (
                      <button
                        type="button"
                        onClick={() => openBooking(s)}
                        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-md shadow-red-900/15 transition hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 active:scale-[.98] dark:focus-visible:ring-offset-slate-950"
                        aria-label={t("servants.bookAria", { name: s.name })}
                        title={t("servants.bookTitle")}
                      >
                        <CalendarPlus size={17} aria-hidden="true" />
                        <span>{t("servants.book")}</span>
                      </button>
                    )}
                    {hasAvatar && canManageRecord && (
                      <button
                        type="button"
                        className="ib hover:text-orange-500 hover:border-orange-500"
                        onClick={() => handleRemoveAvatar(s.id)}
                        aria-label={t("servants.removePhotoAria")}
                        title={t("servants.removePhotoTitle")}
                      >
                        🖼
                      </button>
                    )}
                    {canManageRecord && (
                      <button
                        type="button"
                        className="ib hover:text-blue-600 hover:border-blue-500"
                        onClick={() => openEditModal(s)}
                        aria-label={`تعديل ${s.name}`}
                        title="تعديل البيانات وأماكن الخدمة"
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                    {canUseMemberActions(s) ? (
                      <div className="relative">
                        <button
                          type="button"
                          className="ib text-lg font-black"
                          onClick={() =>
                            setMemberMenuId(memberMenuId === s.id ? null : s.id)
                          }
                          aria-label={`إجراءات ${s.name}`}
                          aria-expanded={memberMenuId === s.id}
                          title="إجراءات عضوية الفصول"
                        >
                          <MoreVertical className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {memberMenuId === s.id ? (
                          <div className="absolute end-0 z-20 mt-2 min-w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                            {(s.classes ?? []).map((memberClass) => {
                              const isClassLeader = memberClass.isClassLeader === true;
                              return (
                                <div
                                  key={memberClass.id}
                                  className="border-b border-slate-100 py-1 last:border-b-0 dark:border-slate-800"
                                >
                                  <p className="px-3 py-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                    {memberClass.name} — {isClassLeader ? "قائد فصل" : "خادم"}
                                  </p>
                                  {memberClass.grade !== "general" ? (
                                    <button
                                      type="button"
                                      className="block w-full rounded-lg px-3 py-2 text-start text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                                      onClick={() =>
                                        openMemberAction(
                                          s,
                                          memberClass,
                                          isClassLeader ? "cancel-promotion" : "promote",
                                        )
                                      }
                                    >
                                      {isClassLeader ? "إلغاء الترقية" : "ترقيته لقائد فصل"}
                                    </button>
                                  ) : null}
                                  {!isClassLeader ? (
                                    <button
                                      type="button"
                                      className="block w-full rounded-lg px-3 py-2 text-start text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                                      onClick={() => openMemberAction(s, memberClass, "transfer")}
                                    >
                                      نقله لفصل
                                    </button>
                                  ) : null}
                                </div>
                              );
                            })}
                            {s.lastTransfer ? (
                              <button
                                type="button"
                                className="mt-1 block w-full rounded-lg px-3 py-2 text-start text-xs font-semibold text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40"
                                onClick={() =>
                                  openMemberAction(
                                    s,
                                    {
                                      id: s.lastTransfer!.toClassId,
                                      name: s.lastTransfer!.toClassName,
                                      isClassLeader: false,
                                    },
                                    "cancel-transfer",
                                  )
                                }
                              >
                                إلغاء النقل
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {canManageRecord && (
                      <button
                        type="button"
                        className="ib hover:text-red-500 hover:border-red-500"
                        onClick={() => setDeletingId(s.id)}
                        aria-label={t("servants.deleteAria")}
                        title={t("servants.deleteAria")}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          ) : (
            <div className="card text-center py-12">
              <span className="text-4xl block mb-2">🤝</span>
              <b className="block text-slate-800 dark:text-slate-100 text-lg">
                {t("servants.empty")}
              </b>
              <p className="text-slate-500 text-sm mt-1 mb-4">
                {search ? t("servants.emptySearch") : t("servants.emptyHint")}
              </p>
              {canManage ? (
                <button type="button" className="btn" onClick={openAddModal}>
                  {t("servants.add")}
                </button>
              ) : null}
            </div>
          )}
        </div>
      </main>

      {bookingOpen && (
        <Modal title={t("servants.bookTitle")} subtitle={t("servants.bookSubtitle")} onClose={() => setBookingOpen(false)}>
          <form onSubmit={handleBooking} className="f space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm dark:border-slate-700 dark:bg-slate-800">
              <span className="text-slate-500">{t("servants.servantLabel")}: </span>
              <strong className="text-slate-900 dark:text-slate-100">{bookingServantName}</strong>
            </div>
            <div className="fld">
              <label htmlFor="booking-child">{t("servants.childLabel")}</label>
              <select id="booking-child" required value={bookingChildId} onChange={(event) => setBookingChildId(event.target.value)} disabled={!bookingChildren.length}>
                {bookingChildren.length ? bookingChildren.map((child) => <option key={child.id} value={child.id}>{child.name}</option>) : <option value="">{t("servants.noChildren")}</option>}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="booking-date">{t("servants.dateLabel")}</label>
              <input id="booking-date" type="date" required min={new Date().toISOString().slice(0, 10)} value={bookingDate} onChange={(event) => setBookingDate(event.target.value)} />
            </div>
            <button type="submit" className="btn big w-full" disabled={bookingSaving || !bookingChildId}>
              {bookingSaving ? t("servants.booking") : t("servants.bookConfirm")}
            </button>
          </form>
        </Modal>
      )}

      {/* Add / Edit Servant Modal */}
      {showModal && (
        <Modal
          title={editingServant ? "تعديل بيانات الخادم وأماكن الخدمة" : t("servants.add")}
          subtitle={editingServant ? editingServant.name : t("servants.subtitle")}
          onClose={() => setShowModal(false)}
        >
          <form onSubmit={handleSave} className="f space-y-4">
            {/* Avatar Upload Section (Add mode) */}
            {!editingServant && (
            <div className="flex justify-center">
              <div
                className="relative w-28 h-28 rounded-full border-2 border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 transition overflow-hidden group"
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  disabled={saving}
                  className="hidden"
                />

                {filePreview ? (
                  <>
                    <img
                      src={filePreview}
                      alt={t("servants.photoPreview")}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                      <span className="text-white text-xs font-bold">{t("servants.photoChange")}</span>
                    </div>
                    <button
                      type="button"
                      className="absolute -top-1 -left-1 bg-red-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs shadow-lg hover:bg-red-700 transition z-10"
                      aria-label={t("common.remove")}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedFile(null);
                        setFilePreview(null);
                        if (fileInputRef.current) fileInputRef.current.value = "";
                      }}
                    >
                      ✕
                    </button>
                  </>
                ) : (
                  <div className="text-center">
                    <span className="text-2xl block">📷</span>
                    <p className="text-xs text-slate-500 mt-1">{t("servants.photo")}</p>
                  </div>
                )}
              </div>
            </div>
            )}

            <div className="fld">
              <label htmlFor="s_name">{t("servants.nameLabel")}</label>
              <input
                id="s_name"
                type="text"
                required
                placeholder={t("servants.namePlaceholder")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={saving}
              />
            </div>

            {(!editingServant || canViewContact) && (
              <>
                <div className="fld">
                  <label htmlFor="s_phone">{t("servants.phoneLabel")}</label>
                  <input
                    id="s_phone"
                    type="tel"
                    required
                    dir="ltr"
                    placeholder="012..."
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    disabled={saving}
                  />
                </div>

                <div className="fld">
                  <label htmlFor="s_email">{t("servants.emailLabel")}</label>
                  <input
                    id="s_email"
                    type="email"
                    dir="ltr"
                    placeholder="servant@church.org"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={saving}
                  />
                </div>
              </>
            )}

            <div className="fld">
              <label htmlFor="s_role">{t("servants.roleLabel")}</label>
              <select
                id="s_role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                disabled={saving}
              >
                {SERVICE_ROLES.filter(
                  (value) => !isLeader || value === "خادم",
                ).map((value) => (
                  <option key={value} value={value}>
                    {roleLabel(value)}
                  </option>
                ))}
              </select>
            </div>

            {["خادم", "خادم فقرة عامة", "قائد فصل"].includes(role) && (
              <ServicePlacesSelector
                classes={visibleClasses}
                selectedClassIds={selectedClassIds}
                generalService={generalService}
                onChangeClassIds={setSelectedClassIds}
                onChangeGeneralService={setGeneralService}
                singleClassOnly={role === "قائد فصل"}
                allowGeneralService={role !== "قائد فصل" && !isLeader}
                disabled={saving}
              />
            )}

            {error && <p className="msg err">{error}</p>}

            <button
              type="submit"
              className="btn big w-full mt-4 flex items-center justify-center gap-2"
              disabled={saving}
            >
              {saving ? t("servants.saving") : t("servants.save")}
            </button>
          </form>
        </Modal>
      )}

      {/* Promotion / cancellation / class transfer confirmation */}
      {memberAction && (
        <Modal
          title={
            memberAction.kind === "promote"
              ? "ترقية إلى قائد فصل"
              : memberAction.kind === "cancel-promotion"
                ? "إلغاء ترقية قائد الفصل"
                : memberAction.kind === "transfer"
                  ? "نقل خادم إلى فصل آخر"
                  : "إلغاء نقل الخادم"
          }
          subtitle="راجع التفاصيل قبل المتابعة"
          onClose={closeMemberAction}
        >
          <div className="space-y-4">
            <dl className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-700 dark:bg-slate-800/60">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">العضو</dt>
                <dd className="font-bold text-slate-900 dark:text-slate-100">{memberAction.memberName}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">الدور الحالي</dt>
                <dd className="font-semibold">{memberAction.isLeader ? "قائد فصل" : "خادم"}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">الفصل الحالي</dt>
                <dd className="font-semibold">{memberAction.className}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-2 dark:border-slate-700">
                <dt className="text-slate-500 dark:text-slate-400">الدور المقترح</dt>
                <dd className="font-bold text-indigo-700 dark:text-indigo-300">
                  {memberAction.kind === "promote" ? "قائد فصل" : "خادم"}
                </dd>
              </div>
              {memberAction.kind === "transfer" ? (
                <div className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-700">
                  <dt className="text-slate-500 dark:text-slate-400">الفصل المقترح</dt>
                  <dd>
                    <select
                      value={transferTargetClassId}
                      onChange={(event) => setTransferTargetClassId(event.target.value)}
                      className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold dark:border-slate-700 dark:bg-slate-900"
                    >
                      {visibleClasses
                        .filter((item) => item.id !== memberAction.classId)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </select>
                  </dd>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-2 dark:border-slate-700">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {memberAction.kind === "cancel-transfer" ? "العودة إلى" : "الفصل"}
                  </dt>
                  <dd className="font-semibold">
                    {memberAction.kind === "cancel-transfer"
                      ? memberAction.toClassName || "الفصل الأصلي"
                      : memberAction.className}
                  </dd>
                </div>
              )}
            </dl>
            {memberAction.kind === "cancel-promotion" ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                ستُزال صفة قائد الفصل من {memberAction.memberName} فورًا، ولن يتمكن من إدارة بيانات الفصل بعد التأكيد.
              </p>
            ) : null}
            {memberAction.kind === "cancel-transfer" ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                سيعود {memberAction.memberName} إلى {memberAction.toClassName || "فصله الأصلي"} فورًا، وسيُحدَّث نطاق وصوله بعد التأكيد.
              </p>
            ) : null}
            <div className="flex gap-3">
              <button
                type="button"
                className="btn flex-1"
                disabled={memberActionSaving}
                onClick={() => void executeMemberAction()}
              >
                {memberActionSaving ? "جارٍ التنفيذ..." : "تأكيد"}
              </button>
              <button
                type="button"
                className="btn ghost flex-1"
                disabled={memberActionSaving}
                onClick={closeMemberAction}
              >
                {t("common.cancel")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Confirmation */}
      {deletingId && (
        <Modal title={t("servants.deleteTitle")} subtitle={t("servants.deleteSubtitle")} onClose={() => setDeletingId(null)}>
          <div className="text-center">
            <span className="text-4xl block mb-4">⚠️</span>
            <div className="flex gap-3">
              <button
                type="button"
                className="btn flex-1 bg-red-600 hover:bg-red-700"
                onClick={() => handleDelete(deletingId)}
              >
                {t("servants.deleteConfirm")}
              </button>
              <button
                type="button"
                className="btn ghost flex-1"
                onClick={() => setDeletingId(null)}
              >
                {t("common.cancel")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      <BottomNav />
    </div>
  );
}
