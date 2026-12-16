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

/**
 * Lightweight festive snow layer. One canvas only, capped particle count,
 * paused while the tab is hidden, and completely disabled for reduced motion.
 */
function SnowLayer() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    type Flake = { x: number; y: number; r: number; vy: number; drift: number; phase: number; color: string };
    const colors = ["#ffffff", "#ffd23f", "#ff9ec4", "#7cd4ff", "#8ff0bd"];
    let flakes: Flake[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = true;

    const seed = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(54, Math.max(22, Math.floor(width / 26)));
      flakes = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 1.6 + Math.random() * 2.8,
        vy: 0.35 + Math.random() * 0.75,
        drift: 0.4 + Math.random() * 0.9,
        phase: Math.random() * Math.PI * 2,
        color: colors[i % colors.length],
      }));
    };

    const draw = (time: number) => {
      if (!running) return;
      ctx.clearRect(0, 0, width, height);
      for (const flake of flakes) {
        flake.y += flake.vy;
        flake.phase += 0.012;
        if (flake.y > height + 6) {
          flake.y = -6;
          flake.x = Math.random() * width;
        }
        const x = flake.x + Math.sin(flake.phase) * flake.drift * 6;
        ctx.globalAlpha = 0.65;
        ctx.fillStyle = flake.color;
        ctx.beginPath();
        ctx.arc(x, flake.y, flake.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };

    const start = () => {
      if (running && !frame) frame = requestAnimationFrame(draw);
    };
    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    const onVisibility = () => {
      running = !document.hidden;
      if (running) start();
      else stop();
    };
    const onResize = () => seed();
    const onMotionChange = () => {
      if (reduce.matches) {
        running = false;
        stop();
        ctx.clearRect(0, 0, width, height);
      } else if (!running) {
        running = !document.hidden;
        if (running) start();
      }
    };

    seed();
    running = !document.hidden;
    if (running) frame = requestAnimationFrame(draw);
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibility);
    reduce.addEventListener?.("change", onMotionChange);
    return () => {
      running = false;
      stop();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      reduce.removeEventListener?.("change", onMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} className="xmas-snow-canvas" data-xmas-snow="true" aria-hidden="true" />;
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
      <SnowLayer />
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
