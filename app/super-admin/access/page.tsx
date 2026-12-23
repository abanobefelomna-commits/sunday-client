"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Shield, Lock, Eye, EyeOff, ArrowRight, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";

type StatusState = {
  setupRequired: boolean;
  setupAvailable: boolean;
};

async function readJson(res: Response): Promise<{ message?: string; code?: string }> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function loginErrorMessage(status: number, data: { message?: string; code?: string }): string {
  if (status === 429) return "محاولات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.";
  if (data.code === "INVALID_CREDENTIALS") return "كلمة المرور غير صحيحة.";
  if (data.code === "PASSWORD_REQUIRED") return "يرجى إدخال كلمة المرور.";
  if (data.code === "SETUP_REQUIRED") return "لم يتم إعداد حساب المدير العام بعد.";
  if (status === 403) return "تم رفض الطلب. أعد تحميل الصفحة وحاول مرة أخرى.";
  if (status >= 500) return "حدث خطأ في الخادم. حاول مرة أخرى بعد قليل.";
  return data.message || "فشل تسجيل الدخول.";
}

export default function SuperAdminAccessPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<StatusState>({ setupRequired: false, setupAvailable: false });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function checkStatus() {
      try {
        const res = await fetch("/api/super-admin/status", { cache: "no-store" });
        if (!res.ok) throw new Error("status");
        const data = await res.json();
        if (cancelled) return;

        if (data.authenticated) {
          router.replace("/super-admin/dashboard");
          return;
        }
        setStatus({
          setupRequired: Boolean(data.setupRequired),
          setupAvailable: Boolean(data.setupAvailable),
        });
      } catch {
        if (!cancelled) setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    checkStatus();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (!password) {
      setError("يرجى إدخال كلمة المرور.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/super-admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(loginErrorMessage(res.status, data));
        setPassword("");
        return;
      }

      setPassword("");
      toast.success("تم تسجيل دخول المدير العام بنجاح!");
      router.replace("/super-admin/dashboard");
    } catch {
      setError("تعذر الاتصال بالخادم. تحقق من الاتصال وحاول مرة أخرى.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen grid place-items-center bg-slate-50 dark:bg-slate-950 p-4" dir="rtl">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-slate-500 font-medium">جاري فحص حالة المدير العام...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen grid place-items-center bg-gradient-to-b from-slate-100 via-slate-50 to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 p-4 sm:p-6" dir="rtl">
      <div className="absolute top-4 right-4 sm:top-8 sm:right-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 shadow-sm hover:bg-white dark:hover:bg-slate-800 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة للمنصة</span>
        </Link>
      </div>

      <div className="w-full max-w-md my-auto py-10">
        <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200/90 dark:border-slate-800/90 rounded-3xl p-7 sm:p-10 shadow-2xl text-center">
          <div className="mx-auto mb-5 w-fit">
            <div className="relative p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/60 text-indigo-600 dark:text-indigo-400 shadow-md">
              <Shield className="w-8 h-8" />
            </div>
            <span className="inline-block mt-3 px-3 py-0.5 rounded-full text-xs font-bold tracking-wide text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/60">
              بوابة المدير العام (Super Admin)
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-100 mb-2">
            دخول المدير العام
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6 font-medium">
            أدخل كلمة المرور للوصول إلى لوحة التحكم
          </p>

          {status.setupRequired && (
            <div className="mb-6 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-start text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  <strong className="font-bold">لم يتم إعداد حساب المدير العام بعد.</strong>{" "}
                  {status.setupAvailable ? (
                    <Link
                      href="/super-admin/bootstrap"
                      className="font-bold underline underline-offset-2"
                    >
                      متابعة الإعداد الأولي
                    </Link>
                  ) : (
                    <span>الإعداد الأولي غير مفعّل على الخادم. تواصل مع مشغّل النظام.</span>
                  )}
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleLogin} className="text-start space-y-4" noValidate>
            <div>
              <label
                htmlFor="super-admin-password"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                كلمة المرور *
              </label>
              <div className="relative">
                <input
                  id="super-admin-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  required
                  maxLength={256}
                  autoComplete="current-password"
                  autoFocus
                  dir="ltr"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "super-admin-login-error" : undefined}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-sans text-sm transition-all pl-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                  aria-pressed={showPassword}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                id="super-admin-login-error"
                role="alert"
                className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-medium text-center"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || status.setupRequired}
              className="w-full mt-2 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] text-white font-bold text-sm shadow-lg shadow-indigo-600/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Lock className="w-4 h-4" />
                  <span>تسجيل الدخول</span>
                </>
              )}
            </button>
          </form>

          <p className="mt-5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            نسيت كلمة المرور؟ يمكن لمشغّل الخادم إصدار رابط استعادة آمن لمرة واحدة.
          </p>

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800/80 text-center">
            <p className="text-[11px] text-slate-400 dark:text-slate-500 font-medium select-none">
              نظام خدمة مدارس الأحد • جلسة المدير العام مشفرة ومعزولة كلياً
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
