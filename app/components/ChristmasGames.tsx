"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Compass,
  LayoutGrid,
  ListOrdered,
  RotateCcw,
  Shuffle,
  Sparkles,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import {
  GAME_CONTENT_DISCLAIMER,
  MEMORY_PAIRS,
  QUIZ_QUESTIONS,
  SCRAMBLED_WORDS,
  STORY_EVENTS,
  WHEEL_LABELS,
  type StoryEvent,
} from "../lib/christmas-games-data";
import { isGameMuted, playGameSound, setGameMuted } from "../lib/game-sound";
import { useI18n, type AppMessageKey } from "../lib/app-i18n";

type GameId = "memory" | "quiz" | "story" | "wheel" | "scramble";

const GAME_TABS: Array<{
  id: GameId;
  titleKey: AppMessageKey;
  descKey: AppMessageKey;
  icon: typeof Sparkles;
}> = [
  { id: "memory", titleKey: "activities.gameMemory", descKey: "activities.gameMemoryDesc", icon: LayoutGrid },
  { id: "quiz", titleKey: "activities.gameQuiz", descKey: "activities.gameQuizDesc", icon: Sparkles },
  { id: "story", titleKey: "activities.gameStory", descKey: "activities.gameStoryDesc", icon: BookOpen },
  { id: "wheel", titleKey: "activities.gameWheel", descKey: "activities.gameWheelDesc", icon: Compass },
  { id: "scramble", titleKey: "activities.gameScramble", descKey: "activities.gameScrambleDesc", icon: Shuffle },
];

const STORY_CORRECT_ORDER = [...STORY_EVENTS].sort((a, b) => a.order - b.order);

function shuffleWithSeed<T>(items: T[], seed: number): T[] {
  const result = items.slice();
  let state = seed >>> 0;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function shuffleRandom<T>(items: T[]): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function shuffleStory(randomize: boolean): StoryEvent[] {
  let result = randomize
    ? shuffleRandom(STORY_EVENTS)
    : shuffleWithSeed(STORY_EVENTS, 20260107);
  if (result.every((event, index) => event.id === STORY_CORRECT_ORDER[index]?.id)) {
    result = result.slice().reverse();
  }
  return result;
}

/* ------------------------------- Memory game ------------------------------- */

interface MemoryCardItem {
  cardKey: string;
  pairId: string;
  symbol: string;
  label: string;
}

function buildMemoryDeck(randomize: boolean): MemoryCardItem[] {
  const cards: MemoryCardItem[] = MEMORY_PAIRS.flatMap((pair) => [
    { cardKey: `${pair.id}-a`, pairId: pair.id, symbol: pair.symbol, label: pair.label },
    { cardKey: `${pair.id}-b`, pairId: pair.id, symbol: pair.symbol, label: pair.label },
  ]);
  return randomize ? shuffleRandom(cards) : shuffleWithSeed(cards, 20261225);
}

function MemoryGame() {
  const { t, number } = useI18n();
  const [cards, setCards] = useState(() => buildMemoryDeck(false));
  const [flipped, setFlipped] = useState<number[]>([]);
  const [matched, setMatched] = useState<string[]>([]);
  const [moves, setMoves] = useState(0);
  const [lock, setLock] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const restart = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setCards(buildMemoryDeck(true));
    setFlipped([]);
    setMatched([]);
    setMoves(0);
    setLock(false);
    playGameSound("click");
  };

  const handleCardClick = (index: number) => {
    const card = cards[index];
    if (!card || lock || matched.includes(card.pairId)) return;
    if (flipped.includes(index) || flipped.length >= 2) return;
    if (flipped.length === 0) {
      playGameSound("flip");
      setFlipped([index]);
      return;
    }
    const first = cards[flipped[0]];
    playGameSound("flip");
    setMoves((value) => value + 1);
    if (first.pairId === card.pairId) {
      const nextMatched = [...matched, card.pairId];
      setMatched(nextMatched);
      setFlipped([]);
      if (nextMatched.length === MEMORY_PAIRS.length) playGameSound("win");
      else playGameSound("match");
      return;
    }
    setFlipped([flipped[0], index]);
    setLock(true);
    playGameSound("wrong");
    timerRef.current = window.setTimeout(() => {
      setFlipped([]);
      setLock(false);
      timerRef.current = null;
    }, 900);
  };

  const won = matched.length === MEMORY_PAIRS.length;

  return (
    <div className="games-board">
      <div className="games-status-row">
        <span className="games-pill">{t("activities.memoryMoves", { count: number(moves) })}</span>
        <span className="games-pill games-pill--ok">
          {t("activities.memoryFound", {
            found: number(matched.length),
            total: number(MEMORY_PAIRS.length),
          })}
        </span>
        <button type="button" className="games-restart-btn" onClick={restart}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t("activities.gameRestart")}
        </button>
      </div>

      <div className="games-memory-grid">
        {cards.map((card, index) => {
          const isMatched = matched.includes(card.pairId);
          const revealed = isMatched || flipped.includes(index);
          return (
            <button
              key={card.cardKey}
              type="button"
              className={`games-memory-card${revealed ? " is-revealed" : ""}${
                isMatched ? " is-matched" : ""
              }`}
              onClick={() => handleCardClick(index)}
              disabled={lock || isMatched}
              aria-label={
                revealed
                  ? t("activities.memoryCardAria", { label: card.label })
                  : t("activities.memoryCardHidden")
              }
            >
              {revealed ? (
                <>
                  <span className="games-memory-symbol" aria-hidden="true">
                    {card.symbol}
                  </span>
                  <span className="games-memory-label">{card.label}</span>
                </>
              ) : (
                <span className="games-memory-back" aria-hidden="true">
                  ★
                </span>
              )}
            </button>
          );
        })}
      </div>

      {won ? (
        <p className="games-win" role="status">
          <Sparkles className="h-4 w-4" aria-hidden="true" /> {t("activities.memoryWin")}
        </p>
      ) : null}
    </div>
  );
}

