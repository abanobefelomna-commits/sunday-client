"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import { getChristmasAudio } from "../lib/christmas-audio";
import { useI18n } from "../lib/app-i18n";
import "./christmas-neo-brutal.css";

const CONFETTI_COLORS = ["#ff3b4e", "#1fbf75", "#ffd23f", "#7cd4ff", "#ff9ec4", "#b9a2ff"];
const CURTAIN_COLORS = ["#ff3b4e", "#1fbf75", "#ffd23f", "#7cd4ff", "#ff9ec4"];

function daysUntilCopticChristmas(): number {
  const now = new Date();
  const target = new Date(now.getFullYear(), 0, 7);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today > target) {
    target.setFullYear(target.getFullYear() + 1);
  }
  return Math.max(0, Math.ceil((target.getTime() - today.getTime()) / 86_400_000));
}

export function ChristmasAppChrome() {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  const showAssistantFab =
    pathname !== "/assistant" && !pathname.startsWith("/assistant/");
  const fxRef = useRef<HTMLDivElement | null>(null);
  const [showCurtain, setShowCurtain] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.sessionStorage.getItem("ss_christmas_curtain") === "1";
    } catch {
      return false;
    }
  });

  const daysLeft = useMemo(() => daysUntilCopticChristmas(), []);

  useEffect(() => {
    if (!showCurtain) return;
    try {
      window.sessionStorage.removeItem("ss_christmas_curtain");
    } catch {
      // ignore storage errors
    }
    const timer = window.setTimeout(() => setShowCurtain(false), 1700);
    return () => window.clearTimeout(timer);
  }, [showCurtain]);

  useEffect(() => {
    const engine = getChristmasAudio();
    engine.start();

    const unsubBeat = engine.subscribeBeat(() => {
      const logo = document.querySelector(".lg2");
      if (!logo) return;
      logo.classList.remove("xmas-beat-bump");
      void (logo as HTMLElement).offsetWidth;
      logo.classList.add("xmas-beat-bump");
    });

    const burst = (x: number, y: number, count = 18) => {
      const layer = fxRef.current;
      if (!layer) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      for (let i = 0; i < count; i++) {
        const dot = document.createElement("i");
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const dist = 42 + Math.random() * 88;
        dot.style.setProperty("--x", `${x}px`);
        dot.style.setProperty("--y", `${y}px`);
        dot.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
        dot.style.setProperty("--dy", `${Math.sin(angle) * dist - 20}px`);
        dot.style.setProperty("--rot", `${Math.round((Math.random() - 0.5) * 420)}deg`);
        dot.style.setProperty("--bg", CONFETTI_COLORS[i % CONFETTI_COLORS.length]);
        dot.style.setProperty("--t", `${0.65 + Math.random() * 0.35}s`);
        layer.appendChild(dot);
        window.setTimeout(() => dot.remove(), 1100);
      }
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const celebratory = target.closest(
        ".lg2, .btn:not(.ghost), .kpi, [data-xmas-burst='true']",
      );
      if (!celebratory) return;
      const rect = celebratory.getBoundingClientRect();
      const x = event.clientX || rect.left + rect.width / 2;
      const y = event.clientY || rect.top + rect.height / 2;
      burst(x, y, celebratory.classList.contains("lg2") ? 28 : 16);
      engine.playSfx(celebratory.classList.contains("btn") ? "success" : "pop");
    };

    document.addEventListener("click", onClick);
    return () => {
      unsubBeat();
      document.removeEventListener("click", onClick);
    };
  }, []);

  const tickerItems = useMemo(() => {
    if (locale === "en") {
      return [
        "✦ Merry Christmas!",
        `🎄 ${daysLeft} days until Christmas`,
        "★ Sunday School Ministry",
        "✦ Peace & Joy to all classes",
      ];
    }
    return [
      "✦ كل سنة وأنتم طيبون",
      `🎄 باقي ${daysLeft} يوم على عيد الميلاد المجيد`,
      "★ خدمة مدارس الأحد",
      "✦ فرح وسلام لكل الفصول والخدام",
    ];
  }, [daysLeft, locale]);

  return (
    <>
      <div className="xmas-garland" aria-hidden="true" />
      <div className="xmas-ticker" aria-hidden="true">
        <div className="xmas-ticker-track">
          {[...tickerItems, ...tickerItems].map((item, idx) => (
            <span key={idx}>{item}</span>
          ))}
        </div>
      </div>
      <div ref={fxRef} className="xmas-app-fx" aria-hidden="true" />
      {showAssistantFab ? (
        <Link
          href="/assistant"
          className="xmas-assistant-fab"
          aria-label={t("nav.assistant")}
          title={t("nav.assistant")}
        >
          <Sparkles size={24} aria-hidden="true" />
        </Link>
      ) : null}
      {showCurtain ? (
        <div className="xmas-curtain" aria-hidden="true">
          {CURTAIN_COLORS.map((bg, index) => (
            <i
              key={index}
              style={
                {
                  "--bg": bg,
                  "--k": index,
                } as React.CSSProperties
              }
            />
          ))}
          <b>{locale === "en" ? "Welcome!" : "أهلاً بك!"}</b>
        </div>
      ) : null}
    </>
  );
}
