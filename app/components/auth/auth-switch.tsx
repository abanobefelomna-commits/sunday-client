"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useLayoutEffect,
  useState,
  type ComponentProps,
  type MouseEvent,
} from "react";

/**
 * The sliding coloured panel between sign-in and registration.
 *
 * The two screens are separate routes, so the panel that covers the card is a
 * copy of the hero attached to <body>: it survives the navigation (and any
 * loading skeleton), then slides onto the new page's hero.
 */
type AuthPage = "login" | "signup";

const COVER_MS = 380;
const REVEAL_MS = 420;
// Starts moving at once: a slow start reads as a delay after the click.
const EASING = "cubic-bezier(.4,0,.2,1)";
const WAIT_LIMIT_MS = 8000;

let switching = false;

/**
 * True on a screen reached from its sibling, so its entrance is not replayed.
 * `cacheComponents` keeps a visited page mounted and hidden, so the layout
 * effect checks again each time the page is shown.
 */
export function useArrivedBySwitch(): boolean {
  const [arrived, setArrived] = useState(() => switching);
  useLayoutEffect(() => {
    if (switching) queueMicrotask(() => setArrived(true));
  }, []);
  return arrived;
}

/** The hero the reader can see; a kept-alive page leaves a hidden one behind. */
function visibleHero(selector: string): HTMLElement | null {
  const heroes = Array.from(document.querySelectorAll<HTMLElement>(selector));
  return heroes.find((hero) => hero.offsetWidth > 0) ?? null;
}

function box(element: Element): Keyframe {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` };
}

function whenHeroAppears(page: AuthPage): Promise<HTMLElement | null> {
  const selector = `.ssa-root.ssa-flipped .ssa-card .ssa-hero[data-variant="${page}"]`;
  const deadline = performance.now() + WAIT_LIMIT_MS;
  return new Promise((resolve) => {
    const look = () => {
      const hero = visibleHero(selector);
      if (hero || performance.now() > deadline) return resolve(hero);
      requestAnimationFrame(look);
    };
    look();
  });
}

function enterForm(hero: HTMLElement) {
  const form = hero.closest(".ssa-card")?.querySelector<HTMLElement>(".ssa-form.ssa-on");
  Array.from(form?.children ?? []).forEach((child, index) => {
    child.animate(
      [
        { opacity: 0, transform: "translateY(16px)", filter: "blur(6px)" },
        { opacity: 1, transform: "none", filter: "none" },
      ],
      { duration: 320, delay: index * 35, easing: "ease-out", fill: "backwards" },
    );
  });
}

async function switchAuthPage(page: AuthPage, navigate: () => void) {
  if (switching) return;
  switching = true;
  let layer: HTMLElement | null = null;
  try {
    const hero = visibleHero(".ssa-card .ssa-hero");
    const card = hero?.closest<HTMLElement>(".ssa-card");
    // Phones stack the panel above the form, so there is nothing to slide.
    const still =
      !hero ||
      !card ||
      typeof hero.animate !== "function" ||
      window.matchMedia("(max-width: 820px), (prefers-reduced-motion: reduce)").matches;
    if (still) {
      navigate();
      await whenHeroAppears(page);
      return;
    }

    layer = document.createElement("div");
    layer.className = "ssa-root ssa-flipLayer";
    layer.setAttribute("aria-hidden", "true");
    const panel = hero.cloneNode(true) as HTMLElement;
    Object.assign(panel.style, box(hero));
    layer.append(panel);
    document.body.append(layer);

    const covered = { ...box(card), borderRadius: "28px" };
    await panel.animate([{ ...box(hero), borderRadius: "0px" }, covered], {
      duration: COVER_MS,
      easing: EASING,
      fill: "forwards",
    }).finished;

    navigate();
    const next = await whenHeroAppears(page);
    if (!next) return;
    panel.dataset.variant = page;
    panel.replaceChildren(...(next.cloneNode(true) as HTMLElement).childNodes);
    next.style.visibility = "hidden";
    enterForm(next);
    try {
      await panel.animate([covered, { ...box(next), borderRadius: "0px" }], {
        duration: REVEAL_MS,
        easing: EASING,
        fill: "forwards",
      }).finished;
    } finally {
      next.style.visibility = "";
    }
  } finally {
    layer?.remove();
    switching = false;
  }
}

type AuthSwitchLinkProps = Omit<ComponentProps<typeof Link>, "href"> & {
  to: AuthPage;
  href: string;
};

export function AuthSwitchLink({ to, href, onClick, ...props }: AuthSwitchLinkProps) {
  const router = useRouter();
  return (
    <Link
      {...props}
      href={href}
      // The other screen is fetched ahead, so the panel does not wait on it.
      prefetch={true}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        // New-tab clicks keep the browser's own behaviour.
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        void switchAuthPage(to, () => router.push(href));
      }}
    />
  );
}