/* ---------------------------------- Quiz ---------------------------------- */

function QuizGame() {
  const { t, number } = useI18n();
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const question = QUIZ_QUESTIONS[index];

  const restart = () => {
    setIndex(0);
    setSelected(null);
    setScore(0);
    setFinished(false);
    playGameSound("click");
  };

  if (finished) {
    return (
      <div className="games-board">
        <div className="games-result-card" role="status">
          <Sparkles className="h-7 w-7" aria-hidden="true" />
          <p>{t("activities.quizResult", { score: number(score), total: number(QUIZ_QUESTIONS.length) })}</p>
          <button type="button" className="games-primary-btn" onClick={restart}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t("activities.quizAgain")}
          </button>
        </div>
      </div>
    );
  }

  if (!question) return null;
  const isCorrect = selected === question.correctIndex;
  const isLast = index === QUIZ_QUESTIONS.length - 1;

  return (
    <div className="games-board">
      <div className="games-status-row">
        <span className="games-pill">
          {t("activities.quizQuestion", {
            current: number(index + 1),
            total: number(QUIZ_QUESTIONS.length),
          })}
        </span>
        <button type="button" className="games-restart-btn" onClick={restart}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t("activities.gameRestart")}
        </button>
      </div>

      <h3 className="games-question">{question.question}</h3>

      <div className="games-quiz-options">
        {question.options.map((option, optionIndex) => {
          const showCorrect = selected !== null && optionIndex === question.correctIndex;
          const showWrong = selected !== null && optionIndex === selected && !showCorrect;
          return (
            <button
              key={`${question.id}-${option}`}
              type="button"
              className={`games-quiz-option${showCorrect ? " is-correct" : ""}${
                showWrong ? " is-wrong" : ""
              }`}
              disabled={selected !== null}
              onClick={() => {
                if (selected !== null) return;
                setSelected(optionIndex);
                if (optionIndex === question.correctIndex) {
                  setScore((value) => value + 1);
                  playGameSound("match");
                } else {
                  playGameSound("wrong");
                }
              }}
            >
              <span>{option}</span>
              {showCorrect ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : null}
              {showWrong ? <XCircle className="h-5 w-5" aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>

      {selected !== null ? (
        <div className="games-feedback" role="status" aria-live="polite">
          <p className={isCorrect ? "games-win" : "games-lose"}>
            {isCorrect
              ? t("activities.quizCorrect")
              : t("activities.quizWrong", { answer: question.options[question.correctIndex] })}
          </p>
          <p className="games-muted">{t("activities.quizReference", { reference: question.reference })}</p>
        </div>
      ) : null}

      <div className="games-actions-row">
        <button
          type="button"
          className="games-primary-btn"
          disabled={selected === null}
          onClick={() => {
            if (selected === null) return;
            if (isLast) {
              setFinished(true);
              playGameSound("win");
            } else {
              setIndex((value) => value + 1);
              setSelected(null);
              playGameSound("click");
            }
          }}
        >
          {isLast ? t("activities.quizFinish") : t("activities.quizNext")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------ Story ordering ------------------------------ */

function StoryGame() {
  const { t, number } = useI18n();
  const [pool, setPool] = useState(() => shuffleStory(false));
  const [picked, setPicked] = useState<string[]>([]);
  const [checked, setChecked] = useState(false);
  const eventById = useMemo(() => new Map(STORY_EVENTS.map((event) => [event.id, event])), []);
  const isCorrect =
    checked &&
    picked.length === STORY_CORRECT_ORDER.length &&
    picked.every((id, position) => id === STORY_CORRECT_ORDER[position]?.id);

  const restart = () => {
    setPool(shuffleStory(true));
    setPicked([]);
    setChecked(false);
    playGameSound("click");
  };

  const pick = (id: string) => {
    if (checked || picked.includes(id)) return;
    setPicked((current) => [...current, id]);
    playGameSound("click");
  };

  const remove = (id: string) => {
    if (checked) return;
    setPicked((current) => current.filter((value) => value !== id));
    playGameSound("flip");
  };

  const check = () => {
    if (picked.length !== STORY_CORRECT_ORDER.length) return;
    setChecked(true);
    const ok = picked.every((id, position) => id === STORY_CORRECT_ORDER[position]?.id);
    playGameSound(ok ? "win" : "wrong");
  };

  const remaining = pool.filter((event) => !picked.includes(event.id));

  return (
    <div className="games-board">
      <div className="games-status-row">
        <span className="games-pill">
          {t("activities.memoryFound", {
            found: number(picked.length),
            total: number(STORY_CORRECT_ORDER.length),
          })}
        </span>
        <button type="button" className="games-restart-btn" onClick={restart}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t("activities.gameRestart")}
        </button>
      </div>
      <p className="games-muted">{t("activities.storyHint")}</p>

      <div className="games-story-columns">
        <div className="games-story-panel">
          <h3 className="games-subtitle">{t("activities.storySelected")}</h3>
          {picked.length === 0 ? (
            <p className="games-muted">{t("activities.storyEmpty")}</p>
          ) : (
            <ol className="games-story-picked">
              {picked.map((id, position) => {
                const event = eventById.get(id);
                if (!event) return null;
                const positionCorrect = checked && STORY_CORRECT_ORDER[position]?.id === id;
                const positionWrong = checked && !positionCorrect;
                return (
                  <li
                    key={id}
                    className={`games-story-item${positionCorrect ? " is-correct" : ""}${
                      positionWrong ? " is-wrong" : ""
                    }`}
                  >
                    <span className="games-story-number" aria-hidden="true">
                      {number(position + 1)}
                    </span>
                    <span className="games-story-text">{event.text}</span>
                    {checked ? (
                      positionCorrect ? (
                        <CheckCircle2 className="h-4 w-4 flex-none" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-4 w-4 flex-none" aria-hidden="true" />
                      )
                    ) : (
                      <button
                        type="button"
                        className="games-icon-btn"
                        onClick={() => remove(id)}
                        aria-label={t("activities.storyRemoveAria", { text: event.text })}
                      >
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          <div className="games-actions-row">
            <button
              type="button"
              className="games-primary-btn"
              disabled={picked.length !== STORY_CORRECT_ORDER.length || checked}
              onClick={check}
            >
              {t("activities.storyCheck")}
            </button>
          </div>
        </div>

        <div className="games-story-panel">
          <h3 className="games-subtitle">{t("activities.storyAvailable")}</h3>
          <div className="games-story-pool">
            {remaining.map((event) => (
              <button
                key={event.id}
                type="button"
                className="games-story-option"
                disabled={checked}
                onClick={() => pick(event.id)}
                aria-label={t("activities.storyPickAria", { text: event.text })}
              >
                {event.text}
              </button>
            ))}
            {remaining.length === 0 ? <p className="games-muted">{t("activities.storyEmpty")}</p> : null}
          </div>
        </div>
      </div>

      {checked ? (
        <div className="games-feedback" role="status" aria-live="polite">
          {isCorrect ? (
            <p className="games-win">{t("activities.storyCorrect")}</p>
          ) : (
            <>
              <p className="games-lose">{t("activities.storyWrong")}</p>
              <h3 className="games-subtitle">{t("activities.storyCorrectOrder")}</h3>
              <ol className="games-story-correct">
                {STORY_CORRECT_ORDER.map((event, position) => (
                  <li key={event.id}>
                    <span className="games-story-number" aria-hidden="true">
                      {number(position + 1)}
                    </span>
                    <span className="games-story-text">{event.text}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------------------------- Wheel ---------------------------------- */

const WHEEL_COLORS = ["#ff3b4e", "#0f7a52", "#ffd23f", "#7c5cd6", "#e07b39", "#1f7a8c"];
const WHEEL_SEGMENT = 360 / Math.max(1, WHEEL_LABELS.length);

function WheelGame() {
  const { t } = useI18n();
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [resultIndex, setResultIndex] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const spin = () => {
    if (spinning || WHEEL_LABELS.length === 0) return;
    const chosen = Math.floor(Math.random() * WHEEL_LABELS.length);
    const centerAngle = chosen * WHEEL_SEGMENT + WHEEL_SEGMENT / 2;
    const currentMod = ((rotation % 360) + 360) % 360;
    const desired = (360 - centerAngle) % 360;
    let delta = desired - currentMod;
    if (delta < 0) delta += 360;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const nextRotation = rotation + (reduce ? 0 : 360 * 5) + delta;

    playGameSound("click");
    setResultIndex(null);
    setRotation(nextRotation);
    if (reduce) {
      setSpinning(false);
      setResultIndex(chosen);
      playGameSound("win");
      return;
    }
    setSpinning(true);
    timerRef.current = window.setTimeout(() => {
      setSpinning(false);
      setResultIndex(chosen);
      timerRef.current = null;
      playGameSound("win");
    }, 2900);
  };

  const background = WHEEL_LABELS.length
    ? `conic-gradient(from 0deg, ${WHEEL_LABELS.map((_, index) => {
        const start = index * WHEEL_SEGMENT;
        const end = (index + 1) * WHEEL_SEGMENT;
        return `${WHEEL_COLORS[index % WHEEL_COLORS.length]} ${start}deg ${end}deg`;
      }).join(", ")})`
    : "#7c5cd6";

  return (
    <div className="games-board">
      <div className="games-wheel-stage">
        <div className="games-wheel-wrap">
          <span className="games-wheel-pointer" aria-hidden="true" />
          <div
            className={`games-wheel-disc${spinning ? " is-spinning" : ""}`}
            style={{ background, transform: `rotate(${rotation}deg)` }}
            aria-hidden="true"
          >
            {WHEEL_LABELS.map((label, index) => (
              <span
                key={`${index}-${label}`}
                className="games-wheel-label"
                style={{ transform: `rotate(${index * WHEEL_SEGMENT + WHEEL_SEGMENT / 2}deg)` }}
              >
                <span>{label}</span>
              </span>
            ))}
          </div>
          <span className="games-wheel-hub" aria-hidden="true">
            ★
          </span>
        </div>
      </div>

      <div className="games-actions-row games-actions-row--center">
        <button type="button" className="games-primary-btn" onClick={spin} disabled={spinning}>
          <Compass className="h-4 w-4" aria-hidden="true" />
          {spinning ? t("activities.wheelSpinning") : t("activities.wheelSpin")}
        </button>
      </div>

      <p className="games-wheel-result" role="status" aria-live="polite">
        {resultIndex !== null
          ? t("activities.wheelResult", { label: WHEEL_LABELS[resultIndex] })
          : spinning
            ? t("activities.wheelSpinning")
            : t("activities.wheelHint")}
      </p>
    </div>
  );
}

/* ------------------------------- Scramble ------------------------------- */

function scrambleIndices(count: number, randomize: boolean): number[] {
  const base = Array.from({ length: count }, (_, index) => index);
  if (count <= 1) return base;
  if (!randomize) {
    const rotated = base.map((_, index) => base[(index + 2) % count]);
    if (rotated.every((value, index) => value === index)) return base.slice().reverse();
    return rotated;
  }
  let result = shuffleRandom(base);
  if (result.every((value, index) => value === index)) result = result.slice().reverse();
  return result;
}

function ScrambleGame() {
  const { t, number } = useI18n();
  const [wordIndex, setWordIndex] = useState(0);
  const [order, setOrder] = useState(() =>
    scrambleIndices(Array.from(SCRAMBLED_WORDS[0]?.word ?? "").length, false),
  );
  const [answerIds, setAnswerIds] = useState<number[]>([]);
  const [status, setStatus] = useState<"playing" | "correct" | "wrong">("playing");
  const [done, setDone] = useState(false);

  const current = SCRAMBLED_WORDS[wordIndex];
  const letters = useMemo(() => Array.from(current?.word ?? ""), [current]);
  const usedIds = useMemo(() => new Set(answerIds), [answerIds]);

  const restart = () => {
    const firstWord = SCRAMBLED_WORDS[0];
    setWordIndex(0);
    setOrder(scrambleIndices(Array.from(firstWord?.word ?? "").length, true));
    setAnswerIds([]);
    setStatus("playing");
    setDone(false);
    playGameSound("click");
  };

  if (done) {
    return (
      <div className="games-board">
        <div className="games-result-card" role="status">
          <Sparkles className="h-7 w-7" aria-hidden="true" />
          <p>{t("activities.scrambleDone")}</p>
          <button type="button" className="games-primary-btn" onClick={restart}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t("activities.gameRestart")}
          </button>
        </div>
      </div>
    );
  }

  if (!current) return null;

  const check = () => {
    if (answerIds.length !== letters.length || status === "correct") return;
    const attempt = answerIds.map((id) => letters[id]).join("");
    if (attempt === current.word) {
      setStatus("correct");
      playGameSound("win");
    } else {
      setStatus("wrong");
      playGameSound("wrong");
    }
  };

  const nextWord = () => {
    if (status !== "correct") return;
    const nextIndex = wordIndex + 1;
    if (nextIndex >= SCRAMBLED_WORDS.length) {
      setDone(true);
      playGameSound("win");
      return;
    }
    const nextLetters = Array.from(SCRAMBLED_WORDS[nextIndex].word);
    setWordIndex(nextIndex);
    setOrder(scrambleIndices(nextLetters.length, true));
    setAnswerIds([]);
    setStatus("playing");
    playGameSound("click");
  };

  const clearAnswer = () => {
    if (answerIds.length === 0 || status === "correct") return;
    setAnswerIds([]);
    if (status === "wrong") setStatus("playing");
    playGameSound("click");
  };

  return (
    <div className="games-board">
      <div className="games-status-row">
        <span className="games-pill" dir="ltr">
          {number(wordIndex + 1)} / {number(SCRAMBLED_WORDS.length)}
        </span>
        <button type="button" className="games-restart-btn" onClick={restart}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t("activities.gameRestart")}
        </button>
      </div>

      <p className="games-clue">{t("activities.scrambleClue", { clue: current.clue })}</p>

      <div className="games-scramble-section">
        <h3 className="games-subtitle">{t("activities.scrambleAnswer")}</h3>
        <div className="games-answer-row" aria-live="polite">
          {answerIds.length === 0 ? (
            <span className="games-muted">{t("activities.scrambleEmpty")}</span>
          ) : (
            answerIds.map((id, position) => (
              <button
                key={`${id}-${position}`}
                type="button"
                className="games-letter-tile games-letter-tile--answer"
                disabled={status === "correct"}
                onClick={() => {
                  if (status === "correct") return;
                  setAnswerIds((previous) => previous.filter((_, index) => index !== position));
                  if (status === "wrong") setStatus("playing");
                  playGameSound("click");
                }}
                aria-label={t("activities.scrambleRemoveAria", { letter: letters[id] ?? "" })}
              >
                {letters[id]}
              </button>
            ))
          )}
        </div>
      </div>

      <div className="games-scramble-section">
        <h3 className="games-subtitle">{t("activities.scramblePool")}</h3>
        <div className="games-answer-row">
          {order
            .filter((id) => !usedIds.has(id))
            .map((id) => (
              <button
                key={id}
                type="button"
                className="games-letter-tile"
                disabled={status === "correct"}
                onClick={() => {
                  if (status === "correct") return;
                  setAnswerIds((previous) => [...previous, id]);
                  if (status === "wrong") setStatus("playing");
                  playGameSound("flip");
                }}
                aria-label={t("activities.scrambleLetterAria", { letter: letters[id] ?? "" })}
              >
                {letters[id]}
              </button>
            ))}
        </div>
      </div>

      {status === "wrong" ? (
        <p className="games-lose" role="alert">
          {t("activities.scrambleWrong")}
        </p>
      ) : null}
      {status === "correct" ? (
        <p className="games-win" role="status">
          {t("activities.scrambleCorrect")}
        </p>
      ) : null}

      <div className="games-actions-row">
        <button
          type="button"
          className="games-secondary-btn"
          onClick={clearAnswer}
          disabled={answerIds.length === 0 || status === "correct"}
        >
          {t("activities.scrambleClear")}
        </button>
        {status === "correct" ? (
          <button type="button" className="games-primary-btn" onClick={nextWord}>
            {t("activities.scrambleNext")}
          </button>
        ) : (
          <button
            type="button"
            className="games-primary-btn"
            onClick={check}
            disabled={answerIds.length !== letters.length}
          >
            {t("activities.scrambleCheck")}
          </button>
        )}
      </div>
    </div>
  );
}

/* --------------------------------- Shell --------------------------------- */

export default function ChristmasGames() {
  const { t } = useI18n();
  const [active, setActive] = useState<GameId>("memory");
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    let activeFlag = true;
    void Promise.resolve().then(() => {
      if (activeFlag) setMuted(isGameMuted());
    });
    return () => {
      activeFlag = false;
    };
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setGameMuted(next);
    if (!next) playGameSound("click");
  };

  const activeTab = GAME_TABS.find((tab) => tab.id === active) ?? GAME_TABS[0];

  return (
    <section className="activities-games" aria-labelledby="activities-games-title">
      <div className="activities-section-head">
        <div>
          <h2 id="activities-games-title" className="activities-title">
            <ListOrdered className="h-5 w-5" aria-hidden="true" /> {t("activities.gamesTitle")}
          </h2>
          <p className="activities-subtitle">{t("activities.gamesSubtitle")}</p>
        </div>
        <button
          type="button"
          className="games-mute-btn"
          aria-pressed={muted}
          onClick={toggleMute}
        >
          {muted ? (
            <VolumeX className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          )}
          {muted ? t("activities.gameUnmute") : t("activities.gameMute")}
        </button>
      </div>

      <p className="games-disclaimer" role="note">
        <AlertTriangle className="h-4 w-4 flex-none" aria-hidden="true" />
        <span>
          <strong>{t("activities.gamesDisclaimerLabel")}:</strong> {GAME_CONTENT_DISCLAIMER}
        </span>
      </p>

      <div
        className="games-tabs"
        role="tablist"
        aria-label={t("activities.gamesTabsAria")}
      >
        {GAME_TABS.map((tab) => {
          const Icon = tab.icon;
          const selected = active === tab.id;
          return (
            <button
              key={tab.id}
              id={`game-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`game-panel-${tab.id}`}
              className={selected ? "is-active" : ""}
              onClick={() => {
                setActive(tab.id);
                playGameSound("click");
              }}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{t(tab.titleKey)}</span>
            </button>
          );
        })}
      </div>

      <div
        id={`game-panel-${activeTab.id}`}
        role="tabpanel"
        aria-labelledby={`game-tab-${activeTab.id}`}
        className="games-panel"
      >
        <div className="games-panel-head">
          <h3>{t(activeTab.titleKey)}</h3>
          <p>{t(activeTab.descKey)}</p>
        </div>
        {active === "memory" ? <MemoryGame /> : null}
        {active === "quiz" ? <QuizGame /> : null}
        {active === "story" ? <StoryGame /> : null}
        {active === "wheel" ? <WheelGame /> : null}
        {active === "scramble" ? <ScrambleGame /> : null}
      </div>
    </section>
  );
}
