"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Shield, KeyRound, Eye, EyeOff, ArrowRight, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { passwordPolicyIssue } from "@/app/lib/password-policy";

const POLICY_MESSAGES: Record<string, string> = {
  too_short: "كلمة المرور يجب أن تكون ١٠ أحرف على الأقل.",
  too_long: "كلمة المرور أطول من الحد المسموح.",
  missing_letter: "كلمة المرور لازم تحتوي على حرف واحد على الأقل.",
  missing_number: "كلمة المرور لازم تحتوي على رقم واحد على الأقل.",
};

type SetupStatus = {
  setupRequired: boolean;
  setupAvailable: boolean;
  passwordPreconfigured: boolean;
};

async function readJson(res: Response): Promise<{ message?: string; code?: string }> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function PasswordField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={props.id} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
        {props.label}
      </label>
      <div className="relative">
        <input
          id={props.id}
          type={visible ? "text" : "password"}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          placeholder={props.placeholder}
          required
          maxLength={512}
          autoComplete={props.autoComplete}
          dir="ltr"
          className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-sans text-sm transition-all pl-10"
        />
        <button
          type="button"
          onClick={() => setVisible((value) => !value)}
          aria-label={visible ? "إخفاء" : "إظهار"}
          aria-pressed={visible}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

export default function SuperAdminBootstrapForm() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [bootstrapSecret, setBootstrapSecret] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/super-admin/status", { cache: "no-store" });
        if (!res.ok) throw new Error("status");
        const data = await res.json();
        if (cancelled) return;
        if (data.authenticated || !data.setupRequired) {
          router.replace("/super-admin/access");
          return;
        }
        setStatus({
          setupRequired: Boolean(data.setupRequired),
          setupAvailable: Boolean(data.setupAvailable),
          passwordPreconfigured: Boolean(data.passwordPreconfigured),
        });
      } catch {
        if (!cancelled) setError("تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !status) return;
    setError(null);

    if (!status.passwordPreconfigured) {
      if (password !== confirmPassword) {
        setError("كلمتا المرور غير متطابقتين.");
        return;
      }
      const issue = passwordPolicyIssue(password);
      if (issue) {
        setError(POLICY_MESSAGES[issue]);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/super-admin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          status.passwordPreconfigured
            ? { bootstrapSecret }
            : { bootstrapSecret, password, confirmPassword },
        ),
      });
      const data = await readJson(res);
      if (!res.ok) {
        if (res.status === 429) {
          setError("محاولات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.");
        } else {
          setError(data.message || "فشل الإعداد الأولي.");
        }
        return;
      }

      setBootstrapSecret("");
      setPassword("");
      setConfirmPassword("");
      toast.success(data.message || "تم إنشاء حساب المدير العام.");
      router.replace("/super-admin/access");
    } catch {
      setError("تعذر الاتصال بالخادم. تحقق من الاتصال وحاول مرة أخرى.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen grid place-items-center bg-gradient-to-b from-slate-100 via-slate-50 to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 p-4 sm:p-6" dir="rtl">
      <div className="absolute top-4 right-4 sm:top-8 sm:right-8">
        <Link
          href="/super-admin/access"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 shadow-sm hover:bg-white dark:hover:bg-slate-800 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة لتسجيل الدخول</span>
        </Link>
      </div>

      <div className="w-full max-w-md my-auto py-10">
        <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-slate-200/90 dark:border-slate-800/90 rounded-3xl p-7 sm:p-10 shadow-2xl text-center">
          <div className="mx-auto mb-5 w-fit">
            <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/60 text-indigo-600 dark:text-indigo-400 shadow-md">
              <Shield className="w-8 h-8" />
            </div>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-100 mb-2">
            الإعداد الأولي للمدير العام
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6 font-medium">
            تتم هذه الخطوة مرة واحدة فقط، وتحتاج رمز الإعداد الأولي الذي يملكه مشغّل الخادم.
          </p>

          {loading ? (
            <div className="flex justify-center py-6">
              <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : !status ? (
            <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-medium">
              {error || "تعذر تحميل حالة الإعداد."}
            </div>
          ) : !status.setupAvailable ? (
            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-start text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>الإعداد الأولي غير مفعّل على الخادم. يجب على مشغّل النظام ضبط رمز الإعداد الأولي أولاً.</div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="text-start space-y-4" noValidate>
              <PasswordField
                id="bootstrap-secret"
                label="رمز الإعداد الأولي *"
                value={bootstrapSecret}
                onChange={setBootstrapSecret}
                autoComplete="off"
              />

              {status.passwordPreconfigured ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  كلمة مرور المدير العام مُجهّزة على الخادم، ولن تُدخل هنا. بعد نجاح الإعداد سجّل الدخول بها.
                </p>
              ) : (
                <>
                  <PasswordField
                    id="bootstrap-password"
                    label="كلمة المرور الجديدة *"
                    value={password}
                    onChange={setPassword}
                    autoComplete="new-password"
                    placeholder="١٠ أحرف على الأقل تحتوي حروفاً وأرقاماً"
                  />
                  <PasswordField
                    id="bootstrap-confirm"
                    label="تأكيد كلمة المرور *"
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    autoComplete="new-password"
                  />
                </>
              )}

              {error && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-medium text-center">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-2 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] text-white font-bold text-sm shadow-lg shadow-indigo-600/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {submitting ? (
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>إنشاء حساب المدير العام</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
