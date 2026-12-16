import test from "node:test";
import assert from "node:assert/strict";
import {
  CLASS_BULB_COLORS,
  DEFAULT_CLASS_GOAL,
  BOARD_COLUMNS,
  normalizeGoal,
  classBulbTone,
  classBulbColor,
  hasChristmasStar,
  buildClassBulbs,
  splitFollowUpBoard,
  boardColumnToStatus,
  weeklyRateSeries,
  copticChristmasTarget,
  countdownParts,
  countdownToChristmas,
} from "../../app/lib/christmas-insights.ts";
import {
  normalizeDigits,
  normalizeEgyptianPhone,
  buildWhatsAppUrl,
  canPickServantRecipients,
  canShareParentContacts,
  buildParentRecipients,
  buildServantRecipients,
  maskPhone,
  buildManualRecipient,
} from "../../app/lib/christmas-activities.ts";
import {
  GAME_CONTENT_DISCLAIMER,
  MEMORY_PAIRS,
  QUIZ_QUESTIONS,
  STORY_EVENTS,
  WHEEL_LABELS,
  SCRAMBLED_WORDS,
} from "../../app/lib/christmas-games-data.ts";
import {
  CARD_WIDTH,
  CARD_HEIGHT,
  MESSAGE_SIZE_DEFAULT,
  MESSAGE_SIZE_MAX,
  MESSAGE_SIZE_MIN,
  defaultCardMessage,
  defaultCardFontId,
  fontsForLanguage,
  resolveCardFont,
  resolveTemplate,
  clampMessageSize,
  buildCardShareText,
  wrapCanvasText,
} from "../../app/lib/greeting-card.ts";

/* --------------------------------- Goals --------------------------------- */

test("normalizeGoal clamps and rounds to 1..100 with an 85 default", () => {
  assert.equal(DEFAULT_CLASS_GOAL, 85);
  assert.equal(normalizeGoal(Number.NaN), 85);
  assert.equal(normalizeGoal(Number.POSITIVE_INFINITY), 85);
  assert.equal(normalizeGoal(0), 1);
  assert.equal(normalizeGoal(-12), 1);
  assert.equal(normalizeGoal(150), 100);
  assert.equal(normalizeGoal(84.6), 85);
  assert.equal(normalizeGoal(84.4), 84);
});

test("classBulbTone maps rates to festive tones with goal boundaries", () => {
  assert.equal(classBulbTone(null), "muted");
  assert.equal(classBulbTone(undefined), "muted");
  assert.equal(classBulbTone(Number.NaN), "muted");

  assert.equal(classBulbTone(85), "gold");
  assert.equal(classBulbTone(84.9), "green");
  assert.equal(classBulbTone(70), "green");
  assert.equal(classBulbTone(69.9), "amber");
  assert.equal(classBulbTone(50), "amber");
  assert.equal(classBulbTone(49.9), "red");
  assert.equal(classBulbTone(0), "red");

  // Custom goal moves the gold threshold only.
  assert.equal(classBulbTone(80, 80), "gold");
  assert.equal(classBulbTone(79.9, 80), "green");
  assert.equal(classBulbTone(90, 90), "gold");
  assert.equal(classBulbTone(89.9, 90), "green");
});

test("classBulbColor maps every tone to its exact palette colour", () => {
  assert.equal(classBulbColor(90), CLASS_BULB_COLORS.gold);
  assert.equal(classBulbColor(90), "#ffd23f");
  assert.equal(classBulbColor(83.6), "#1fbf75");
  assert.equal(classBulbColor(60), "#ff9f43");
  assert.equal(classBulbColor(10), "#ff3b4e");
  assert.equal(classBulbColor(null), "#b8ae94");
  assert.equal(classBulbColor(80, 90), "#1fbf75");
});

test("hasChristmasStar lights only when the overall rate reaches the goal", () => {
  assert.equal(hasChristmasStar(87.5), true);
  assert.equal(hasChristmasStar(85), true);
  assert.equal(hasChristmasStar(84.9), false);
  assert.equal(hasChristmasStar(null), false);
  assert.equal(hasChristmasStar(undefined), false);
  assert.equal(hasChristmasStar(Number.NaN), false);
  assert.equal(hasChristmasStar(87.5, 90), false);
  assert.equal(hasChristmasStar(87.5, 85), true);
});

