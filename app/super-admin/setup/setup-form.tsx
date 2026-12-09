"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export default function SuperAdminSetupForm() {
  const [token, setToken] = useState("");
  const [checkingLink, setCheckingLink] = useState(true);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const fragment = window.location.hash.slice(1);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      if (TOKEN_PATTERN.test(fragment)) {
        setToken(fragment);
      } else {
        setError("This recovery link is missing or invalid.");
      }
      setCheckingLink(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/super-admin/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Unable to update the password.");
      setToken("");
      setPassword("");
      setConfirmPassword("");
      setSuccess(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the password.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main
      className="min-h-screen grid place-items-center bg-slate-50 dark:bg-slate-950 p-4"
      dir="ltr"
    >
      <section className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-10 shadow-xl">
        <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100 mb-3">
          {success ? "Password Updated Successfully" : "Set Your Super Admin Password"}
        </h1>

        {checkingLink ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">Checking recovery link...</p>
        ) : success ? (
          <>
            <p className="text-sm text-slate-600 dark:text-slate-300 mb-6">
              Your existing Super Admin password has been updated. Sign in with the new password.
            </p>
            <Link
              href="/super-admin/access"
              className="inline-block rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white"
            >
              Go to Super Admin Login
            </Link>
          </>
        ) : token ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Your recovery link is valid for a limited time. Create a new password to restore
              access to your existing Super Admin account.
            </p>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
              New Password
              <input
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2"
              />
            </label>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
              Confirm New Password
              <input
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2"
              />
            </label>
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white disabled:opacity-50"
            >
              {submitting ? "Updating..." : "Set New Password"}
            </button>
          </form>
        ) : (
          <p className="text-sm text-red-600" role="alert">
            {error || "This recovery link is invalid, expired, or has already been used."}
          </p>
        )}
      </section>
    </main>
  );
}
