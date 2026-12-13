"use client";

import { BookOpen, TreePine } from "lucide-react";
import { useI18n } from "../lib/app-i18n";
import { useChristmasMode } from "./ChristmasModeProvider";

type ChristmasModeTogglePlacement = "sidebar" | "login";

export default function ChristmasModeToggle({
  placement,
}: {
  placement: ChristmasModeTogglePlacement;
}) {
  const { enabled, toggle } = useChristmasMode();
  const { t } = useI18n();
  const label = t(enabled ? "theme.christmasModeDisable" : "theme.christmasModeEnable");

  return (
    <button
      type="button"
      className={
        "christmas-mode-toggle christmas-mode-toggle--" +
        placement +
        (enabled ? " is-active" : "")
      }
      onClick={toggle}
      aria-label={label}
      title={label}
      aria-pressed={enabled}
    >
      <span className="christmas-mode-book" aria-hidden="true">
        <BookOpen className="christmas-mode-book-icon" />
        <TreePine className="christmas-mode-tree-icon" />
      </span>
      <span className="christmas-mode-label">{t("theme.christmasMode")}</span>
    </button>
  );
}
