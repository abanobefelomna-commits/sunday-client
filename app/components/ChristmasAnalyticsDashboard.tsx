"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Baby,
  CalendarCheck,
  Check,
  Gift,
  HeartHandshake,
  RotateCcw,
  Star,
  TreePine,
  TrendingUp,
} from "lucide-react";
import { Badge, ChristmasKpiDecor, EmptyState } from "./ui";
import type { AnalyticsOverview } from "../lib/api";
import { useI18n } from "../lib/app-i18n";
import {
  DEFAULT_CLASS_GOAL,
  buildClassBulbs,
  countdownToChristmas,
  hasChristmasStar,
  normalizeGoal,
  weeklyRateSeries,
} from "../lib/christmas-insights";

const GOAL_STORAGE_KEY = "ss_christmas_goal_rate";
const PREP_ITEMS = [
  "analytics.xmasPrep1",
  "analytics.xmasPrep2",
  "analytics.xmasPrep3",
  "analytics.xmasPrep4",
  "analytics.xmasPrep5",
] as const;

const BULB_SLOTS = [
  [50, 17],
  [39, 29],
  [61, 29],
  [31, 43],
  [50, 43],
  [69, 43],
  [25, 57],
  [41, 57],
  [59, 57],
  [75, 57],
  [21, 71],
  [36, 71],
  [50, 71],
  [64, 71],
  [79, 71],
] as const;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function CountUpNumber({
  value,
  format,
}: {
  value: number;
  format: (value: number) => string;
}) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (prefersReducedMotion() || !Number.isFinite(value)) return;
    let frame = 0;
    let start: number | null = null;
    const duration = 950;
    const tick = (now: number) => {
      if (start === null) start = now;
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(value * eased);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return <>{format(reduced ? value : display)}</>;
}

