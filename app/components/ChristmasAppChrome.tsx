"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import { getChristmasAudio } from "../lib/christmas-audio";
import { useI18n } from "../lib/app-i18n";
import { useChristmasMode } from "./ChristmasModeProvider";
import type { SnowIntensity } from "../lib/seasonal-calendar";
import "./christmas-neo-brutal.css";

/**
 * Lightweight multi-layer winter snowfall. One canvas only, capped particle
 * count based on phase intensity, paused while the tab is hidden, and
 * completely disabled for prefers-reduced-motion.
 */
function SnowLayer({ intensity }: { intensity: SnowIntensity }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (intensity === "none") return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    type Flake = {
      x: number;
      y: number;
      r: number;
      vy: number;
      drift: number;
      phase: number;
      alpha: number;
      color: string;
    };
    const colors = ["#ffffff", "#e7f1ff", "#cfe3fc", "#ffffff"];
    const densityFactor =
      intensity === "normal" ? 1.15 : intensity === "gentle" ? 0.85 : 0.55;
    let flakes: Flake[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = true;
    // Phones draw every second frame with fewer flakes: the same fall speed at
    // roughly a third of the paint work.
    const compact = window.matchMedia("(max-width: 768px)").matches;
    const step = compact ? 2 : 1;
    let tick = 0;

    const seed = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const baseCount = Math.min(240, Math.max(90, Math.floor(width / 7)));
      const count = Math.max(12, Math.round(baseCount * densityFactor * (compact ? 0.55 : 1)));
      flakes = Array.from({ length: count }, (_, i) => {
        const foreground = i % 3 === 0;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          r: foreground ? 2.1 + Math.random() * 1.9 : 1.0 + Math.random() * 1.3,
          vy: foreground ? 0.58 + Math.random() * 0.72 : 0.32 + Math.random() * 0.5,
          drift: foreground ? 0.72 + Math.random() * 0.82 : 0.35 + Math.random() * 0.58,
          phase: Math.random() * Math.PI * 2,
          alpha: foreground ? 0.78 : 0.45,
          color: colors[i % colors.length],
        };
      });
    };

    const draw = () => {
      if (!running) return;
      tick += 1;
      if (tick % step !== 0) {
        frame = requestAnimationFrame(draw);
        return;
      }
      ctx.clearRect(0, 0, width, height);
      for (const flake of flakes) {
        flake.y += flake.vy * step;
        flake.phase += 0.01 * step;
        if (flake.y > height + 6) {
          flake.y = -6;
          flake.x = Math.random() * width;
        }
        const x = flake.x + Math.sin(flake.phase) * flake.drift * 7;
        ctx.globalAlpha = flake.alpha;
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
  }, [intensity]);

  if (intensity === "none") return null;

  return (
    <canvas
      ref={canvasRef}
      className="xmas-snow-canvas"
      data-xmas-snow="true"
      data-snow-intensity={intensity}
      aria-hidden="true"
    />
  );
}

function WinterScenery() {
  const { features } = useChristmasMode();
  if (!features.isActive) return null;

  return (
    <div
      className="ww-scenery"
      data-winter-scenery={features.phase}
      aria-hidden="true"
    >
      {/* Phase A only: Smoothly gliding Santa sleigh silhouette */}
      {features.showSanta ? (
        <div className="ww-sleigh" data-winter-santa="true">
          <svg viewBox="0 0 260 72" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path
              d="M16 54c18 6 42 5 64-2M18 48h46c4 0 8-4 10-9l4-11H38l-6 12c-2 5-8 8-14 8z"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="48" cy="21" r="5" fill="currentColor" />
            <path
              d="M42 28c3-4 9-4 13 0M78 36c28-2 66-5 92-12"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeDasharray="3 3"
              opacity="0.7"
            />
            <path
              d="M168 35c5-6 14-8 20-3l6-7m-4 9l8-4m-18 14l-5 12m14-11l4 11m12-18c6-5 15-7 21-2l5-7m-3 9l8-3m-17 13l-5 12m13-11l4 11"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      ) : null}

      {/* Phase B only: Star of Bethlehem + Coptic Nativity & snowy church */}
      {features.showStarOfBethlehem ? (
        <div className="ww-bethlehem-star" data-winter-star="true">
          <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="60" cy="60" r="26" fill="url(#wwStarGlow)" />
            <path
              d="M60 10L66 52L108 60L66 68L60 110L54 68L12 60L54 52Z"
              fill="#f8e3a3"
            />
            <defs>
              <radialGradient id="wwStarGlow" cx="0.5" cy="0.5" r="0.5">
                <stop offset="0%" stopColor="#fde68a" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#fde68a" stopOpacity="0" />
              </radialGradient>
            </defs>
          </svg>
        </div>
      ) : null}

      {features.showNativity ? (
        <div className="ww-nativity-scene" data-winter-nativity="true">
          <svg viewBox="0 0 360 110" fill="none" xmlns="http://www.w3.org/2000/svg">
            {/* Snowy Coptic church domes & crosses silhouette */}
            <path
              d="M22 108V68c0-10 14-18 22-18s22 8 22 18v40H22z"
              fill="currentColor"
              opacity="0.14"
            />
            <path
              d="M44 36v14M39 41h10"
              stroke="#d4a24c"
              strokeWidth="2"
              strokeLinecap="round"
            />
            {/* Manger & Nativity silhouette */}
            <path
              d="M205 108L248 54L304 54L344 108H205Z"
              fill="currentColor"
              opacity="0.16"
            />
            <path
              d="M244 54L276 34L308 54"
              stroke="#d4a24c"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="276" cy="78" r="10" fill="#f3d285" opacity="0.45" />
            <path
              d="M268 88c4-5 12-5 16 0"
              stroke="#d4a24c"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </div>
      ) : null}

      {/* Phases A, B, C: Subtle snow-covered pine trees */}
      {features.showWinterTrees ? (
        <div className="ww-trees" data-winter-trees="true">
          <svg
            className="ww-tree ww-tree--left"
            viewBox="0 0 120 140"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M60 12L28 56H44L20 94H42L14 130H106L78 94H100L76 56H92L60 12Z"
              fill="currentColor"
              opacity="0.12"
            />
            <path
              d="M60 12L44 34C50 38 70 38 76 34L60 12Z"
              fill="#ffffff"
              opacity="0.72"
            />
          </svg>
          <svg
            className="ww-tree ww-tree--right"
            viewBox="0 0 120 140"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M60 18L30 60H46L22 96H44L18 130H102L76 96H98L74 60H90L60 18Z"
              fill="currentColor"
              opacity="0.1"
            />
            <path
              d="M60 18L46 38C52 42 68 42 74 38L60 18Z"
              fill="#ffffff"
              opacity="0.68"
            />
          </svg>
        </div>
      ) : null}
    </div>
  );
}

export function ChristmasAppChrome() {
  const { t } = useI18n();
  const { features } = useChristmasMode();
  const pathname = usePathname();
  const showAssistantFab =
    pathname !== "/assistant" && !pathname.startsWith("/assistant/");

  useEffect(() => {
    if (!features.isActive) return;
    const engine = getChristmasAudio();
    engine.start();
  }, [features.isActive]);

  if (!features.isActive) return null;

  return (
    <>
      <SnowLayer intensity={features.snowIntensity} />
      <WinterScenery />
      {showAssistantFab ? (
        <Link
          href="/assistant"
          className="xmas-assistant-fab"
          aria-label={t("nav.assistant")}
          title={t("nav.assistant")}
        >
          <Sparkles size={22} aria-hidden="true" />
        </Link>
      ) : null}
    </>
  );
}
