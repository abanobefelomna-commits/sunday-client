"use client";

import { useEffect, useRef, useState } from "react";
import { getChristmasAudio } from "../lib/christmas-audio";
import { useI18n } from "../lib/app-i18n";

interface ChristmasSoundButtonProps {
  placement?: "login" | "header";
  className?: string;
}

export function ChristmasSoundButton({
  placement = "header",
  className = "",
}: ChristmasSoundButtonProps) {
  const { locale } = useI18n();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [state, setState] = useState<{ muted: boolean; started: boolean }>({
    muted: false,
    started: false,
  });

  useEffect(() => {
    const engine = getChristmasAudio();
    engine.start();
    const unsubState = engine.subscribeState(setState);
    const unsubBeat = engine.subscribeBeat(() => {
      const button = buttonRef.current;
      if (!button || button.getAttribute("aria-pressed") === "false") return;
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      button.classList.remove("xmas-music-pulse");
      void button.offsetWidth;
      button.classList.add("xmas-music-pulse");
    });
    return () => {
      unsubState();
      unsubBeat();
    };
  }, []);

  const label = state.muted
    ? locale === "ar"
      ? "تشغيل موسيقى الكريسماس"
      : "Turn Christmas music on"
    : locale === "ar"
      ? "كتم موسيقى الكريسماس"
      : "Mute Christmas music";

  return (
    <button
      ref={buttonRef}
      id={placement === "login" ? "soundBtn" : undefined}
      type="button"
      className={`xmas-sound-btn xmas-sound-btn--${placement} ${className}`.trim()}
      aria-label={label}
      title={label}
      aria-pressed={!state.muted}
      onClick={() => getChristmasAudio().toggleMute()}
    >
      <span className="xmas-sound-bars" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </span>
    </button>
  );
}
