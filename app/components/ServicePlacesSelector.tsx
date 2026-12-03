"use client";

import { Check, Layers, Sparkles, X } from "lucide-react";

export type ServicePlaceOption = {
  id: string;
  name: string;
  grade: string;
};

type ServicePlacesSelectorProps = {
  classes: ServicePlaceOption[];
  selectedClassIds: string[];
  generalService: boolean;
  onChangeClassIds: (nextIds: string[]) => void;
  onChangeGeneralService: (next: boolean) => void;
  title?: string;
  singleClassOnly?: boolean;
  allowGeneralService?: boolean;
  disabled?: boolean;
};

export function ServicePlacesSelector({
  classes,
  selectedClassIds,
  generalService,
  onChangeClassIds,
  onChangeGeneralService,
  title = "أماكن خدمتك",
  singleClassOnly = false,
  allowGeneralService = true,
  disabled = false,
}: ServicePlacesSelectorProps) {
  const primaryClasses = classes.filter(
    (item) => item.grade.trim().toLowerCase() !== "general",
  );
  const hasGeneralOption =
    allowGeneralService &&
    classes.some((item) => item.grade.trim().toLowerCase() === "general");

  const selectedSet = new Set(selectedClassIds);

  const toggleClass = (id: string) => {
    if (disabled) return;
    if (singleClassOnly) {
      onChangeClassIds(selectedSet.has(id) ? [] : [id]);
      return;
    }
    if (selectedSet.has(id)) {
      onChangeClassIds(selectedClassIds.filter((item) => item !== id));
    } else {
      onChangeClassIds([...selectedClassIds, id]);
    }
  };

  const selectedPrimary = primaryClasses.filter((item) => selectedSet.has(item.id));

  return (
    <div
      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/60"
      dir="rtl"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h3>
        </div>
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          {singleClassOnly ? "فصل واحد فقط" : "يمكن اختيار أكثر من مكان"}
        </span>
      </div>

      {/* Selected Chips */}
      {(selectedPrimary.length > 0 || (hasGeneralOption && generalService)) && (
        <div
          className="mb-4 flex flex-wrap gap-1.5 rounded-xl border border-slate-200/80 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950/60"
          aria-label="الاختيارات الحالية"
        >
          {selectedPrimary.map((item) => (
            <span
              key={item.id}
              className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
            >
              <span>{item.name}</span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => toggleClass(item.id)}
                  className="rounded-full p-0.5 text-blue-600 transition hover:bg-blue-200/70 dark:text-blue-300 dark:hover:bg-blue-900"
                  aria-label={`إزالة ${item.name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
          {hasGeneralOption && generalService && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-bold text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>الفكرة العامة</span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => onChangeGeneralService(false)}
                  className="rounded-full p-0.5 text-violet-600 transition hover:bg-violet-200/70 dark:text-violet-300 dark:hover:bg-violet-900"
                  aria-label="إزالة الفكرة العامة"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          )}
        </div>
      )}

      {/* Primary Classes Multi-Select Cards */}
      <div className="mb-4">
        <p className="mb-2 text-xs font-bold text-slate-600 dark:text-slate-300">
          الفصول التي تخدم فيها
        </p>
        {primaryClasses.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 p-3 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            لا توجد فصول متاحة في هذا النطاق حاليًا.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {primaryClasses.map((item) => {
              const checked = selectedSet.has(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={disabled}
                  onClick={() => toggleClass(item.id)}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-start text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    checked
                      ? "border-blue-500 bg-blue-50/90 text-blue-900 shadow-sm dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-100"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700"
                  } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
                >
                  <span className="truncate">{item.name}</span>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                      checked
                        ? "border-blue-600 bg-blue-600 text-white"
                        : "border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800"
                    }`}
                  >
                    {checked ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Independent General Service Option */}
      {hasGeneralOption && (
        <div>
          <p className="mb-2 text-xs font-bold text-slate-600 dark:text-slate-300">
            أنواع الخدمة الإضافية
          </p>
          <button
            type="button"
            role="checkbox"
            aria-checked={generalService}
            disabled={disabled}
            onClick={() => !disabled && onChangeGeneralService(!generalService)}
            className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-start transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
              generalService
                ? "border-violet-500 bg-violet-50/90 text-violet-950 shadow-sm dark:border-violet-500 dark:bg-violet-950/40 dark:text-violet-100"
                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700"
            } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-bold">
                <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                <span>الفكرة العامة</span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                يمكن الجمع بين الفكرة العامة وفصل ابتدائي أو أكثر في نفس الوقت.
              </p>
            </div>
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                generalService
                  ? "border-violet-600 bg-violet-600 text-white"
                  : "border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800"
              }`}
            >
              {generalService ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