test("buildClassBulbs preserves input fields and flags classes at goal", () => {
  const bulbs = buildClassBulbs(
    [
      { id: "class-1", name: "First Grade", rate: 83.6 },
      { id: "class-2", name: "Second Grade", rate: null },
      { id: "class-3", name: "Third Grade", rate: 85 },
    ],
    85,
  );

  assert.deepEqual(
    bulbs.map((bulb) => ({
      id: bulb.id,
      name: bulb.name,
      rate: bulb.rate,
      tone: bulb.tone,
      color: bulb.color,
      atGoal: bulb.atGoal,
    })),
    [
      { id: "class-1", name: "First Grade", rate: 83.6, tone: "green", color: "#1fbf75", atGoal: false },
      { id: "class-2", name: "Second Grade", rate: null, tone: "muted", color: "#b8ae94", atGoal: false },
      { id: "class-3", name: "Third Grade", rate: 85, tone: "gold", color: "#ffd23f", atGoal: true },
    ],
  );
});

/* ------------------------------ Follow-up board ------------------------------ */

test("splitFollowUpBoard routes cases into the four pastoral columns", () => {
  const cases = [
    { id: "c-new", status: "open" },
    { id: "c-contacted", status: "in_progress" },
    { id: "c-visit", status: "in_progress" },
    { id: "c-done", status: "resolved" },
    { id: "c-archived", status: "dismissed" },
    { id: "c-unknown", status: "other" },
  ];

  assert.deepEqual(BOARD_COLUMNS, ["new", "contacted", "visit", "done"]);
  const board = splitFollowUpBoard(cases, new Set(["c-visit"]));

  assert.deepEqual(board.new.map((item) => item.id), ["c-new"]);
  assert.deepEqual(board.contacted.map((item) => item.id), ["c-contacted"]);
  assert.deepEqual(board.visit.map((item) => item.id), ["c-visit"]);
  assert.deepEqual(board.done.map((item) => item.id), ["c-done"]);

  // Without any visit markers, in_progress stays in contacted.
  const noVisits = splitFollowUpBoard(cases);
  assert.deepEqual(noVisits.visit, []);
  assert.deepEqual(noVisits.contacted.map((item) => item.id).sort(), ["c-contacted", "c-visit"]);
});

test("boardColumnToStatus maps columns back to API statuses", () => {
  assert.equal(boardColumnToStatus("new"), "open");
  assert.equal(boardColumnToStatus("contacted"), "in_progress");
  assert.equal(boardColumnToStatus("visit"), "in_progress");
  assert.equal(boardColumnToStatus("done"), "resolved");
});

/* ---------------------------------- Charts ---------------------------------- */

test("weeklyRateSeries limits points, computes rates, and handles missing totals", () => {
  const weekly = Array.from({ length: 10 }, (_, index) => ({
    bucket: `w-${index + 1}`,
    total: 40,
    present: 30,
    late: 5,
  }));

  const limited = weeklyRateSeries(weekly, 8);
  assert.equal(limited.length, 8);
  assert.equal(limited[0].bucket, "w-3");
  assert.equal(limited[7].bucket, "w-10");
  assert.equal(limited[0].rate, 87.5);

  const series = weeklyRateSeries(
    [
      { bucket: "explicit", total: 10, present: 0, rate: 150 },
      { bucket: "negative", total: 10, present: 0, rate: -5 },
      { bucket: "computed", total: 42, present: 30, late: 5, rate: null },
      { bucket: "empty", total: 0, present: 0 },
      { bucket: "nan", total: 20, present: 10, rate: Number.NaN },
    ],
    8,
  );

  assert.deepEqual(series, [
    { bucket: "explicit", rate: 100 },
    { bucket: "negative", rate: 0 },
    { bucket: "computed", rate: 83.3 },
    { bucket: "empty", rate: null },
    { bucket: "nan", rate: 50 },
  ]);
});

/* -------------------------------- Countdown -------------------------------- */

