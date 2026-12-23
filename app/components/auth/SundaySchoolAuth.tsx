"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

type HeroVariant = "login" | "signup";

interface AuthHeroProps {
  variant?: HeroVariant;
  isAr: boolean;
  churchName: string;
  title: string;
  body: string;
  footer?: ReactNode;
}

const CHURCH_ARCH_PATHS = [
  "M30 690V290C30 180 130 120 225 105C320 120 420 180 420 290V690",
  "M45 690V295C45 195 135 138 225 122C315 138 405 195 405 295V690",
];

const CHURCH_ART_PATHS = [
  "M10 172H230",
  "M35 172V78H75V172M165 172V78H205V172",
  "M35 78C35 52 75 52 75 78M165 78C165 52 205 52 205 78",
  "M55 58V36M47 43H63M185 58V36M177 43H193",
  "M75 172V98H165V172M82 98C82 48 158 48 158 98",
  "M120 61V22M107 33H133",
  "M103 172V140C103 117 137 117 137 140V172M48 112V98C48 88 62 88 62 98V112ZM178 112V98C178 88 192 88 192 98V112Z",
];

export function AuthCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dots = Array.from({ length: 38 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.8 + 0.5,
      s: Math.random() * 0.0007 + 0.0002,
    }));
    let frame = 0;

    const tick = (t: number) => {
      const w = (canvas.width = canvas.clientWidth);
      const h = (canvas.height = canvas.clientHeight);
      dots.forEach((dot) => {
        dot.y = (dot.y - dot.s + 1) % 1;
        ctx.fillStyle = `rgba(255,225,160,${
          0.25 + 0.35 * Math.sin(t / 700 + dot.x * 20) ** 2
        })`;
        ctx.beginPath();
        ctx.arc(
          dot.x * w + Math.sin(t / 1800 + dot.y * 9) * 8,
          dot.y * h,
          dot.r,
          0,
          7,
        );
        ctx.fill();
      });
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return <canvas ref={canvasRef} className="ssa-canvas" aria-hidden="true" />;
}

export function AuthHero({
  variant = "login",
  isAr,
  churchName,
  title,
  body,
  footer,
}: AuthHeroProps) {
  const stats = isAr
    ? [
        ["الحضور", "تسجيل سريع"],
        ["الافتقاد", "متابعة أسبوعية"],
        ["الخدمة", "تحضير متكامل"],
      ]
    : [
        ["Attendance", "Quick check-in"],
        ["Visitation", "Weekly follow-up"],
        ["Service", "Full preparation"],
      ];

  return (
    <aside className="ssa-hero" data-variant={variant}>
      <AuthCanvas />
      <svg
        className="ssa-arch"
        viewBox="0 0 450 690"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {CHURCH_ARCH_PATHS.map((d) => (
          <path key={d} pathLength={1} d={d} />
        ))}
      </svg>

      <div className="ssa-brandBlock">
        <div className="ssa-brand">
          <i aria-hidden="true">✝</i>
          <span>
            <b>{isAr ? "مدارس الأحد" : "Sunday School"}</b>
            <small>Sunday for Coptic Orthodox Churches</small>
          </span>
        </div>
        <span className="ssa-church">
          <span className="ssa-churchText" dir="auto">
            {churchName}
          </span>
        </span>
      </div>

      <div className="ssa-art" aria-hidden="true">
        <svg className="ssa-church-art" viewBox="0 0 240 180">
          {CHURCH_ART_PATHS.map((d) => (
            <path key={d} pathLength={1} d={d} />
          ))}
        </svg>
        <svg className="ssa-rose" viewBox="0 0 200 200">
          <circle pathLength={1} cx="100" cy="100" r="92" />
          <circle pathLength={1} cx="100" cy="100" r="82" />
          <g>
            {Array.from({ length: 12 }, (_, i) => (
              <path
                key={i}
                pathLength={1}
                transform={`rotate(${i * 30} 100 100)`}
                d="M100 74C80 52 86 30 100 18C114 30 120 52 100 74Z"
              />
            ))}
          </g>
          <circle pathLength={1} cx="100" cy="100" r="26" />
          <path pathLength={1} d="M100 82V118M82 100H118" />
        </svg>
      </div>

      <div className="ssa-msg">
        <h2>{title}</h2>
        <p>{body}</p>
      </div>

      {footer ?? (
        <div className="ssa-stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <b>{value}</b>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}

export function AuthIntro({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="ssa-intro" aria-hidden="true" onClick={onDismiss}>
      <u />
      <u />
      <div className="ssa-seal">
        <svg viewBox="0 0 150 190">
          <path
            pathLength={1}
            d="M8 186V82C8 40 40 14 75 4C110 14 142 40 142 82V186"
          />
          <path pathLength={1} d="M75 52V148M45 82H105" />
        </svg>
        <h2>مدارس الأحد</h2>
        <p>كل طفل له حكاية</p>
      </div>
    </div>
  );
}

export function AuthToast({ message }: { message: string | null }) {
  return (
    <div className={`ssa-toast ${message ? "ssa-on" : ""}`} role="status" aria-live="polite">
      {message ?? ""}
    </div>
  );
}

export function AuthTopRow({
  isAr,
  onToggleLocale,
  directoryLabel,
}: {
  isAr: boolean;
  onToggleLocale: () => void;
  directoryLabel?: string;
}) {
  return (
    <div className="ssa-top">
      <Link href="/" className="ssa-chip">
        {isAr ? "الرئيسية" : "Home"}
      </Link>
      <span className="ssa-topActions">
        <Link href="/churches" className="ssa-chip">
          {directoryLabel ?? (isAr ? "تصفح دليل الكنائس" : "Church directory")}
        </Link>
        <button
          type="button"
          className="ssa-chip ssa-lang"
          onClick={onToggleLocale}
          aria-label={isAr ? "Switch to English" : "التبديل إلى العربية"}
        >
          {isAr ? "EN" : "عربي"}
        </button>
      </span>
    </div>
  );
}
