"use client";

import { useEffect } from "react";

const CHRISTMAS_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Bagel+Fat+One&family=Cairo:wght@400;500;600;700;800&family=Lalezar&family=Noto+Naskh+Arabic:wght@500;600;700&family=Playfair+Display:wght@600;700;800&display=swap";

const GREETING_CARD_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Aref+Ruqaa:wght@400;700&family=Cairo:wght@400;600;700&family=Caveat:wght@400;600;700&family=Dancing+Script:wght@400;700&family=Great+Vibes&family=Katibeh&family=Lalezar&family=Lateef:wght@400;700&display=swap";

const CHRISTMAS_FONT_ATTR = "data-christmas-font";
const GREETING_CARD_FONT_ATTR = "data-greeting-card-font";

function useLazyGoogleFonts(active: boolean, href: string, attr: string): void {
  useEffect(() => {
    if (!active || typeof document === "undefined") {
      return;
    }

    const head = document.head;
    if (!head.querySelector(`link[${attr}="stylesheet"]`)) {
      const preconnectApi = document.createElement("link");
      preconnectApi.rel = "preconnect";
      preconnectApi.href = "https://fonts.googleapis.com";
      preconnectApi.setAttribute(attr, "preconnect-api");

      const preconnectStatic = document.createElement("link");
      preconnectStatic.rel = "preconnect";
      preconnectStatic.href = "https://fonts.gstatic.com";
      preconnectStatic.crossOrigin = "anonymous";
      preconnectStatic.setAttribute(attr, "preconnect-static");

      const stylesheet = document.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = href;
      stylesheet.setAttribute(attr, "stylesheet");

      head.append(preconnectApi, preconnectStatic, stylesheet);
    }

    return () => {
      head.querySelectorAll(`link[${attr}]`).forEach((el) => el.remove());
    };
  }, [active, href, attr]);
}

/**
 * Injects the Christmas Google Fonts stylesheet and preconnect hints into
 * `<head>` only while a Christmas-themed view is active, and removes them
 * on cleanup so the public landing page and default mode never load them.
 */
export function useChristmasFonts(active: boolean): void {
  useLazyGoogleFonts(active, CHRISTMAS_FONTS_HREF, CHRISTMAS_FONT_ATTR);
}

/**
 * Loads the greeting-card calligraphy fonts only while the activities card
 * maker is mounted. Never imported or rendered by the public landing page.
 */
export function useGreetingCardFonts(active: boolean): void {
  useLazyGoogleFonts(active, GREETING_CARD_FONTS_HREF, GREETING_CARD_FONT_ATTR);
}
