export const CHRISTMAS_MODE_STORAGE_KEY = "ss_christmas_mode";
export const CHRISTMAS_MODE_ENABLED_VALUE = "enabled";

export function isChristmasModeEnabled(value: unknown): boolean {
  return value === CHRISTMAS_MODE_ENABLED_VALUE;
}

export function applyChristmasMode(
  enabled: boolean,
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">,
  persist?: (value: "enabled" | "disabled") => void,
): void {
  if (enabled) {
    root.setAttribute("data-christmas", "true");
  } else {
    root.removeAttribute("data-christmas");
  }

  try {
    persist?.(enabled ? "enabled" : "disabled");
  } catch {
    // The preference can still affect the current page when browser storage is blocked.
  }
}

/**
 * Apply the stored visual preference before the browser paints the page.
 * The value is intentionally local to this browser and does not touch church data.
 */
export function christmasModeBootstrapScript(): string {
  return (
    "(function(){try{if(window.localStorage.getItem(\"" +
    CHRISTMAS_MODE_STORAGE_KEY +
    "\")===\"" +
    CHRISTMAS_MODE_ENABLED_VALUE +
    "\"){document.documentElement.setAttribute(\"data-christmas\",\"true\")}}catch(e){}})();"
  );
}
