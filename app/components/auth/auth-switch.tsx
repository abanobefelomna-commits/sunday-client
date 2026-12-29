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
 * Matches the standalone HTML mockup's curtain flip:
 * - Single continuous 1400ms animation on the hero panel:
 *   42% -> 100% (at 0.42) -> hold 100% (to 0.55) -> 42% on opposite side.
 * - `cubic-bezier(.77, 0, .18, 1)` easing throughout.
 * - Navigation starts immediately at t=0 behind a snapshot of the outgoing pane,
 *   so on prefetched/cached routes the swap happens invisibly at t=650ms with
 *   zero pause. If a cold route still isn't ready at t=650ms, the curtain pauses
 *   while fully closed and resumes the moment the new page mounts.
 */
type AuthPage = "login" | "signup";

const DURATION_MS = 1400;
const SWAP_AT_MS = 650;
const EASING = "cubic-bezier(.77,0,.18,1)";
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

function stripIds(root: HTMLElement) {
  root.removeAttribute("id");
  root.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
}

function clonePaneSnapshot(pane: HTMLElement, cardRect: DOMRect): HTMLElement {
  const paneRect = pane.getBoundingClientRect();
  const clone = pane.cloneNode(true) as HTMLElement;
  stripIds(clone);
  Object.assign(clone.style, {
    left: `${paneRect.left - cardRect.left}px`,
    top: "0px",
    width: `${paneRect.width}px`,
    height: `${cardRect.height}px`,
  });

  // Preserve live form values and scroll position so nothing flickers before the curtain closes.
  const origInputs = pane.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    "input, textarea, select",
  );
  const cloneInputs = clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    "input, textarea, select",
  );
  origInputs.forEach((orig, i) => {
    const copy = cloneInputs[i];
    if (!copy) return;
    if (orig instanceof HTMLInputElement && (orig.type === "checkbox" || orig.type === "radio")) {
      (copy as HTMLInputElement).checked = orig.checked;
    } else {
      copy.value = orig.value;
    }
  });

  const origForm = pane.querySelector<HTMLElement>(".ssa-form");
  const cloneForm = clone.querySelector<HTMLElement>(".ssa-form");
  if (origForm && cloneForm) {
    cloneForm.scrollTop = origForm.scrollTop;
  }

  return clone;
}

function whenHeroAppears(page: AuthPage, timeoutMs = WAIT_LIMIT_MS): Promise<HTMLElement | null> {
  const flippedSelector = `.ssa-root.ssa-flipped .ssa-card .ssa-hero[data-variant="${page}"]`;
  const anySelector = `.ssa-card .ssa-hero[data-variant="${page}"]`;
  const deadline = performance.now() + timeoutMs;
  return new Promise((resolve) => {
    const look = () => {
      const hero = visibleHero(flippedSelector) ?? visibleHero(anySelector);
      if (hero || performance.now() > deadline) return resolve(hero);
      requestAnimationFrame(look);
    };
    look();
  });
}

function animateHeroWords(container: HTMLElement) {
  container.querySelectorAll<HTMLElement>(".ssa-msg h2, .ssa-msg p").forEach((element, index) => {
    element.animate(
      [
        { opacity: 0, transform: "translateY(14px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 700, delay: index * 120, easing: "ease-out", fill: "backwards" },
    );
  });
}

function enterForm(hero: HTMLElement) {
  const form = hero.closest(".ssa-card")?.querySelector<HTMLElement>(".ssa-form.ssa-on");
  if (!form) return;
  form.scrollTop = 0;
  Array.from(form.children).forEach((child, index) => {
    child.animate(
      [
        { opacity: 0, transform: "translateY(16px)", filter: "blur(6px)" },
        { opacity: 1, transform: "none", filter: "none" },
      ],
      { duration: 600, delay: 300 + index * 70, easing: "ease-out", fill: "backwards" },
    );
  });
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function switchAuthPage(page: AuthPage, navigate: () => void) {
  if (switching) return;
  switching = true;
  let layer: HTMLElement | null = null;
  const hidden: { hero: HTMLElement | null } = { hero: null };
  try {
    const hero = visibleHero(".ssa-card .ssa-hero");
    const card = hero?.closest<HTMLElement>(".ssa-card");
    const pane = card?.querySelector<HTMLElement>(".ssa-pane");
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

    const cardRect = card.getBoundingClientRect();
    const from = page === "signup" ? "58%" : "0%";
    const to = page === "signup" ? "0%" : "58%";

    layer = document.createElement("div");
    layer.className = "ssa-root ssa-flipLayer";
    layer.setAttribute("aria-hidden", "true");

    const frame = document.createElement("div");
    frame.className = "ssa-flipFrame";
    Object.assign(frame.style, {
      left: `${cardRect.left}px`,
      top: `${cardRect.top}px`,
      width: `${cardRect.width}px`,
      height: `${cardRect.height}px`,
    });

    // Snapshot of the outgoing pane sits behind the sweeping hero so the form
    // doesn't jump if Next.js swaps the route before the curtain closes at 588ms.
    const paneClone = pane ? clonePaneSnapshot(pane, cardRect) : null;
    if (paneClone) frame.append(paneClone);

    const panel = hero.cloneNode(true) as HTMLElement;
    stripIds(panel);
    Object.assign(panel.style, {
      left: from,
      width: "42%",
    });
    frame.append(panel);
    layer.append(frame);
    document.body.append(layer);

    // Start route navigation immediately at t=0 so it loads underneath the curtain.
    navigate();

    let resolvedNext: HTMLElement | null = null;
    let nextReady = false;
    const nextPromise = whenHeroAppears(page).then((found) => {
      resolvedNext = found;
      nextReady = true;
      return found;
    });

    // Exact mockup animation: cover -> brief hold -> reveal in one continuous sweep.
    const anim = panel.animate(
      [
        { left: from, width: "42%", borderRadius: "0px" },
        { left: "0%", width: "100%", offset: 0.42 },
        { left: "0%", width: "100%", offset: 0.55 },
        { left: to, width: "42%", borderRadius: "0px" },
      ],
      {
        duration: DURATION_MS,
        easing: EASING,
        fill: "forwards",
      },
    );

    // Wait until the curtain fully covers the card (inside the 0.42–0.55 hold window).
    await waitMs(SWAP_AT_MS);

    let next: HTMLElement | null = resolvedNext;
    if (!nextReady) {
      // Cold route still loading: pause seamlessly while the curtain is 100% closed.
      anim.pause();
      next = await nextPromise;
    }

    if (next) {
      const nextCard = next.closest<HTMLElement>(".ssa-card");
      if (nextCard) {
        const nextRect = nextCard.getBoundingClientRect();
        Object.assign(frame.style, {
          left: `${nextRect.left}px`,
          top: `${nextRect.top}px`,
          width: `${nextRect.width}px`,
          height: `${nextRect.height}px`,
        });
      }

      // Drop the outgoing snapshot so the real destination form shows as the curtain opens.
      paneClone?.remove();
      frame.style.background = "transparent";
      frame.style.boxShadow = "none";

      hidden.hero = next;
      next.style.visibility = "hidden";

      const nextClone = next.cloneNode(true) as HTMLElement;
      stripIds(nextClone);
      panel.dataset.variant = page;
      panel.replaceChildren(...nextClone.childNodes);
      animateHeroWords(panel);
      enterForm(next);
    } else {
      paneClone?.remove();
      frame.style.background = "transparent";
      frame.style.boxShadow = "none";
    }

    if (anim.playState === "paused") {
      anim.play();
    }
    await anim.finished;
  } finally {
    if (hidden.hero) hidden.hero.style.visibility = "";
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
