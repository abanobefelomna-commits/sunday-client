export function applyChristmasMode(
  enabled: boolean,
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">,
): void {
  if (enabled) {
    root.setAttribute("data-christmas", "true");
<<<<<<< HEAD
    root.setAttribute("data-season", "christmas");
  } else {
    root.removeAttribute("data-christmas");
    root.removeAttribute("data-season");
=======
  } else {
    root.removeAttribute("data-christmas");
>>>>>>> 6b59bb1 (feat: complete Christmas mode UI and functionality)
  }
}