test("copticChristmasTarget resolves January 7 before, on, and after the day", () => {
  const before = new Date(2026, 11, 16, 12, 0, 0, 0);
  const target = copticChristmasTarget(before);
  assert.equal(target.getFullYear(), 2027);
  assert.equal(target.getMonth(), 0);
  assert.equal(target.getDate(), 7);
  assert.equal(target.getHours(), 0);
  assert.equal(target.getMinutes(), 0);

  const christmasDay = new Date(2026, 0, 7, 15, 30, 0, 0);
  const sameMoment = copticChristmasTarget(christmasDay);
  assert.equal(sameMoment.getTime(), christmasDay.getTime());

  const after = new Date(2026, 0, 8, 9, 0, 0, 0);
  const next = copticChristmasTarget(after);
  assert.equal(next.getFullYear(), 2027);
  assert.equal(next.getMonth(), 0);
  assert.equal(next.getDate(), 7);

  const sameYear = new Date(2026, 0, 6, 12, 0, 0, 0);
  const sameYearTarget = copticChristmasTarget(sameYear);
  assert.equal(sameYearTarget.getFullYear(), 2026);
  assert.equal(sameYearTarget.getMonth(), 0);
  assert.equal(sameYearTarget.getDate(), 7);
});

test("countdownParts and countdownToChristmas break down time to Jan 7", () => {
  assert.deepEqual(countdownParts(-5000), { days: 0, hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(countdownParts(61_000), { days: 0, hours: 0, minutes: 1, seconds: 1 });
  assert.deepEqual(countdownParts(90_061_000), { days: 1, hours: 1, minutes: 1, seconds: 1 });

  const december = new Date(2026, 11, 16, 0, 0, 0, 0);
  assert.deepEqual(countdownToChristmas(december), {
    days: 22,
    hours: 0,
    minutes: 0,
    seconds: 0,
  });

  const christmasMorning = new Date(2026, 0, 7, 10, 0, 0, 0);
  assert.deepEqual(countdownToChristmas(christmasMorning), {
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 0,
  });
});

/* ----------------------------- Phone permissions ----------------------------- */

test("normalizeDigits converts Arabic-Indic and Persian digits", () => {
  assert.equal(normalizeDigits("٠١٢٣٤٥٦٧٨٩"), "0123456789");
  assert.equal(normalizeDigits("۰۱۲۳۴۵۶۷۸۹"), "0123456789");
  assert.equal(normalizeDigits("+٢٠ ١٠١ ٢٣٤ ٥٦٧٨"), "+20 101 234 5678");
  assert.equal(normalizeDigits("abc-123"), "abc-123");
});

test("normalizeEgyptianPhone accepts Egyptian formats and rejects invalid input", () => {
  assert.equal(normalizeEgyptianPhone("01012345678"), "201012345678");
  assert.equal(normalizeEgyptianPhone("+20 101 234 5678"), "201012345678");
  assert.equal(normalizeEgyptianPhone("0020 1012345678"), "201012345678");
  assert.equal(normalizeEgyptianPhone("1012345678"), "201012345678");
  assert.equal(normalizeEgyptianPhone("201012345678"), "201012345678");
  assert.equal(normalizeEgyptianPhone("٠١٠١٢٣٤٥٦٧٨"), "201012345678");
  assert.equal(normalizeEgyptianPhone("01501234567"), "201501234567");
  assert.equal(normalizeEgyptianPhone("01101234567"), "201101234567");
  assert.equal(normalizeEgyptianPhone("01201234567"), "201201234567");

  assert.equal(normalizeEgyptianPhone(null), null);
  assert.equal(normalizeEgyptianPhone(undefined), null);
  assert.equal(normalizeEgyptianPhone(""), null);
  assert.equal(normalizeEgyptianPhone("not-a-phone"), null);
  assert.equal(normalizeEgyptianPhone("0101234567"), null);
  assert.equal(normalizeEgyptianPhone("010123456789"), null);
  assert.equal(normalizeEgyptianPhone("01301234567"), null);
  assert.equal(normalizeEgyptianPhone("251012345678"), null);
});

test("buildWhatsAppUrl encodes the message and returns null for invalid phones", () => {
  const url = buildWhatsAppUrl("01012345678", "كل سنة وأنتم طيبون!\nMerry Christmas");
  assert.ok(url);
  assert.match(url, /^https:\/\/wa\.me\/201012345678\?text=/);
  assert.ok(url.endsWith(encodeURIComponent("كل سنة وأنتم طيبون!\nMerry Christmas")));

  assert.equal(buildWhatsAppUrl(null, "hi"), null);
  assert.equal(buildWhatsAppUrl("123", "hi"), null);
});

test("canPickServantRecipients is limited to admin, priest, and service leaders", () => {
  assert.equal(canPickServantRecipients({ role: "admin" }), true);
  assert.equal(canPickServantRecipients({ role: "priest" }), true);
  assert.equal(canPickServantRecipients({ role: "servant", servantRole: "مسؤول" }), true);
  assert.equal(canPickServantRecipients({ role: "servant", servantRole: "أب كاهن" }), true);
  assert.equal(canPickServantRecipients({ role: "servant", servantRole: "خادم" }), false);
  assert.equal(canPickServantRecipients({ role: "servant" }), false);
  assert.equal(canPickServantRecipients({ role: "parent" }), false);
  assert.equal(canPickServantRecipients(null), false);
  assert.equal(canPickServantRecipients(undefined), false);
});

test("canShareParentContacts honors leadership roles, legacy users, and children.read", () => {
  assert.equal(canShareParentContacts({ role: "admin", permissions: [] }), true);
  assert.equal(canShareParentContacts({ role: "priest", permissions: [] }), true);
  assert.equal(
    canShareParentContacts({ role: "servant", servantRole: "مسؤول", permissions: [] }),
    true,
  );
  assert.equal(canShareParentContacts({ role: "servant", servantRole: "خادم" }), true);
  assert.equal(canShareParentContacts({ role: "servant", permissions: null }), true);
  assert.equal(canShareParentContacts({ role: "servant", permissions: ["children.read"] }), true);
  assert.equal(canShareParentContacts({ role: "servant", permissions: [] }), false);
  assert.equal(canShareParentContacts({ role: "servant", permissions: ["children.write"] }), false);
  assert.equal(canShareParentContacts(null), false);
});

/* ------------------------------- Recipients ------------------------------- */

test("buildParentRecipients dedupes parents, uses parentPhone only, and labels them", () => {
  const recipients = buildParentRecipients([
    {
      id: "child-1",
      name: "Mark Adel",
      parentName: "Adel Hanna",
      parentPhone: "01000000001",
      class: { id: "class-1", name: "First Grade" },
    },
    {
      id: "child-2",
      name: "Mariam Adel",
      parentName: "Adel Hanna",
      parentPhone: "+20 100 000 0001",
    },
    {
      id: "child-3",
      name: "Child With Own Phone",
      parentName: "No Parent",
      parentPhone: null,
      class: { id: "class-1", name: "First Grade" },
    },
    {
      id: "child-4",
      name: "Nour Sami",
      parentName: "  ",
      parentPhone: "01112345678",
      class: { id: "class-2", name: "Second Grade" },
    },
    {
      id: "child-5",
      parentPhone: "01201234567",
      class: null,
    },
  ]);

  assert.equal(recipients.length, 3);
  assert.deepEqual(recipients[0], {
    id: "parent:child-1",
    name: "Adel Hanna",
    phone: "01000000001",
    normalizedPhone: "201000000001",
    group: "parents",
    subtitle: "ولي أمر: Mark Adel",
  });
  assert.equal(recipients[1].id, "parent:child-4");
  assert.equal(recipients[1].name, "Nour Sami");
  assert.equal(recipients[1].normalizedPhone, "201112345678");
  assert.equal(recipients[1].subtitle, "ولي أمر: Nour Sami");
  assert.equal(recipients[2].id, "parent:child-5");
  assert.equal(recipients[2].name, "ولي الأمر");
  assert.equal(recipients[2].subtitle, undefined);
});

test("buildParentRecipients gives a class-name subtitle when the child name is missing", () => {
  const [recipient] = buildParentRecipients([
    {
      id: "child-1",
      parentName: "Adel Hanna",
      parentPhone: "01000000001",
      class: { id: "class-1", name: "First Grade" },
    },
  ]);
  assert.equal(recipient.subtitle, "First Grade");
});

test("buildServantRecipients is gated to leaders and deduped by phone", () => {
  const servants = [
    { id: "servant-1", name: "Mina Samy", phone: "01000000000", role: "خادم" },
    { id: "servant-2", name: "Mina Duplicate", phone: "+20 100 000 0000", role: "خادم" },
    { id: "servant-3", name: "  ", phone: "01112345678" },
    { id: "servant-4", name: "Bad Phone", phone: "12345" },
  ];

  assert.deepEqual(buildServantRecipients(servants, { role: "servant", servantRole: "خادم" }), []);
  assert.deepEqual(buildServantRecipients(servants, null), []);

  const leader = buildServantRecipients(servants, { role: "admin" });
  assert.equal(leader.length, 2);
  assert.deepEqual(leader[0], {
    id: "servant:servant-1",
    name: "Mina Samy",
    phone: "01000000000",
    normalizedPhone: "201000000000",
    group: "servants",
    subtitle: "خادم",
  });
  assert.equal(leader[1].id, "servant:servant-3");
  assert.equal(leader[1].name, "خادم");
  assert.equal(leader[1].subtitle, undefined);

  const priest = buildServantRecipients(servants, { role: "priest" });
  assert.equal(priest.length, 2);
});

test("buildManualRecipient validates the phone and applies name fallbacks", () => {
  assert.equal(buildManualRecipient("Guest", "invalid"), null);

  const named = buildManualRecipient("  Abu Mina  ", "  01112345678  ");
  assert.deepEqual(named, {
    id: "manual",
    name: "Abu Mina",
    phone: "01112345678",
    normalizedPhone: "201112345678",
    group: "manual",
  });

  const fallback = buildManualRecipient("   ", "٠١٠١٢٣٤٥٦٧٨");
  assert.equal(fallback.name, "مستلم");
  assert.equal(fallback.normalizedPhone, "201012345678");
  assert.equal(fallback.phone, "٠١٠١٢٣٤٥٦٧٨");
});

test("maskPhone hides the middle digits consistently", () => {
  assert.equal(maskPhone(null), "");
  assert.equal(maskPhone(""), "");
  assert.equal(maskPhone("   "), "");
  assert.equal(maskPhone("1234"), "••••");
  assert.equal(maskPhone("12345"), "12•45");
  assert.equal(maskPhone("01000000001"), "0100•••••01");
  assert.equal(maskPhone("٠١٠٠٠٠٠٠٠٠١"), "0100•••••01");
  assert.equal(maskPhone("01000000000"), "0100•••••00");
});

/* ------------------------------ Game content ------------------------------ */

test("game content carries the exact review disclaimer and valid arrays", () => {
  assert.equal(
    GAME_CONTENT_DISCLAIMER,
    "محتوى تجريبي: يُراجع من الأب الكاهن/مسؤول الخدمة قبل الاعتماد",
  );
  assert.match(GAME_CONTENT_DISCLAIMER, /^محتوى تجريبي: /);

  assert.ok(MEMORY_PAIRS.length >= 4);
  for (const pair of MEMORY_PAIRS) {
    assert.ok(pair.id && pair.symbol && pair.label);
  }

  assert.ok(QUIZ_QUESTIONS.length >= 3);
  for (const question of QUIZ_QUESTIONS) {
    assert.ok(question.question && question.reference);
    assert.ok(question.options.length >= 2);
    assert.ok(Number.isInteger(question.correctIndex));
    assert.ok(question.correctIndex >= 0 && question.correctIndex < question.options.length);
  }

  assert.ok(STORY_EVENTS.length >= 4);
  const orders = STORY_EVENTS.map((event) => event.order);
  assert.deepEqual(
    orders,
    Array.from({ length: STORY_EVENTS.length }, (_, index) => index + 1),
  );
  for (const event of STORY_EVENTS) {
    assert.ok(event.text);
  }

  assert.ok(WHEEL_LABELS.length >= 4);
  for (const label of WHEEL_LABELS) {
    assert.ok(label.length > 0);
  }

  assert.ok(SCRAMBLED_WORDS.length >= 3);
  assert.equal(SCRAMBLED_WORDS[0].word, "ميلاد");
  for (const entry of SCRAMBLED_WORDS) {
    assert.ok(entry.word && entry.clue);
  }
});

test("every game content item has a unique id", () => {
  const ids = [
    ...MEMORY_PAIRS.map((item) => `memory:${item.id}`),
    ...QUIZ_QUESTIONS.map((item) => `quiz:${item.id}`),
    ...STORY_EVENTS.map((item) => `story:${item.id}`),
    ...SCRAMBLED_WORDS.map((item) => `scramble:${item.id}`),
  ];
  assert.equal(new Set(ids).size, ids.length);
});

test("games content lives in one editable file with the exact disclaimer marker", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(
    new URL("../../app/lib/christmas-games-data.ts", import.meta.url),
    "utf8",
  );
  assert.ok(source.includes(GAME_CONTENT_DISCLAIMER));
  assert.equal(source.split(GAME_CONTENT_DISCLAIMER).length - 1, 1);
});

/* ------------------------------ Greeting card ------------------------------ */

test("greeting card defaults and fonts match the active language", () => {
  assert.equal(CARD_WIDTH, 1080);
  assert.equal(CARD_HEIGHT, 1350);
  assert.ok(defaultCardMessage("ar").includes("ميلاد"));
  assert.ok(defaultCardMessage("en").includes("Merry Christmas"));
  assert.equal(defaultCardFontId("ar"), "aref");
  assert.equal(defaultCardFontId("en"), "greatvibes");

  const arFonts = fontsForLanguage("ar").map((font) => font.id);
  assert.ok(arFonts.includes("aref"));
  assert.ok(arFonts.includes("cairo"));
  assert.ok(!arFonts.includes("greatvibes"));

  const enFonts = fontsForLanguage("en").map((font) => font.id);
  assert.ok(enFonts.includes("greatvibes"));
  assert.ok(enFonts.includes("cairo"));
  assert.ok(!enFonts.includes("aref"));
});

test("resolveCardFont falls back to the first font allowed for the language", () => {
  assert.equal(resolveCardFont("lalezar", "ar").id, "lalezar");
  assert.equal(resolveCardFont("greatvibes", "ar").id, "aref");
  assert.equal(resolveCardFont("unknown", "ar").id, "aref");
  assert.equal(resolveCardFont("aref", "en").id, "cairo");
  assert.equal(resolveCardFont("caveat", "en").id, "caveat");
  assert.equal(resolveCardFont("unknown", "en").id, "cairo");
});

test("resolveTemplate and clampMessageSize guard their inputs", () => {
  assert.equal(resolveTemplate("royal").id, "royal");
  assert.equal(resolveTemplate("evergreen").id, "evergreen");
  assert.equal(resolveTemplate("night").id, "night");
  assert.equal(resolveTemplate("missing").id, "night");
  assert.equal(resolveTemplate(null).id, "night");
  assert.equal(resolveTemplate(undefined).id, "night");

  assert.equal(clampMessageSize(Number.NaN), MESSAGE_SIZE_DEFAULT);
  assert.equal(clampMessageSize(0.1), MESSAGE_SIZE_MIN);
  assert.equal(clampMessageSize(5), MESSAGE_SIZE_MAX);
  assert.equal(clampMessageSize(1.234), 1.23);
  assert.equal(clampMessageSize(0.8), 0.8);
  assert.equal(clampMessageSize(1.35), 1.35);
});

test("buildCardShareText formats recipient, message, and sender lines", () => {
  assert.equal(
    buildCardShareText({
      language: "ar",
      to: "  Adel  ",
      message: "  ميلاد مجيد  ",
      from: "  Mina  ",
    }),
    "إلى Adel\nميلاد مجيد\n— Mina",
  );

  assert.equal(
    buildCardShareText({
      language: "en",
      to: "Adel",
      message: "   ",
      from: "Mina",
    }),
    `To Adel\n${defaultCardMessage("en")}\n— Mina`,
  );

  assert.equal(
    buildCardShareText({
      language: "ar",
      to: "",
      message: "رسالة",
      from: "",
    }),
    "رسالة",
  );
});

test("wrapCanvasText wraps words, paragraphs, long words, and empty input", () => {
  const ctx = {
    measureText: (text) => ({ width: text.length * 10 }),
  };

  assert.deepEqual(wrapCanvasText(ctx, "hello world", 50), ["hello", "world"]);
  assert.deepEqual(wrapCanvasText(ctx, "hello world", 200), ["hello world"]);
  assert.deepEqual(wrapCanvasText(ctx, "abcdefgh", 30), ["abc", "def", "gh"]);
  assert.deepEqual(wrapCanvasText(ctx, "a\n\nb", 100), ["a", "", "b"]);
  assert.deepEqual(wrapCanvasText(ctx, "a\nb", 100), ["a", "b"]);
  assert.deepEqual(wrapCanvasText(ctx, "", 100), [""]);
  assert.deepEqual(wrapCanvasText(ctx, "   ", 100), [""]);
  assert.deepEqual(wrapCanvasText(ctx, "one two three", 60), ["one", "two", "three"]);
  assert.deepEqual(wrapCanvasText(ctx, "one two three", 40), ["one", "two", "thre", "e"]);
});
