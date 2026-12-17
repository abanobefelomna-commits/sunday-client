"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useI18n } from "../../lib/app-i18n";
import { useChristmasFonts } from "../../lib/christmas-fonts";
import { getChristmasAudio } from "../../lib/christmas-audio";
import { withChurchParam } from "../../lib/church-context";
import { ChristmasSoundButton } from "../ChristmasSoundButton";
import ChristmasModeToggle from "../ChristmasModeToggle";
import {
  ChooseChurchCard,
  ChurchContextBar,
  type ChurchContext,
} from "./ChurchContextBar";
import { RegistrationExperience } from "./RegistrationExperience";
import {
  ChristmasArrivalIllustration,
  ChristmasLandscape,
  ChristmasSanta,
  ChristmasSleigh,
} from "./ChristmasIllustrations";
import "./ChristmasLogin.css";
import styles from "./christmas-login-styles";

interface ChristmasLoginExperienceProps {
  identifier: string;
  password: string;
  loading: boolean;
  error: string | null;
  farewellTarget?: string | null;
  church: ChurchContext;
  onIdentifierChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  phase: number;
  alpha: number;
}

interface ConfettiBit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  spin: number;
  color: string;
  life: number;
}

const CONFETTI_COLORS = ["#ff3b4e", "#1fbf75", "#ffd23f", "#ffffff", "#5ac8fa", "#ff8fb1"];

