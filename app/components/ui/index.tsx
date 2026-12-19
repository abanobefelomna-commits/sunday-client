"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { MOTION } from "../motion";
import { useChristmasModeOptional } from "../ChristmasModeProvider";
import { ChristmasArt } from "../ChristmasArt";
import { useI18n } from "../../lib/app-i18n";
import {
  formatCountUpText,
  hasCountUpNumbers,
} from "../../lib/christmas-count-up";
import { formatDateTimeFor } from "../../lib/format";
import { progressRingColor } from "../../lib/progress";

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div style={{ minWidth: 0 }}>
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {actions ? <div className="head-actions">{actions}</div> : null}
    </header>
  );
}

function CountUpValue({ value }: { value: string | number }) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;
    let startedAt: number | null = null;
    const tick = (now: number) => {
      if (startedAt === null) startedAt = now;
      const next = Math.min(1, (now - startedAt) / 1100);
      setProgress(next);
      if (next < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const text = typeof value === "number" ? String(value) : value;
  if (progress >= 1) return <>{value}</>;
  return <>{formatCountUpText(text, progress)}</>;
}

export function ChristmasKpiDecor() {
  const christmasMode = useChristmasModeOptional();
  if (christmasMode?.enabled !== true) return null;
  return (
    <>
      <ChristmasArt name="card-snow-edge" className="xm-kpi-edge" />
      <ChristmasArt name="pine-corners" className="xm-kpi-pines" />
      <ChristmasArt name="snowman-gifts" className="xm-kpi-gifts" />
    </>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  color,
  trend,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  color?: string;
  trend?: ReactNode;
}) {
  const christmasMode = useChristmasModeOptional();
  const reduceMotion = useReducedMotion();
  const { direction } = useI18n();
  const GoArrow = direction === "rtl" ? ArrowLeft : ArrowRight;
  const canAnimate =
    typeof value === "number" ||
    (typeof value === "string" && hasCountUpNumbers(value));
  const animateValue =
    christmasMode?.enabled === true && !reduceMotion && canAnimate;

  return (
    <article className="kpi" style={{ ["--kpi-color" as string]: color ?? "var(--pri)" }}>
      {christmasMode?.enabled ? <ChristmasKpiDecor /> : null}
      <div className="kpi-top">
        <span>{label}</span>
        {icon ? <span className="kpi-icon" aria-hidden="true">{icon}</span> : null}
      </div>
      <strong data-xmas-count={animateValue ? "true" : undefined}>
        {animateValue ? (
          <CountUpValue key={String(value)} value={value as string | number} />
        ) : (
          value
        )}
      </strong>
      {trend ? <span className="trend">{trend}</span> : null}
      {hint ? <small>{hint}</small> : null}
      {christmasMode?.enabled ? (
        <span className="kpi-go" aria-hidden="true">
          <GoArrow className="h-4 w-4" />
        </span>
      ) : null}
    </article>
  );
}

export function Badge({
  children,
  tone = "default",
  dot = false,
}: {
  children: ReactNode;
  tone?: string;
  dot?: boolean;
}) {
  return (
    <span className={`badge ${tone === "default" ? "" : tone} ${dot ? "dot" : ""}`}>
      {children}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon ? <span className="empty-icon" aria-hidden="true">{icon}</span> : null}
      <b>{title}</b>
      {description ? <p>{description}</p> : null}
      {action}
    </div>
  );
}

export function SkeletonRows({ rows = 4, height = 64 }: { rows?: number; height?: number }) {
  return (
    <div className="stack-sm" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="skel" style={{ height }} />
      ))}
    </div>
  );
}

export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="kpi-grid" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="skel" style={{ height: 118 }} />
      ))}
    </div>
  );
}

