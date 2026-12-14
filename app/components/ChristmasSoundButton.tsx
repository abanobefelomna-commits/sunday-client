"use client";

import { useEffect, useState } from "react";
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
  const [state, setState] = useState<{ muted: boolean; started: boolean }>({
    muted: false,
    started: false,
  });

  useEffect(() => {
    const engine = getChristmasAudio();
    engine.start();
    const unsub = engine.subscribeState(setState);
    return () => {
      unsub();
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