function CountdownCard() {
  const { t, number } = useI18n();
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const update = () => setNow(new Date());
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const parts = now ? countdownToChristmas(now) : { days: 0, hours: 0, minutes: 0, seconds: 0 };
  const isChristmasDay = now ? now.getMonth() === 0 && now.getDate() === 7 : false;
  const cells = [
    { value: parts.days, label: t("christmas.day") },
    { value: parts.hours, label: t("christmas.hour") },
    { value: parts.minutes, label: t("christmas.minute") },
    { value: parts.seconds, label: t("christmas.second") },
  ];

  return (
    <div className="xmas-count-card">
      <div className="xmas-count-head">
        <CalendarCheck className="h-5 w-5" aria-hidden="true" />
        <span>{isChristmasDay ? t("analytics.xmasChristmasDay") : t("analytics.xmasCountdown")}</span>
      </div>
      {!isChristmasDay ? (
        <div className="xmas-count-grid" role="timer" aria-live="off">
          {cells.map((cell) => (
            <div key={cell.label} className="xmas-count-cell">
              <strong>{number(cell.value)}</strong>
              <span>{cell.label}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="xmas-count-day">🎄 🎁 ✨</div>
      )}
    </div>
  );
}

function LightsTree({
  overview,
  goal,
}: {
  overview: AnalyticsOverview;
  goal: number;
}) {
  const { t, percent } = useI18n();
  const bulbs = useMemo(
    () => buildClassBulbs(overview.classes.map((item) => ({ id: item.id, name: item.name, rate: item.rate })), goal),
    [overview.classes, goal],
  );
  const overall = overview.totals.attendanceRate;
  const starLit = hasChristmasStar(overall, goal);
  const rateLabel =
    overall === null || overall === undefined
      ? t("analytics.xmasNoRate")
      : percent(overall);

  return (
    <section className="surface surface-pad xmas-dash-card" aria-label={t("analytics.xmasTreeTitle")}>
      <div className="surface-head">
        <div>
          <h2>
            <TreePine className="inline h-5 w-5" aria-hidden="true" /> {t("analytics.xmasTreeTitle")}
          </h2>
          <p>{t("analytics.xmasTreeHint")}</p>
        </div>
        <Badge tone={starLit ? "ok" : "muted"}>
          {t("analytics.xmasOverall", { rate: rateLabel })}
        </Badge>
      </div>

      {bulbs.length === 0 ? (
        <EmptyState
          icon={<TreePine className="h-5 w-5" />}
          title={t("analytics.xmasTreeEmpty")}
          description={t("analytics.xmasTreeEmptyBody")}
        />
      ) : (
        <>
          <div className="xmas-tree-wrap" role="group" aria-label={t("analytics.xmasTreeAria")}>
            <svg
              className="xmas-tree-svg"
              viewBox="0 0 320 340"
              role="img"
              aria-label={t("analytics.xmasTreeAria")}
            >
              <defs>
                <linearGradient id="xmas-tree-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2fbf71" />
                  <stop offset="100%" stopColor="#0f7a45" />
                </linearGradient>
              </defs>
              <path
                d="M160 58 L232 158 L88 158 Z"
                fill="url(#xmas-tree-grad)"
                stroke="#1a0f2e"
                strokeWidth="5"
                strokeLinejoin="round"
              />
              <path
                d="M160 128 L252 232 L68 232 Z"
                fill="url(#xmas-tree-grad)"
                stroke="#1a0f2e"
                strokeWidth="5"
                strokeLinejoin="round"
              />
              <path
                d="M160 196 L272 302 L48 302 Z"
                fill="url(#xmas-tree-grad)"
                stroke="#1a0f2e"
                strokeWidth="5"
                strokeLinejoin="round"
              />
              <rect x="142" y="302" width="36" height="30" rx="6" fill="#a35a2a" stroke="#1a0f2e" strokeWidth="5" />
              <polygon
                className={starLit ? "xmas-tree-star is-lit" : "xmas-tree-star"}
                points="160,10 171,38 201,40 178,59 185,88 160,72 135,88 142,59 119,40 149,38"
                fill={starLit ? "#ffd23f" : "#d9d0be"}
                stroke="#1a0f2e"
                strokeWidth="4"
                strokeLinejoin="round"
              />
            </svg>

            {bulbs.slice(0, BULB_SLOTS.length).map((bulb, index) => {
              const [x, y] = BULB_SLOTS[index];
              const rateLabelForBulb =
                bulb.rate === null || bulb.rate === undefined
                  ? t("analytics.xmasNoRate")
                  : percent(bulb.rate);
              return (
                <Link
                  key={bulb.id}
                  href={`/classes/${bulb.id}`}
                  className="xmas-tree-bulb"
                  style={{ left: `${x}%`, top: `${y}%` }}
                  aria-label={t("analytics.xmasBulbAria", { name: bulb.name, rate: rateLabelForBulb })}
                  title={`${bulb.name} — ${rateLabelForBulb}`}
                >
                  <span
                    className="xmas-tree-bulb-dot"
                    style={{ background: bulb.color, boxShadow: `0 0 0 3px #1a0f2e, 0 0 14px ${bulb.color}` }}
                  />
                </Link>
              );
            })}
          </div>

          <p className="xmas-tree-star-note">
            <Star className="inline h-4 w-4" aria-hidden="true" />{" "}
            {starLit ? t("analytics.xmasStarOn") : t("analytics.xmasStarOff")}
          </p>

          <ul className="xmas-tree-legend">
            {bulbs.map((bulb) => (
              <li key={bulb.id}>
                <Link href={`/classes/${bulb.id}`}>
                  <span className="xmas-tree-legend-dot" style={{ background: bulb.color }} aria-hidden="true" />
                  <span>{bulb.name}</span>
                  <b>
                    {bulb.rate === null || bulb.rate === undefined
                      ? t("analytics.xmasNoRate")
                      : percent(bulb.rate)}
                  </b>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function SleighProgress({
  overview,
  goal,
}: {
  overview: AnalyticsOverview;
  goal: number;
}) {
  const { t, percent, number } = useI18n();
  const rate = overview.totals.attendanceRate;
  const current = rate ?? 0;
  const reached = rate !== null && rate !== undefined && rate >= goal;
  const progress = Math.max(0, Math.min(100, (current / goal) * 100));
  const weeks = overview.weekly.length;

  return (
    <section className="surface surface-pad xmas-dash-card" aria-label={t("analytics.xmasSleighTitle")}>
      <div className="surface-head">
        <div>
          <h2>🛷 {t("analytics.xmasSleighTitle")}</h2>
          <p>{t("analytics.xmasSleighHint", { goal: number(goal) })}</p>
        </div>
        <Badge tone={reached ? "ok" : "warn"}>
          {t("analytics.xmasWeeksCount", { count: number(weeks) })}
        </Badge>
      </div>

      <div
        className="xmas-sleigh-track"
        dir="ltr"
        role="img"
        aria-label={
          reached
            ? t("analytics.xmasSleighReached")
            : t("analytics.xmasSleighProgress", {
                current: rate === null || rate === undefined ? t("analytics.xmasNoRate") : percent(rate),
                goal: `${number(goal)}%`,
              })
        }
      >
        <span className="xmas-sleigh-goal" aria-hidden="true">
          🎯 {number(goal)}%
        </span>
        <div className="xmas-sleigh-rail" aria-hidden="true">
          <span className="xmas-sleigh-fill" style={{ width: `${progress}%` }} />
        </div>
        <span
          className="xmas-sleigh-marker"
          style={{ left: `calc(22px + (100% - 44px) * ${progress / 100})` }}
          aria-hidden="true"
        >
          🎅🛷
        </span>
      </div>

      <p className="xmas-sleigh-status">
        {reached
          ? t("analytics.xmasSleighReached")
          : t("analytics.xmasSleighProgress", {
              current: rate === null || rate === undefined ? t("analytics.xmasNoRate") : percent(rate),
              goal: `${number(goal)}%`,
            })}
      </p>
    </section>
  );
}

function PrepChecklist() {
  const { t, number } = useI18n();
  const [checked, setChecked] = useState<boolean[]>(() => PREP_ITEMS.map(() => false));
  const [storageKey, setStorageKey] = useState<string | null>(null);

  useEffect(() => {
    let key = "ss_christmas_prep_v1:local";
    try {
      const raw = window.localStorage.getItem("ss_user");
      const user = raw ? (JSON.parse(raw) as { church?: { id?: string } }) : null;
      if (user?.church?.id) key = `ss_christmas_prep_v1:${user.church.id}`;
      const saved = window.localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved) as unknown;
        if (Array.isArray(parsed)) {
          const next = PREP_ITEMS.map((_, index) => Boolean(parsed[index]));
          queueMicrotask(() => setChecked(next));
        }
      }
    } catch {
      // storage may be unavailable; keep in-memory state
    }
    queueMicrotask(() => setStorageKey(key));
  }, []);

  const persist = (next: boolean[]) => {
    setChecked(next);
    if (!storageKey) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const done = checked.filter(Boolean).length;
  const progress = Math.round((done / PREP_ITEMS.length) * 100);

  return (
    <section className="surface surface-pad xmas-dash-card" aria-label={t("analytics.xmasPrepTitle")}>
      <div className="surface-head">
        <div>
          <h2>
            <Gift className="inline h-5 w-5" aria-hidden="true" /> {t("analytics.xmasPrepTitle")}
          </h2>
          <p>{t("analytics.xmasPrepHint")}</p>
        </div>
        <Badge tone={done === PREP_ITEMS.length ? "ok" : "muted"}>
          {t("analytics.xmasPrepProgress", { done: number(done), total: number(PREP_ITEMS.length) })}
        </Badge>
      </div>

      <div className="xmas-candy-progress" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>

      <ul className="xmas-prep-list">
        {PREP_ITEMS.map((key, index) => (
          <li key={key}>
            <label>
              <input
                type="checkbox"
                checked={checked[index]}
                onChange={(event) => {
                  const next = [...checked];
                  next[index] = event.target.checked;
                  persist(next);
                }}
              />
              <span className="xmas-prep-box" aria-hidden="true">
                {checked[index] ? <Check className="h-4 w-4" /> : null}
              </span>
              <span>{t(key)}</span>
            </label>
          </li>
        ))}
      </ul>

      <button
        type="button"
        className="btn ghost sm"
        onClick={() => persist(PREP_ITEMS.map(() => false))}
        disabled={done === 0}
      >
        <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t("analytics.xmasPrepReset")}
      </button>
    </section>
  );
}

function HarvestTiles({ overview }: { overview: AnalyticsOverview }) {
  const { t, number, percent } = useI18n();
  const totals = overview.totals;
  const rate = totals.attendanceRate;

  const tiles = [
    {
      label: t("analytics.xmasHarvestRate"),
      value: rate ?? 0,
      format: (v: number) => (rate === null || rate === undefined ? "—" : percent(v)),
      icon: <TrendingUp className="h-4 w-4" />,
      color: "#7cd4ff",
    },
    {
      label: t("analytics.xmasHarvestRecords"),
      value: totals.recordedRecords,
      format: (v: number) => number(Math.round(v)),
      icon: <CalendarCheck className="h-4 w-4" />,
      color: "#8ff0bd",
    },
    {
      label: t("analytics.xmasHarvestChildren"),
      value: totals.students,
      format: (v: number) => number(Math.round(v)),
      icon: <Baby className="h-4 w-4" />,
      color: "#ffd23f",
    },
    {
      label: t("analytics.xmasHarvestFollowUps"),
      value: overview.followUps.workload,
      format: (v: number) => number(Math.round(v)),
      icon: <HeartHandshake className="h-4 w-4" />,
      color: "#ff9ec4",
    },
  ];

  return (
    <section aria-label={t("analytics.xmasHarvestTitle")}>
      <div className="surface-head xmas-dash-head">
        <div>
          <h2>{t("analytics.xmasHarvestTitle")}</h2>
          <p>{t("analytics.xmasHarvestHint")}</p>
        </div>
      </div>
      <div className="kpi-grid xmas-harvest-grid">
        {tiles.map((tile) => (
          <article
            key={tile.label}
            className="kpi xmas-harvest-tile"
            style={{ ["--tile-color" as string]: tile.color }}
          >
            <ChristmasKpiDecor />
            <div className="kpi-top">
              <span>{tile.label}</span>
              <span className="kpi-icon" aria-hidden="true">
                {tile.icon}
              </span>
            </div>
            <strong>
              <CountUpNumber value={tile.value} format={tile.format} />
            </strong>
          </article>
        ))}
      </div>
    </section>
  );
}

function AttendanceChart({
  overview,
  goal,
}: {
  overview: AnalyticsOverview;
  goal: number;
}) {
  const { t, percent, tag } = useI18n();
  const points = useMemo(() => weeklyRateSeries(overview.weekly, 8), [overview.weekly]);
  const validPoints = points.filter((point) => point.rate !== null) as Array<{
    bucket: string;
    rate: number;
  }>;

  const shortDate = useMemo(
    () =>
      new Intl.DateTimeFormat(tag, {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }),
    [tag],
  );

  if (validPoints.length < 2) {
    return (
      <section className="surface surface-pad xmas-dash-card" aria-label={t("analytics.xmasChartTitle")}>
        <div className="surface-head">
          <div>
            <h2>{t("analytics.xmasChartTitle")}</h2>
            <p>{t("analytics.xmasChartHint")}</p>
          </div>
        </div>
        <EmptyState
          title={t("analytics.xmasChartEmpty")}
          description={t("analytics.xmasChartEmptyBody")}
        />
      </section>
    );
  }

  const width = 640;
  const height = 240;
  const padX = 46;
  const padTop = 26;
  const padBottom = 44;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const xFor = (index: number) =>
    padX + (validPoints.length <= 1 ? innerW / 2 : (index * innerW) / (validPoints.length - 1));
  const yFor = (rate: number) => padTop + (1 - Math.max(0, Math.min(100, rate)) / 100) * innerH;
  const polyline = validPoints
    .map((point, index) => `${xFor(index).toFixed(1)},${yFor(point.rate).toFixed(1)}`)
    .join(" ");
  const areaPath = [
    `M ${xFor(0).toFixed(1)} ${(padTop + innerH).toFixed(1)}`,
    ...validPoints.map((point, index) => `L ${xFor(index).toFixed(1)} ${yFor(point.rate).toFixed(1)}`),
    `L ${xFor(validPoints.length - 1).toFixed(1)} ${(padTop + innerH).toFixed(1)}`,
    "Z",
  ].join(" ");
  const goalY = yFor(goal);

  return (
    <section className="surface surface-pad xmas-dash-card" aria-label={t("analytics.xmasChartTitle")}>
      <div className="surface-head">
        <div>
          <h2>{t("analytics.xmasChartTitle")}</h2>
          <p>{t("analytics.xmasChartHint")}</p>
        </div>
      </div>

      <div className="xmas-chart-scroll">
        <svg
          className="xmas-line-chart"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={t("analytics.xmasChartAria")}
        >
          {[0, 25, 50, 75, 100].map((tick) => {
            const y = yFor(tick);
            return (
              <g key={tick}>
                <line
                  x1={padX}
                  x2={width - padX}
                  y1={y}
                  y2={y}
                  stroke="rgba(26, 15, 46, 0.14)"
                  strokeWidth="2"
                  strokeDasharray={tick === 0 ? undefined : "5 6"}
                />
                <text x={padX - 10} y={y + 4} textAnchor="end" fontSize="12" fill="#5d5273">
                  {tick}%
                </text>
              </g>
            );
          })}

          <line
            x1={padX}
            x2={width - padX}
            y1={goalY}
            y2={goalY}
            stroke="#1fbf75"
            strokeWidth="2.5"
            strokeDasharray="8 6"
          />
          <text x={width - padX} y={goalY - 7} textAnchor="end" fontSize="12" fontWeight="800" fill="#0f7a45">
            {t("analytics.xmasGoalLabel")} {goal}%
          </text>

          <path d={areaPath} fill="rgba(255, 59, 78, 0.14)" />
          <polyline
            points={polyline}
            fill="none"
            stroke="#ff3b4e"
            strokeWidth="4.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {validPoints.map((point, index) => {
            const x = xFor(index);
            const y = yFor(point.rate);
            return (
              <g key={point.bucket}>
                <circle cx={x} cy={y} r="7" fill="#ffd23f" stroke="#1a0f2e" strokeWidth="3" />
                <text x={x} y={y - 14} textAnchor="middle" fontSize="12" fontWeight="800" fill="#1a0f2e">
                  {percent(point.rate)}
                </text>
                <text x={x} y={height - 14} textAnchor="middle" fontSize="11" fill="#5d5273">
                  {shortDate.format(new Date(`${point.bucket.length <= 10 ? `${point.bucket}T00:00:00Z` : point.bucket}`))}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

export default function ChristmasAnalyticsDashboard({
  overview,
}: {
  overview: AnalyticsOverview;
}) {
  const { t } = useI18n();
  const [goal, setGoal] = useState(DEFAULT_CLASS_GOAL);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(GOAL_STORAGE_KEY);
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) queueMicrotask(() => setGoal(normalizeGoal(parsed)));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const updateGoal = (raw: number) => {
    const next = normalizeGoal(raw);
    setGoal(next);
    try {
      window.localStorage.setItem(GOAL_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div className="xmas-dashboard stack">
      <div className="xmas-dash-hero">
        <div>
          <span className="eyebrow">✨ {t("analytics.xmasEyebrow")}</span>
          <h2>{t("analytics.xmasTitle")}</h2>
          <p>{t("analytics.xmasSubtitle")}</p>
        </div>
        <label className="xmas-goal-field">
          <span>{t("analytics.xmasGoalLabel")}</span>
          <span className="xmas-goal-control">
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              value={goal}
              onChange={(event) => updateGoal(Number(event.target.value))}
              aria-label={t("analytics.xmasGoalLabel")}
            />
            <input
              type="number"
              min={1}
              max={100}
              value={goal}
              onChange={(event) => updateGoal(Number(event.target.value))}
              aria-label={t("analytics.xmasGoalLabel")}
            />
            <b>%</b>
          </span>
          <small>{t("analytics.xmasGoalHint")}</small>
        </label>
      </div>

      <div className="xmas-dash-two">
        <CountdownCard />
        <SleighProgress overview={overview} goal={goal} />
      </div>

      <div className="xmas-dash-two">
        <LightsTree overview={overview} goal={goal} />
        <PrepChecklist />
      </div>

      <HarvestTiles overview={overview} />
      <AttendanceChart overview={overview} goal={goal} />
    </div>
  );
}
