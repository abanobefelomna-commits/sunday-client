"use client";

import { useEffect } from "react";

const CHRISTMAS_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Bagel+Fat+One&family=Cairo:wght@400;500;600;700;800&family=Lalezar&display=swap";

const CHRISTMAS_FONT_ATTR = "data-christmas-font";

/**
 * Injects the Christmas Google Fonts stylesheet and preconnect hints into
 * `<head>` only while a Christmas-themed view is active, and removes them
 * on cleanup so the public landing page and default mode never load them.
 */
export function useChristmasFonts(active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === "undefined") {
      return;
    }

    const head = document.head;
    if (!head.querySelector(`link[${CHRISTMAS_FONT_ATTR}="stylesheet"]`)) {
      const preconnectApi = document.createElement("link");
      preconnectApi.rel = "preconnect";
      preconnectApi.href = "https://fonts.googleapis.com";
      preconnectApi.setAttribute(CHRISTMAS_FONT_ATTR, "preconnect-api");

      const preconnectStatic = document.createElement("link");
      preconnectStatic.rel = "preconnect";
      preconnectStatic.href = "https://fonts.gstatic.com";
      preconnectStatic.crossOrigin = "anonymous";
      preconnectStatic.setAttribute(CHRISTMAS_FONT_ATTR, "preconnect-static");

      const stylesheet = document.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = CHRISTMAS_FONTS_HREF;
      stylesheet.setAttribute(CHRISTMAS_FONT_ATTR, "stylesheet");

      head.append(preconnectApi, preconnectStatic, stylesheet);
    }

    return () => {
      head
        .querySelectorAll(`link[${CHRISTMAS_FONT_ATTR}]`)
        .forEach((el) => el.remove());
    };
  }, [active]);
}