function subscribeReducedMotion(callback: () => void): () => void {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (media.addEventListener) media.addEventListener("change", callback);
  else media.addListener(callback);
  return () => {
    if (media.removeEventListener) media.removeEventListener("change", callback);
    else media.removeListener(callback);
  };
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const CHRISTMAS_CONFIG = {
  // false (default) = the full intro plays on every visit.
  // true = full intro once a day, then a quick entrance (add ?intro to replay).
  introOncePerDay: false,
};

function shouldSkipInitialIntro(): boolean {
  if (typeof window === "undefined" || !CHRISTMAS_CONFIG.introOncePerDay) return false;
  try {
    const today = new Date().toDateString();
    const seen = window.localStorage.getItem("chrismast-intro") === today && !/[?&]intro\b/.test(window.location.search);
    window.localStorage.setItem("chrismast-intro", today);
    return seen;
  } catch {
    return false;
  }
}

function cx(...names: Array<string | false | null | undefined>): string {
  return names
    .filter((name): name is string => Boolean(name))
    .flatMap((name) => name.split(/\s+/))
    .map((name) => styles[name] ?? name)
    .join(" ");
}

function useChristmasCountdown(locale: "ar" | "en") {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (now === null) return null;
  const current = new Date(now);
  const target = new Date(current.getFullYear(), 0, 7);
  const today = new Date(current.getFullYear(), current.getMonth(), current.getDate());
  if (today > target) target.setFullYear(target.getFullYear() + 1);
  const daysUntil = Math.ceil((target.getTime() - today.getTime()) / 86_400_000);
  if (daysUntil > 60) return null;

  const secondsLeft = Math.max(0, Math.floor((target.getTime() - now) / 1000));
  if (secondsLeft <= 0) {
    return {
      title: locale === "ar" ? "كل سنة وأنتم طيبون بعيد الميلاد المجيد" : "Merry Christmas!",
      values: null,
    };
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    title: null,
    values: [
      Math.floor(secondsLeft / 86_400),
      pad(Math.floor(secondsLeft / 3_600) % 24),
      pad(Math.floor(secondsLeft / 60) % 60),
      pad(secondsLeft % 60),
    ],
  };
}

export function ChristmasLoginExperience({
  identifier,
  password,
  loading,
  error,
  farewellTarget = null,
  church,
  onIdentifierChange,
  onPasswordChange,
  onSubmit,
}: ChristmasLoginExperienceProps) {
  const router = useRouter();
  const { t, locale, setLocale, direction } = useI18n();
  useChristmasFonts(true);
  const [lightsBeat, setLightsBeat] = useState(false);
  const farewellStartedRef = useRef(false);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false,
  );
  const christmasLocale = locale === "ar" ? "ar" : "en";
  const countdown = useChristmasCountdown(christmasLocale);
  const [registerMode, setRegisterMode] = useState(false);
  const [registrationMounted, setRegistrationMounted] = useState(false);
  const [registrationStage, setRegistrationStage] = useState("bootstrapping");
  const [registerStageRun, setRegisterStageRun] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [santaCover, setSantaCover] = useState(false);
  const [santaMood, setSantaMood] = useState<"cool" | "sad" | "wink" | "hop" | undefined>();
  const [eyeOffset, setEyeOffset] = useState({ x: 0, y: 0 });
  const [skipInitialIntro] = useState(() => {
    const storedSkip = shouldSkipInitialIntro();
    return getReducedMotionSnapshot() || storedSkip;
  });
  const [bubble, setBubble] = useState(() => (skipInitialIntro ? t("christmas.sayWelcome") : ""));
  const [caption, setCaption] = useState(() => (skipInitialIntro ? "" : t("christmas.carArriving")));
  const [sceneVisible, setSceneVisible] = useState(() => !skipInitialIntro);
  const [sceneClasses, setSceneClasses] = useState<string[]>([]);
  const [introRunning, setIntroRunning] = useState(() => !skipInitialIntro);
  const [arriving, setArriving] = useState(() => !skipInitialIntro);
  const [ready, setReady] = useState(() => skipInitialIntro);
  const [holderBuild, setHolderBuild] = useState(false);
  const [holderLaunch, setHolderLaunch] = useState(false);
  const [lightsCount, setLightsCount] = useState(20);
  const [flipHeight, setFlipHeight] = useState(440);
  const [tilt, setTilt] = useState({ x: "0deg", y: "0deg" });

  const holderRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const frontFaceRef = useRef<HTMLElement>(null);
  const backFaceRef = useRef<HTMLElement>(null);
  const flipRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timersRef = useRef<Set<number>>(new Set());
  const animationsRef = useRef<Set<Animation>>(new Set());
  const animatedGroupsRef = useRef<WeakSet<HTMLElement>>(new WeakSet());
  const runFieldSequenceRef = useRef<(face: HTMLElement | null) => void>(() => undefined);
  const bitsRef = useRef<ConfettiBit[]>([]);
  const burstRef = useRef<(x?: number, y?: number, count?: number, fallbackY?: number) => void>(() => undefined);
  const introStartedRef = useRef(false);
  const arrivingRef = useRef(false);
  const launchRef = useRef<Animation | null>(null);
  const sequenceRef = useRef(0);
  const lastEyeMoveRef = useRef(0);
  const countdownUnits = useMemo(
    () => [t("christmas.day"), t("christmas.hour"), t("christmas.minute"), t("christmas.second")],
    [t],
  );
  const stars = useMemo(
    () => Array.from({ length: 70 }, (_, index) => ({
      left: `${(index * 37 + 11) % 100}%`,
      top: `${(index * 61 + 7) % 84}%`,
      size: `${1.2 + ((index * 13) % 26) / 10}px`,
      duration: `${2.4 + ((index * 17) % 46) / 10}s`,
      delay: `${-((index * 11) % 53) / 10}s`,
    })),
    [],
  );

  const schedule = useCallback((delay: number, callback: () => void) => {
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      callback();
    }, delay);
    timersRef.current.add(timer);
    return timer;
  }, []);

  const clearTimers = useCallback(() => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current.clear();
  }, []);

  const cancelAnimations = useCallback(() => {
    for (const animation of animationsRef.current) animation.cancel();
    animationsRef.current.clear();
  }, []);

  const play = useCallback((element: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    if (!element || typeof element.animate !== "function") return null;
    const animation = element.animate(frames, options);
    animationsRef.current.add(animation);
    animation.addEventListener("finish", () => animationsRef.current.delete(animation), { once: true });
    animation.addEventListener("cancel", () => animationsRef.current.delete(animation), { once: true });
    return animation;
  }, []);

  const revealPending = useCallback(() => {
    holderRef.current?.querySelectorAll<HTMLElement>(`.${styles.pending}, .pending`).forEach((element) => {
      element.classList.remove(styles.pending);
      element.classList.remove("pending");
    });
    holderRef.current?.querySelectorAll<HTMLElement>(`.${styles.glint}`).forEach((element) => {
      element.classList.remove(styles.glint);
    });
  }, []);

  const discoverVisibleGroups = useCallback((face: HTMLElement | null): HTMLElement[] => {
    if (!face) return [];
    const candidates = Array.from(face.querySelectorAll<HTMLElement>("[data-christmas-field], [data-christmas-submit]"));
    const visible = candidates.filter((element) => {
      if (element.closest("[hidden], [inert]")) return false;
      if (element.getClientRects().length === 0) return false;
      if (window.getComputedStyle(element).display === "none") return false;
      if (element.matches(":disabled") || element.querySelector(":disabled")) return false;
      return true;
    });
    const submit = visible.filter((element) => element.hasAttribute("data-christmas-submit"));
    return [...visible.filter((element) => !element.hasAttribute("data-christmas-submit")), ...submit];
  }, []);

  // Caption changes replay the pop animation, matching the reference scene.
  useEffect(() => {
    if (!caption) return;
    const element = sceneRef.current?.querySelector<HTMLElement>(`.${styles.caption}`);
    if (!element) return;
    element.classList.remove(styles.pop);
    void element.offsetWidth;
    element.classList.add(styles.pop);
  }, [caption]);

  // Body classes mirror the reference (`body.arriving` / `body.ready`).
  useEffect(() => {
    document.body.classList.toggle("arriving", arriving);
    document.body.classList.toggle("ready", ready);
    return () => {
      document.body.classList.remove("arriving", "ready");
    };
  }, [arriving, ready]);

  useEffect(() => {
    const resize = () => setLightsCount(Math.max(8, Math.ceil(window.innerWidth / 56)));
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let width = 0;
    let height = 0;
    let raf = 0;
    const flakes: Snowflake[] = [];

    const draw = (time: number, advance: boolean) => {
      context.clearRect(0, 0, width, height);
      for (const flake of flakes) {
        if (advance) {
          flake.y += flake.speed;
          flake.x += Math.sin(time / 900 + flake.phase) * 0.5 + 0.12;
          if (flake.y > height + 6) {
            flake.y = -6;
            flake.x = Math.random() * width;
          }
          if (flake.x > width + 6) flake.x = -6;
        }
        context.globalAlpha = flake.alpha;
        context.fillStyle = "#fff";
        context.beginPath();
        context.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
      for (let index = bitsRef.current.length - 1; index >= 0; index -= 1) {
        const bit = bitsRef.current[index];
        if (advance) {
          bit.vy += 0.18;
          bit.x += bit.vx;
          bit.y += bit.vy;
          bit.rotation += bit.spin;
          bit.life -= 1;
        }
        if (bit.life <= 0 || bit.y > height + 20) {
          bitsRef.current.splice(index, 1);
          continue;
        }
        context.save();
        context.translate(bit.x, bit.y);
        context.rotate(bit.rotation);
        context.fillStyle = bit.color;
        context.globalAlpha = Math.min(1, bit.life / 30);
        context.fillRect(-bit.size / 2, -bit.size / 4, bit.size, bit.size / 2);
        context.restore();
      }
      context.globalAlpha = 1;
    };

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      flakes.length = 0;
      const count = Math.min(200, Math.round(width * height / 9000));
      for (let index = 0; index < count; index += 1) {
        const depth = Math.random();
        flakes.push({
          x: Math.random() * width,
          y: Math.random() * height,
          radius: 1 + depth * 3.2,
          speed: 0.5 + depth * 1.6,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.5 + depth * 0.5,
        });
      }
      draw(0, false);
    };
    const loop = (time: number) => {
      draw(time, !reducedMotion);
      if (!reducedMotion && !document.hidden) raf = window.requestAnimationFrame(loop);
    };
    const onVisibility = () => {
      window.cancelAnimationFrame(raf);
      if (!document.hidden && !reducedMotion) raf = window.requestAnimationFrame(loop);
    };
    resize();
    burstRef.current = (x, y, count = 90, fallbackY = 0) => {
      if (reducedMotion) return;
      const box = holderRef.current?.getBoundingClientRect();
      const cx = x ?? (box ? box.left + box.width / 2 : width / 2);
      const cy = y ?? (box ? box.top + fallbackY : height / 2);
      for (let index = 0; index < count; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 3 + Math.random() * 8;
        bitsRef.current.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 4,
          size: 6 + Math.random() * 8,
          rotation: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.4,
          color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
          life: 90 + Math.random() * 60,
        });
      }
    };
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    if (!reducedMotion) raf = window.requestAnimationFrame(loop);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      burstRef.current = () => undefined;
      bitsRef.current = [];
    };
  }, [reducedMotion]);

  useEffect(() => {
    return getChristmasAudio().subscribeBeat(() => {
      setLightsBeat((prev) => !prev);
    });
  }, []);

  const enter = useCallback(() => {
    setArriving(false);
    setReady(true);
    setIntroRunning(false);
  }, []);

  const finishIntro = useCallback(() => {
    if (!arrivingRef.current) return;
    arrivingRef.current = false;
    clearTimers();
    if (launchRef.current) {
      launchRef.current.cancel();
      launchRef.current = null;
    }
    cancelAnimations();
    revealPending();
    const form = frontFaceRef.current?.querySelector("form");
    form?.querySelectorAll<HTMLElement>(":scope > *").forEach((element) => {
      element.classList.remove(styles.pending);
      element.classList.remove("pending");
    });
    setHolderBuild(false);
    setHolderLaunch(false);
    const svg = sceneRef.current?.querySelector("svg");
    if (svg) svg.style.transform = "";
    setSceneVisible(false);
    setSceneClasses([]);
    setSantaMood("hop");
    enter();
    setBubble(t("christmas.sayWelcome"));
  }, [cancelAnimations, clearTimers, enter, revealPending, t]);

  // Non-initial (registration) field toss sequence.
  const runFieldSequence = useCallback((face: HTMLElement | null) => {
    const sequence = ++sequenceRef.current;
    const groups = discoverVisibleGroups(face).filter((group) => !animatedGroupsRef.current.has(group));
    cancelAnimations();
    clearTimers();
    revealPending();
    if (groups.length === 0 || reducedMotion) {
      if (face) discoverVisibleGroups(face).forEach((group) => animatedGroupsRef.current.add(group));
      setSceneVisible(false);
      setHolderBuild(false);
      setHolderLaunch(false);
      return;
    }

    setHolderBuild(true);
    setHolderLaunch(true);
    setSceneVisible(true);
    setSceneClasses(["out"]);
    const scene = sceneRef.current;
    const svg = scene?.querySelector("svg");
    const grab = scene?.querySelector(`.${styles.grab}`);
    const sack = scene?.querySelector(`.${styles.sack}`);
    const paper = scene?.querySelector("#paperSpot");
    groups.forEach((group) => {
      group.classList.add(styles.pending);
      group.classList.add("pending");
    });

    const addScene = (...names: string[]) => {
      setSceneClasses((prev) => {
        const next = [...prev];
        for (const name of names) if (!next.includes(name)) next.push(name);
        return next;
      });
    };
    const removeScene = (...names: string[]) => {
      setSceneClasses((prev) => prev.filter((name) => !names.includes(name)));
    };
    const endSequence = () => {
      setHolderBuild(false);
      setHolderLaunch(false);
      setSceneClasses(["held", "tuck", "rest2", "boarding", "seated", "leave2"]);
      schedule(900, () => {
        if (sequence !== sequenceRef.current) return;
        setSceneClasses(["leaving"]);
        schedule(600, () => {
          if (sequence !== sequenceRef.current) return;
          setSceneVisible(false);
          setSceneClasses([]);
        });
      });
    };
    const tossOne = (index: number) => {
      if (sequence !== sequenceRef.current) return;
      if (index >= groups.length) {
        endSequence();
        return;
      }
      const item = groups[index];
      if (item.hasAttribute("data-christmas-submit")) setCaption(t("christmas.carOpen"));
      removeScene("held");
      addScene("reach", "dig");
      play(grab, [
        { transform: "rotate(90deg)" },
        { transform: "rotate(30.5deg)", offset: 0.22 },
        { transform: "rotate(44deg)", offset: 0.32 },
        { transform: "rotate(-62deg)", offset: 0.58 },
        { transform: "rotate(-14deg)", offset: 0.74 },
        { transform: "rotate(90deg)" },
      ], { duration: 780, easing: "ease-in-out" });
      play(sack, [
        { transform: "none" },
        { transform: "rotate(-4deg) scale(1.03, 0.97)", offset: 0.3 },
        { transform: "rotate(3deg)", offset: 0.5 },
        { transform: "none" },
      ], { duration: 600, delay: 150 });

      schedule(430, () => {
        if (sequence !== sequenceRef.current) return;
        const source = paper?.getBoundingClientRect();
        const destination = item.getBoundingClientRect();
        const origin = source && source.width > 0 ? source : scene?.getBoundingClientRect();
        const dx = origin ? origin.left + origin.width / 2 - (destination.left + destination.width / 2) : 0;
        const dy = origin ? origin.top + origin.height / 2 - (destination.top + destination.height / 2) : 0;
        item.classList.remove(styles.pending);
        item.classList.remove("pending");
        animatedGroupsRef.current.add(item);
        play(item, [
          { transform: `translate(${dx}px, ${dy}px) scale(0.1) rotate(-25deg)`, opacity: 0 },
          { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 70}px) scale(0.6) rotate(8deg)`, opacity: 1, offset: 0.5 },
          { transform: "none", opacity: 1 },
        ], { duration: 650, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
        item.classList.add(styles.glint);
        schedule(780, () => item.classList.remove(styles.glint));
        const rect = item.getBoundingClientRect();
        burstRef.current(rect.left + rect.width / 2, rect.top + rect.height / 2, index === groups.length - 1 ? 65 : 24);
        if (index === groups.length - 1 && svg) {
          play(scene?.querySelector(`.${styles.sn}`), [
            { transform: "none" },
            { transform: "translateY(-16px) rotate(-3deg)" },
            { transform: "none" },
          ], { duration: 500, easing: "ease-out" });
        }
        schedule(380, () => tossOne(index + 1));
      });
    };

    setCaption(t("christmas.carGift"));
    addScene("out", "reach");
    schedule(350, () => {
      if (sequence === sequenceRef.current) tossOne(0);
    });
  }, [cancelAnimations, clearTimers, discoverVisibleGroups, play, reducedMotion, revealPending, schedule, t]);

  useEffect(() => {
    runFieldSequenceRef.current = runFieldSequence;
  }, [runFieldSequence]);

  // Farewell: standing on the card, Santa sweeps it up, tucks it in the sack,
  // the sleigh lands next to him, he hops aboard and they lift off.
  useEffect(() => {
    if (!farewellTarget || farewellStartedRef.current) return;
    farewellStartedRef.current = true;

    const finishNavigation = () => {
      try {
        window.sessionStorage.setItem("ss_christmas_curtain", "1");
      } catch {
        // ignore storage errors
      }
      router.push(farewellTarget);
    };

    const scene = sceneRef.current;
    const holder = holderRef.current;
    const svg = scene?.querySelector("svg");
    const grab = scene?.querySelector(`.${styles.grab}`);
    if (reducedMotion || !scene || !holder || !svg || !grab || !holder.animate || arrivingRef.current) {
      finishNavigation();
      return;
    }

    flushSync(() => {
      setSceneClasses(["out", "depart"]);
      setSceneVisible(true);
      setHolderBuild(true);
      setCaption(t("christmas.carBye"));
    });

    const addScene = (...names: string[]) => {
      setSceneClasses((prev) => {
        const next = [...prev];
        for (const name of names) if (!next.includes(name)) next.push(name);
        return next;
      });
    };

    svg.style.transform = "";
    svg.style.transformOrigin = "";

    const sr = svg.getBoundingClientRect();
    const k = sr.width / 600;
    const card = holder.getBoundingClientRect();
    const W = window.innerWidth;
    const want = Math.max(card.left + 30, Math.min(card.right - 30, card.left + card.width / 2));
    const fit = (lo: number, hi: number) => (lo <= hi ? Math.max(lo, Math.min(hi, want)) : NaN);
    const xa = fit(113 * k + 6, W - 6 - 457 * k);
    const xb = fit(457 * k + 6, W - 6 - 113 * k);
    const da = Number.isNaN(xa) ? 1e9 : Math.abs(xa - want);
    const db = Number.isNaN(xb) ? 1e9 : Math.abs(xb - want);
    let mirror = db < da - 1 || (Math.abs(db - da) <= 1 && document.documentElement.dir === "rtl");
    let x = mirror ? (Number.isNaN(xb) ? xa : xb) : (Number.isNaN(xa) ? xb : xa);
    if (Number.isNaN(x)) x = want;

    const half = 42 * k + 12;
    const rtl = document.documentElement.dir === "rtl";
    const pick = (mir: boolean, rightSide: boolean) => {
      let lo = mir ? 457 * k + 6 : 113 * k + 6;
      let hi = mir ? W - 6 - 113 * k : W - 6 - 457 * k;
      if (rightSide) lo = Math.max(lo, card.right + half);
      else hi = Math.min(hi, card.left - half);
      return lo <= hi ? { x: rightSide ? lo : hi, mirrored: mir } : null;
    };
    const order: Array<[boolean, boolean]> = rtl
      ? [[true, true], [true, false], [false, true], [false, false]]
      : [[false, true], [false, false], [true, true], [true, false]];
    for (const [mir, rightSide] of order) {
      const spot = pick(mir, rightSide);
      if (spot) {
        mirror = spot.mirrored;
        x = spot.x;
        break;
      }
    }

    const landEl = document.querySelector(`.${styles.land}`) ?? scene.querySelector(`.${styles.land}`);
    const land = landEl?.getBoundingClientRect();
    const groundY = land
      ? land.bottom - 52 * Math.max(W / 1440, land.height / 400)
      : window.innerHeight - 60;
    const tx = x - (sr.left + 113 * k);
    const ty = groundY - (sr.top + 280 * k);
    svg.style.transformOrigin = `${113 * k}px ${280 * k}px`;
    svg.style.transform = `translate(${tx}px,${ty}px)${mirror ? " scaleX(-1)" : ""}`;

    // Measure where his raised hand ends up while the scroll is "held".
    scene.classList.add(styles.held);
    const paperSpot = scene.querySelector("#paperSpot");
    const from = paperSpot?.getBoundingClientRect();
    const to = holder.getBoundingClientRect();
    scene.classList.remove(styles.held);
    const dx = from ? from.left - (to.left + to.width / 2) : 0;
    const dy = from ? from.top - (to.top + to.height / 2) : 0;
    const cx = to.left + to.width / 2;
    const cy = to.top + to.height / 2;

    const arm = grab.animate(
      [
        { transform: "rotate(90deg)", offset: 0 },
        { transform: "rotate(-15deg)", offset: 0.2 },
        { transform: "rotate(58deg)", offset: 0.4 },
        { transform: "rotate(-15deg)", offset: 0.6 },
        { transform: "rotate(40deg)", offset: 0.78 },
        { transform: "rotate(-51.5deg)", offset: 1 },
      ],
      { duration: 1900, easing: "ease-in-out", fill: "forwards" },
    );
    const roll = holder.animate(
      [
        { transform: "none", opacity: 1, offset: 0 },
        { transform: `translate(${dx * 0.08}px, ${dy * 0.08}px) rotate(1.5deg) scale(0.86, 0.92)`, opacity: 1, offset: 0.25 },
        { transform: `translate(${dx * 0.3}px, ${dy * 0.3}px) rotate(-3deg) scale(0.45, 0.7)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx * 0.7}px, ${dy * 0.7}px) rotate(2deg) scale(0.12, 0.5)`, opacity: 1, offset: 0.78 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.05, 0.22)`, opacity: 0 },
      ],
      { duration: 1900, easing: "cubic-bezier(0.45, 0, 0.55, 1)", fill: "forwards" },
    );

    const farewellTimers: number[] = [];
    const lat = (ms: number, fn: () => void) => {
      farewellTimers.push(window.setTimeout(fn, ms));
    };
    lat(380, () => burstRef.current(cx, cy, 24));
    lat(1150, () => burstRef.current(cx, cy, 24));
    lat(1900, () => {
      addScene("held");
      arm.cancel();
    });
    lat(2250, () => addScene("tuck"));
    lat(2800, () => addScene("rest2"));
    lat(3050, () => addScene("boarding"));
    lat(3900, () => addScene("seated"));
    lat(4100, () => addScene("leave2"));
    lat(5250, () => addScene("leaving"));
    lat(5850, () => {
      svg.style.transform = "";
      svg.style.transformOrigin = "";
      roll.cancel();
      setSceneVisible(false);
      setSceneClasses(["out"]);
      setHolderBuild(false);
      finishNavigation();
    });

    return () => {
      farewellTimers.forEach((id) => window.clearTimeout(id));
    };
  }, [farewellTarget, locale, reducedMotion, router, t]);

  // Main entrance sequence (reference timings).
  useEffect(() => {
    if (introStartedRef.current) return;
    introStartedRef.current = true;

    const reduce = getReducedMotionSnapshot();
    if (reduce || skipInitialIntro) {
      arrivingRef.current = false;
      const face = frontFaceRef.current;
      if (face) discoverVisibleGroups(face).forEach((group) => animatedGroupsRef.current.add(group));
      if (!reduce) burstRef.current(undefined, undefined, 50, 120);
      return;
    }

    const scene = sceneRef.current;
    const svg = scene?.querySelector("svg");
    const front = frontFaceRef.current;
    const form = front?.querySelector("form") ?? null;
    if (svg) svg.style.transform = document.documentElement.dir === "rtl" ? "scaleX(-1)" : "";

    arrivingRef.current = true;

    const addScene = (...names: string[]) => {
      setSceneClasses((prev) => {
        const next = [...prev];
        for (const name of names) if (!next.includes(name)) next.push(name);
        return next;
      });
    };
    const removeScene = (...names: string[]) => {
      setSceneClasses((prev) => prev.filter((name) => !names.includes(name)));
    };

    const grab = scene?.querySelector(`.${styles.grab}`);
    const sack = scene?.querySelector(`.${styles.sack}`);
    const paperSpot = scene?.querySelector("#paperSpot");

    const toss = (element: HTMLElement | null, big = false) => {
      if (!element || !grab || typeof grab.animate !== "function") {
        if (element) {
          element.classList.remove(styles.pending);
          element.classList.remove("pending");
        }
        return;
      }
      grab.animate([
        { transform: "rotate(90deg)" },
        { transform: "rotate(30.5deg)", offset: 0.22 },
        { transform: "rotate(44deg)", offset: 0.32 },
        { transform: "rotate(-62deg)", offset: 0.58 },
        { transform: "rotate(-14deg)", offset: 0.74 },
        { transform: "rotate(90deg)" },
      ], { duration: 780, easing: "ease-in-out" });
      sack?.animate([
        { transform: "none" },
        { transform: "rotate(-4deg) scale(1.03, 0.97)", offset: 0.3 },
        { transform: "rotate(3deg)", offset: 0.5 },
        { transform: "none" },
      ], { duration: 600, delay: 150 });
      schedule(430, () => {
        const from = paperSpot?.getBoundingClientRect();
        const to = element.getBoundingClientRect();
        if (!from) {
          element.classList.remove(styles.pending);
          element.classList.remove("pending");
          return;
        }
        const dx = from.left - (to.left + to.width / 2);
        const dy = from.top - (to.top + to.height / 2);
        element.classList.remove(styles.pending);
        element.classList.remove("pending");
        if (typeof element.animate === "function") {
          element.animate([
            { transform: `translate(${dx}px, ${dy}px) scale(0.1) rotate(-25deg)`, opacity: 0 },
            { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 70}px) scale(0.6) rotate(8deg)`, opacity: 1, offset: 0.5 },
            { transform: "none", opacity: 1 },
          ], { duration: 650, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
        }
        schedule(450, () => {
          element.classList.add(styles.glint);
          schedule(900, () => element.classList.remove(styles.glint));
        });
        schedule(600, () => {
          burstRef.current(to.left + to.width / 2, to.top + to.height / 2, big ? 90 : 26);
          if (big) {
            scene?.querySelector("#sn")?.animate([
              { transform: "none" },
              { transform: "translateY(-16px) rotate(-3deg)" },
              { transform: "none" },
            ], { duration: 500, easing: "ease-out" });
          }
        });
      });
    };

    const throwPage = () => {
      const holder = holderRef.current;
      if (!holder) return;
      setHolderBuild(true);
      form?.querySelectorAll<HTMLElement>(":scope > *").forEach((element) => {
        element.classList.add(styles.pending);
        element.classList.add("pending");
      });
      removeScene("reach", "dig", "pull");
      addScene("held");
      if (grab && typeof grab.animate === "function") {
        grab.animate([
          { transform: "rotate(-51.5deg)" },
          { transform: "rotate(-94deg)", offset: 0.35 },
          { transform: "rotate(10deg)", offset: 0.58 },
          { transform: "rotate(90deg)" },
        ], { duration: 900, easing: "ease-in-out" });
      }
      schedule(480, () => {
        const from = paperSpot?.getBoundingClientRect();
        const to = holder.getBoundingClientRect();
        if (!from) return;
        const dx = from.left - (to.left + to.width / 2);
        const dy = from.top - (to.top + to.height / 2);
        removeScene("held");
        setHolderLaunch(true);
        burstRef.current(from.left, from.top, 30);
        if (typeof holder.animate !== "function") return;
        const launch = holder.animate([
          { transform: `translate(${dx}px, ${dy}px) rotate(-10deg) scale(0.05, 0.22)`, opacity: 0, offset: 0 },
          { transform: `translate(${dx}px, ${dy}px) rotate(-10deg) scale(0.05, 0.22)`, opacity: 1, offset: 0.06 },
          { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 120}px) rotate(-200deg) scale(0.07, 0.4)`, opacity: 1, offset: 0.42 },
          { transform: `translate(${dx * 0.12}px, ${dy * 0.12 - 14}px) rotate(-352deg) scale(0.14, 0.6)`, opacity: 1, offset: 0.72 },
          { transform: "translateY(-5px) rotate(-360deg) scale(1.03, 1)", opacity: 1, offset: 0.9 },
          { transform: "none", opacity: 1 },
        ], { duration: 1150, easing: "cubic-bezier(0.3, 0.85, 0.35, 1)" });
        launchRef.current = launch;
        schedule(1000, () => {
          burstRef.current(to.left + to.width / 2, to.top + 60, 70);
          flipRef.current?.animate([
            { filter: "brightness(1.3)" },
            { filter: "none" },
          ], { duration: 700, easing: "ease-out" });
        });
      });
    };

    const groups = discoverVisibleGroups(front);
    const submitGroup = groups.find((group) => group.hasAttribute("data-christmas-submit")) ?? null;
    const nonSubmit = groups.filter((group) => group !== submitGroup);
    // Reference slots: 6500 / 7200 / 7900 / (8600 = submit). Extra visible
    // fields share the nearest slot without changing the rhythm.
    const slots: HTMLElement[][] = [[], [], []];
    nonSubmit.forEach((element, index) => {
      const slot = nonSubmit.length <= 3
        ? Math.min(index, 2)
        : Math.min(2, Math.floor((index * 3) / nonSubmit.length));
      slots[slot].push(element);
    });
    const tossSlot = (slot: HTMLElement[]) => {
      slot.forEach((element, index) => {
        if (index === 0) toss(element, false);
        else schedule(index * 140, () => { if (arrivingRef.current) toss(element, false); });
      });
    };

    schedule(2200, () => addScene("out", "jumping"));
    schedule(3000, () => addScene("takeoff"));
    schedule(3200, () => {
      addScene("reach");
      if (arrivingRef.current) setCaption(t("christmas.carGift"));
    });
    schedule(3500, () => addScene("dig"));
    schedule(4450, () => addScene("pull"));
    schedule(5350, throwPage);
    schedule(6500, () => tossSlot(slots[0]));
    schedule(7200, () => tossSlot(slots[1]));
    schedule(7900, () => tossSlot(slots[2]));
    schedule(8600, () => {
      if (!arrivingRef.current) return;
      setCaption(t("christmas.carOpen"));
      toss(submitGroup, true);
    });
    schedule(9600, () => {
      if (!arrivingRef.current) return;
      setArriving(false);
      setReady(true);
      addScene("leaving");
    });
    schedule(10300, finishIntro);

    return () => {
      clearTimers();
      cancelAnimations();
      revealPending();
    };
  }, [cancelAnimations, clearTimers, discoverVisibleGroups, finishIntro, revealPending, schedule, skipInitialIntro, t]);

  useEffect(() => {
    if (reducedMotion && introRunning) finishIntro();
  }, [finishIntro, introRunning, reducedMotion]);

  useEffect(() => {
    if (!ready || introRunning || !registerMode) return;
    const face = backFaceRef.current;
    const id = window.requestAnimationFrame(() => runFieldSequence(face));
    return () => window.cancelAnimationFrame(id);
  }, [ready, introRunning, registerMode, registrationStage, registerStageRun, runFieldSequence]);

  useEffect(() => {
    const face = registerMode ? backFaceRef.current : frontFaceRef.current;
    if (!face || !flipRef.current) return;
    const measure = () => {
      const maxHeight = Math.max(440, window.innerHeight - 112);
      const desired = Math.min(face.scrollHeight, maxHeight);
      setFlipHeight(Math.max(440, desired));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(face);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [registerMode, registrationStage, registrationMounted]);

  useEffect(() => () => {
    clearTimers();
    cancelAnimations();
    revealPending();
  }, [cancelAnimations, clearTimers, revealPending]);

  const handleRegistrationStage = useCallback((stage: string) => {
    setRegistrationStage(stage);
    setRegisterStageRun((count) => count + 1);
  }, []);

  const openRegistration = () => {
    setRegistrationMounted(true);
    setRegisterMode(true);
    setSantaMood("wink");
    setBubble(t("christmas.sayRegistration"));
  };

  const returnToLogin = () => {
    setRegisterMode(false);
    setSantaMood("hop");
    setBubble(t("christmas.sayLogin"));
  };

  const handleSantaClick = () => {
    const next = santaMood === "cool" ? undefined : "cool";
    setSantaMood(next);
    setBubble(t(next ? "christmas.sayCool" : "christmas.sayWelcome"));
    if (next) burstRef.current(undefined, undefined, 35);
  };

  const handleRootPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (reducedMotion) return;
    const now = performance.now();
    if (now - lastEyeMoveRef.current < 32) return;
    lastEyeMoveRef.current = now;
    const santa = holderRef.current?.querySelector<SVGSVGElement>(`.${styles.santa}`);
    const rect = santa?.getBoundingClientRect();
    if (!rect) return;
    setEyeOffset({
      x: ((event.clientX - (rect.left + rect.width / 2)) / window.innerWidth) * 9,
      y: ((event.clientY - (rect.top + rect.height / 2)) / window.innerHeight) * 5,
    });
  };

  const handleFlipPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (reducedMotion || event.pointerType !== "mouse" || (event.target as HTMLElement).closest("input, select")) return;
    const box = flipRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return;
    setTilt({
      y: `${((event.clientX - box.left) / box.width - 0.5) * 5}deg`,
      x: `${(0.5 - (event.clientY - box.top) / box.height) * 4}deg`,
    });
  };

  const resetTilt = () => setTilt({ x: "0deg", y: "0deg" });
  const submitChristmasLogin = (event: FormEvent<HTMLFormElement>) => {
    setBubble(t("christmas.sayGo"));
    onSubmit(event);
  };

  const BackIcon = direction === "rtl" ? ArrowRight : ArrowLeft;
  const submitLabel = loading ? t("login.submitting") : t("login.submit");

  return (
    <div
      className={cx("root", arriving && "arriving", ready && "ready")}
      dir={direction}
      lang={locale}
      data-christmas-login
      onPointerMove={handleRootPointerMove}
      onPointerLeave={() => setEyeOffset({ x: 0, y: 0 })}
    >
      <div className={styles.sky} aria-hidden="true">
        {stars.map((star, index) => (
          <i
            key={index}
            className={styles.star}
            style={{
              left: star.left,
              top: star.top,
              width: star.size,
              height: star.size,
              "--t": star.duration,
              "--d": star.delay,
            } as React.CSSProperties}
          />
        ))}
        <div className={cx("aurora", "a")} />
        <div className={cx("aurora", "b")} />
        <div className={styles.moon} />
        <svg className={styles.bstar} viewBox="-50 -50 100 100" aria-hidden="true">
          <defs><radialGradient id="christmas-login-star-glow"><stop offset="0" stopColor="#fff7c2" stopOpacity="0.9" /><stop offset="1" stopColor="#fff7c2" stopOpacity="0" /></radialGradient></defs>
          <circle r="48" fill="url(#christmas-login-star-glow)" />
          <path d="M0 -42 L6 -6 L42 0 L6 6 L0 42 L-6 6 L-42 0 L-6 -6Z" fill="#fff7c2" />
          <path d="M0 -42 L6 -6 L42 0 L6 6 L0 42 L-6 6 L-42 0 L-6 -6Z" fill="#fff7c2" transform="rotate(45) scale(0.55)" />
        </svg>
        <i className={styles.shoot} />
        <ChristmasSleigh />
      </div>

      <div className={cx("lights", lightsBeat && "beat")} aria-hidden="true">
        {Array.from({ length: lightsCount }, (_, index) => (
          <i
            key={index}
            style={{
              "--c": CONFETTI_COLORS[index % CONFETTI_COLORS.length],
              "--d": `${-((index % 3) * 0.5)}s`,
            } as React.CSSProperties}
          />
        ))}
      </div>
      <div className={styles.orn} aria-hidden="true" style={{ "--x": "6%", "--len": "70px", "--c": "#ff3b4e", "--d": "-.4s" } as React.CSSProperties} />
      <div className={cx("orn", "inner")} aria-hidden="true" style={{ "--x": "15%", "--len": "130px", "--c": "#ffd23f", "--d": "-1.6s" } as React.CSSProperties} />
      <div className={cx("orn", "inner")} aria-hidden="true" style={{ "--x": "84%", "--len": "110px", "--c": "#1fbf75", "--d": "-2.4s" } as React.CSSProperties} />
      <div className={styles.orn} aria-hidden="true" style={{ "--x": "93%", "--len": "60px", "--c": "#5ac8fa", "--d": "-.9s" } as React.CSSProperties} />
      <ChristmasLandscape />
      <canvas ref={canvasRef} className={styles.fx} aria-hidden="true" />

      <div
        ref={sceneRef}
        className={cx("scene", ...sceneClasses)}
        hidden={!sceneVisible}
        aria-hidden="true"
      >
        <p className={styles.caption} id="caption">{caption}</p>
        <ChristmasArrivalIllustration direction={direction} />
      </div>

      <button
        type="button"
        className={styles.skip}
        hidden={!introRunning}
        onClick={finishIntro}
        aria-label={t("christmas.skip")}
      >
        {t("christmas.skip")}
      </button>

      <ChristmasSoundButton placement="login" />

      <main className={styles.stage} inert={introRunning || arriving}>
        <header className={styles.topbar}>
          <Link href="/" className={styles.homeLink}>
            <BackIcon aria-hidden="true" size={16} />
            <span>{t("common.backHome")}</span>
          </Link>
          <div className={styles.topActions}>
            <ChristmasModeToggle placement="login" />
            <span className={styles.brandBadge}>{t("common.appName")}</span>
          </div>
        </header>

        <header className={styles.hero}>
          <h1 className={cx("wordmark", locale === "ar" && "wm-ar")}>
            {locale === "ar" ? (
              <>
                <span style={{ "--i": 0, "--c": "#ffd23f" } as React.CSSProperties}>عيد</span>
                <span style={{ "--i": 1, "--c": "#ffffff" } as React.CSSProperties}>الميلاد</span>
                <span style={{ "--i": 2, "--c": "#2fe09a" } as React.CSSProperties}>المجيد</span>
              </>
            ) : (
              "Christmas"
            )}
          </h1>
          <p className={styles.tagline}>
            <svg viewBox="0 0 14 18" aria-hidden="true"><path d="M7 1 V17 M1.5 6 H12.5" stroke="#ffd23f" strokeWidth="2.6" strokeLinecap="round" fill="none" /></svg>
            <span>{t("christmas.tagline")}</span>
          </p>
          {countdown ? (
            <div className={styles.count} aria-live="off">
              <p>{countdown.title ?? t("christmas.countdown")}</p>
              {countdown.values ? (
                <div className={styles.tiles}>
                  {countdown.values.map((value, index) => (
                    <div key={countdownUnits[index]}>
                      <b>{value}</b>
                      <small>{countdownUnits[index]}</small>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <div className={styles.stickers}>
            <span style={{ "--c": "#5ae0c0", "--r": "-4deg", "--d": "0s" } as React.CSSProperties}>{t("christmas.stickerOne")}</span>
            <span style={{ "--c": "#ff9fc4", "--r": "3deg", "--d": "-.9s" } as React.CSSProperties}>{t("christmas.stickerTwo")}</span>
            <span style={{ "--c": "#ffd23f", "--r": "-2deg", "--d": "-1.8s" } as React.CSSProperties}>{t("christmas.stickerThree")}</span>
          </div>
        </header>

        <div
          ref={holderRef}
          className={cx("holder", registerMode && "is-register", holderBuild && "build", holderLaunch && "launch")}
        >
          <div className={cx("bubble", bubble && "talk", bubble && "pop")} aria-live="polite" aria-atomic="true">
            {bubble || t("christmas.sayWelcome")}
          </div>
          <button
            type="button"
            className={styles.santaButton}
            onClick={handleSantaClick}
            aria-label={t("christmas.santaGreeting")}
            aria-hidden={introRunning ? true : undefined}
            tabIndex={introRunning ? -1 : 0}
          >
            <ChristmasSanta mood={santaMood} cover={santaCover} eyeOffset={eyeOffset} />
          </button>
          <div className={styles.rod} aria-hidden="true" />
          <div
            ref={flipRef}
            className={styles.flip}
            style={{ height: flipHeight, "--rx": tilt.x, "--ry": tilt.y } as CSSProperties}
            onPointerMove={handleFlipPointerMove}
            onPointerLeave={resetTilt}
            onFocusCapture={resetTilt}
          >
            <div className={styles.turn}>
              <section
                ref={frontFaceRef}
                className={cx("face", "front", error && "shake")}
                aria-labelledby="christmas-login-title"
                aria-hidden={registerMode}
                inert={registerMode}
              >
                <ChurchContextBar context={church} />
                {church.state === "none" ? <ChooseChurchCard /> : null}
                <div className={styles.cross}>
                  <svg viewBox="0 0 14 18" aria-hidden="true"><path d="M7 1 V17 M1.5 6 H12.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" fill="none" /></svg>
                  <span>{t("christmas.brandLine")}</span>
                </div>
                <h2 id="christmas-login-title">{t("login.title")}</h2>
                <p className={styles.lede}>{t("login.subtitle")}</p>
                <form onSubmit={submitChristmasLogin} noValidate>
                  <div className={styles.field} data-christmas-field>
                    <label htmlFor="christmas-login-identifier">{t("login.identifier")}</label>
                    <input
                      id="christmas-login-identifier"
                      className={styles.ltr}
                      type="text"
                      autoComplete="username"
                      inputMode="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={identifier}
                      onChange={(event) => onIdentifierChange(event.target.value)}
                      disabled={loading}
                      aria-invalid={Boolean(error)}
                      onFocus={() => setBubble(t("christmas.sayName"))}
                      required
                    />
                  </div>
                  <div className={styles.field} data-christmas-field>
                    <label htmlFor="christmas-login-password">{t("login.password")}</label>
                    <div className={styles.pw}>
                      <input
                        id="christmas-login-password"
                        className={styles.ltr}
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        value={password}
                        onChange={(event) => onPasswordChange(event.target.value)}
                        disabled={loading}
                        aria-invalid={Boolean(error)}
                        onFocus={() => {
                          setBubble(t(showPassword ? "christmas.sayPasswordVisible" : "christmas.sayPassword"));
                          setSantaCover(!showPassword);
                        }}
                        onBlur={() => setSantaCover(false)}
                        required
                      />
                      <button
                        className={styles.showbtn}
                        type="button"
                        onClick={() => setShowPassword((visible) => !visible)}
                        aria-pressed={showPassword}
                        aria-label={t(showPassword ? "auth.hidePassword" : "auth.showPassword")}
                        disabled={loading}
                      >
                        {t(showPassword ? "christmas.hide" : "christmas.show")}
                      </button>
                    </div>
                  </div>
                  <div className={styles.row} data-christmas-field>
                    <span />
                    <Link href={withChurchParam("/forgot-password", church.slug)} className={styles.linkbtn}>
                      {t("login.forgot")}
                    </Link>
                  </div>
                  {error ? (
                    <p className={cx("status", "err", "loginError")} role="alert" data-christmas-field>
                      {error}
                    </p>
                  ) : null}
                  <div className={styles.btns}>
                    <button className={styles.btn} type="submit" disabled={loading} data-christmas-submit>
                      {submitLabel}
                    </button>
                  </div>
                </form>
                <p className={styles.switch}>
                  <span>{t("login.noAccount")} </span>
                  <button type="button" onClick={openRegistration}>{t("login.createAccount")}</button>
                </p>
                <p className={styles.blessing}>{t("login.blessing")}</p>
              </section>

              <section
                ref={backFaceRef}
                className={cx("face", "back", "registerFace")}
                aria-label={t("register.title")}
                aria-hidden={!registerMode}
                inert={!registerMode}
              >
                <div className={styles.cross}>
                  <svg viewBox="0 0 14 18" aria-hidden="true"><path d="M7 1 V17 M1.5 6 H12.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" fill="none" /></svg>
                  <span>{t("christmas.brandLine")}</span>
                </div>
                <h2>{t("register.title")}</h2>
                <p className={styles.lede}>{t("register.subtitle")}</p>
                {registrationMounted ? (
                  <RegistrationExperience
                    embedded
                    onReturnToLogin={returnToLogin}
                    onAnimationStageChange={handleRegistrationStage}
                  />
                ) : (
                  <div className={styles.registrationPlaceholder} aria-hidden="true" />
                )}
              </section>
            </div>
          </div>
        </div>

        <div className={styles.below}>
          <p className={styles.help}>{t("christmas.help")}</p>
          <div className={styles.lang} role="group" aria-label={locale === "ar" ? "اللغة" : "Language"}>
            <button type="button" onClick={() => setLocale("ar")} aria-pressed={locale === "ar"}>العربية</button>
            <button type="button" onClick={() => setLocale("en")} aria-pressed={locale === "en"}>English</button>
          </div>
        </div>
      </main>
    </div>
  );
}
