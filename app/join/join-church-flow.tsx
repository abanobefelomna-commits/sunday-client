"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Church } from "lucide-react";
import { usePublicLocale } from "@/app/components/public-site/use-public-locale";
import { PublicFlowShell } from "@/app/components/public-site/PublicFlowShell";

export default function JoinChurchFlow() {
  const router = useRouter();
  const { flow } = usePublicLocale();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function lookup(value: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/public/church-code/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: value.trim().toUpperCase() }),
      });
      const body = await response.json().catch(() => null) as {
        church?: { slug?: string; name?: string };
        message?: string;
      } | null;
      if (!response.ok || !body?.church?.slug || !body.church.name) {
        throw new Error(body?.message || flow.lookupError);
      }

      try {
        window.sessionStorage.setItem("churchJoinCode", value.trim().toUpperCase());
      } catch {
        throw new Error("تعذر حفظ كود الكنيسة. يرجى السماح بالتخزين المؤقت أو إدخال الكود في صفحة التسجيل.");
      }
      router.push(`/register?church=${encodeURIComponent(body.church.slug)}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : flow.lookupError);
    } finally {
      setBusy(false);
    }
  }

  function submitLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = code.trim();
    if (trimmed) void lookup(trimmed);
  }

  return <PublicFlowShell>
    <div className={"pf-flowHeading"}>
      <span className={"pf-flowEyebrow"}>{flow.joinAction}</span>
      <h1>{flow.joinTitle}</h1>
      <p>{flow.joinLead}</p>
    </div>
    <section className={"pf-flowCard"}>
      <form className={"pf-flowForm"} onSubmit={submitLookup}>
        <label className={"pf-field"}>{flow.codeLabel}
          <input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" maxLength={64} />
        </label>
        <button className={"pf-formButton"} type="submit" disabled={busy || !code.trim()}><Church size={16} />{busy ? flow.submitting : flow.lookup}<ArrowUpRight size={16} /></button>
      </form>
      {error && <p className={"pf-errorMessage"} role="alert">{error}</p>}
    </section>
  </PublicFlowShell>;
}