export function ProgressRing({
  value,
  label,
  caption,
  color,
  size = 116,
  strokeWidth = 10,
}: {
  value: number | null;
  label?: string;
  caption?: string;
  color?: string;
  size?: number;
  strokeWidth?: number;
}) {
  const reduceMotion = useReducedMotion();
  const { t } = useI18n();
  const safe = Math.max(0, Math.min(100, value ?? 0));
  const shownLabel = label ?? t("ui.ringDefault");
  const activeColor = color ?? progressRingColor(value);

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (safe / 100) * circumference;

  return (
    <div
      className="relative inline-grid place-items-center shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={t("ui.ringAria", {
        label: shownLabel,
        value: value === null ? t("ui.ringNoValue") : `${value}%`,
      })}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="color-mix(in srgb, var(--mute) 16%, transparent)"
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={activeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={reduceMotion ? false : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: value === null ? circumference : offset }}
          transition={
            reduceMotion
              ? { duration: 0 }
              : { duration: 0.7, ease: MOTION.ease }
          }
          style={{ transition: "stroke 300ms ease" }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center leading-tight px-2">
        <div>
          <strong
            className="block font-extrabold text-slate-900 dark:text-slate-100"
            style={{
              fontSize: size >= 100 ? "1.35rem" : size >= 72 ? "1rem" : "0.8rem",
            }}
          >
            {value === null ? "—" : `${value}%`}
          </strong>
          {(caption ?? shownLabel) && size >= 84 ? (
            <small className="block text-[11px] font-bold text-slate-500 dark:text-slate-400">
              {caption ?? shownLabel}
            </small>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function MiniBars({
  data,
  height = 120,
}: {
  data: Array<{ label: string; value: number; hint?: string }>;
  height?: number;
}) {
  const reduceMotion = useReducedMotion();
  const christmasMode = useChristmasModeOptional();
  const { t } = useI18n();
  const christmasBars = christmasMode?.enabled === true;
  const max = Math.max(1, ...data.map((item) => item.value));
  return (
    <div className="mini-bars" style={{ height }} role="img" aria-label={t("ui.chartAria")}>
      {data.map((item, index) => (
        <div key={item.label} title={item.hint ?? `${item.label}: ${item.value}`}>
          <motion.i
            key={`${item.label}:${christmasBars ? "christmas" : "default"}`}
            data-xmas-bar={christmasBars ? "true" : undefined}
            initial={christmasBars && !reduceMotion ? { height: "4%" } : false}
            animate={{ height: `${Math.max(4, (item.value / max) * 100)}%` }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : {
                    duration: christmasBars ? 0.85 : MOTION.duration.chart,
                    delay: christmasBars ? index * 0.08 : 0,
                    ease: MOTION.ease,
                  }
            }
          />
          <small>{item.label}</small>
        </div>
      ))}
    </div>
  );
}

export function Timeline({
  items,
}: {
  items: Array<{
    id: string;
    title: string;
    description?: string | null;
    date: string;
    tone?: string;
    icon?: ReactNode;
  }>;
}) {
  const { t, locale } = useI18n();
  if (items.length === 0) {
    return (
      <EmptyState
        icon="🕊️"
        title={t("ui.timelineEmpty")}
        description={t("ui.timelineEmptyHint")}
      />
    );
  }
  return (
    <div className="timeline">
      {items.map((item) => (
        <div key={item.id} className="t-item">
          <span
            className="t-dot"
            style={{ ["--t-color" as string]: `var(--${item.tone ?? "pri"})` }}
            aria-hidden="true"
          >
            {item.icon ?? "•"}
          </span>
          <div className="t-body">
            <b>{item.title}</b>
            {item.description ? <p>{item.description}</p> : null}
            <time dateTime={item.date}>{formatDateTimeFor(item.date, locale)}</time>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className="sheet-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={wide ? { width: "min(720px, 100%)" } : undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      >
        <div className="sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button type="button" className="ib" onClick={onClose} aria-label={t("common.close")}>
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Notice({
  tone = "default",
  children,
}: {
  tone?: "default" | "warn" | "danger";
  children: ReactNode;
}) {
  return <div className={`notice ${tone === "default" ? "" : tone}`}>{children}</div>;
}

export { FloatingLabelInput, type FloatingLabelInputProps } from "./FloatingInput";

