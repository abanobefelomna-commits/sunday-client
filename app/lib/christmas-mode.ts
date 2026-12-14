export function applyChristmasMode(
  enabled: boolean,
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">,
): void {
  if (enabled) {
    root.setAttribute("data-christmas", "true");
    root.setAttribute("data-season", "christmas");
  } else {
    root.removeAttribute("data-christmas");
    root.removeAttribute("data-season");
  }
}
