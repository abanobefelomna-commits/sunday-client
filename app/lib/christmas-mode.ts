import type { WinterSeasonPhase } from "./seasonal-calendar";

export function applyChristmasMode(
  enabled: boolean,
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">,
  phase: WinterSeasonPhase = "christmas_wonderland",
): void {
  if (enabled && phase !== "default") {
    root.setAttribute("data-christmas", "true");
    root.setAttribute("data-season", phase);
    root.setAttribute("data-winter-phase", phase);
  } else {
    root.removeAttribute("data-christmas");
    root.removeAttribute("data-season");
    root.removeAttribute("data-winter-phase");
  }
}
