/**
 * Single editable content source for all Christmas games.
 * Review the facts and wording with the church priest / service leader before use.
 * Replace the arrays below to localize or update the game content without touching UI code.
 */

export const GAME_CONTENT_DISCLAIMER =
  "محتوى تجريبي: يُراجع من الأب الكاهن/مسؤول الخدمة قبل الاعتماد";

export interface MemoryPair {
  id: string;
  symbol: string;
  label: string;
}

export const MEMORY_PAIRS: MemoryPair[] = [
  { id: "star", symbol: "⭐", label: "نجمة بيت لحم" },
  { id: "gift", symbol: "🎁", label: "هدية المجوس" },
  { id: "bell", symbol: "🔔", label: "أجراس الميلاد" },
  { id: "candle", symbol: "🕯️", label: "شمعة الميلاد" },
  { id: "tree", symbol: "🎄", label: "شجرة الميلاد" },
  { id: "sheep", symbol: "🐑", label: "الرعاة" },
];

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  reference: string;
}

export const QUIZ_QUESTIONS: QuizQuestion[] = [
  {
    id: "q1",
    question: "في أي مدينة وُلد يسوع المسيح؟",
    options: ["أورشليم", "بيت لحم", "الناصرة", "مصر"],
    correctIndex: 1,
    reference: "لوقا 2: 4-7",
  },
  {
    id: "q2",
    question: "من كان زوج مريم أم يسوع؟",
    options: ["يوسف", "زكريا", "يوحنا", "بطرس"],
    correctIndex: 0,
    reference: "متى 1: 18-25",
  },
  {
    id: "q3",
    question: "أين وضعت مريم الطفل يسوع عند ولادته؟",
    options: ["في الهيكل", "في فندق", "في مذود", "في سفينة"],
    correctIndex: 2,
    reference: "لوقا 2: 7",
  },
  {
    id: "q4",
    question: "من بشّر الرعاة بميلاد يسوع؟",
    options: ["نجم", "ملاك الرب", "المجوس", "نبي"],
    correctIndex: 1,
    reference: "لوقا 2: 9-12",
  },
  {
    id: "q5",
    question: "ماذا قدّم المجوس ليسوع؟",
    options: ["ذهبًا ولبانًا ومرًا", "خبزًا وسمكًا", "ثيابًا وفضة", "زيتًا وخمرًا"],
    correctIndex: 0,
    reference: "متى 2: 11",
  },
  {
    id: "q6",
    question: "من الملك الذي أراد قتل الطفل يسوع؟",
    options: ["قيصر", "هيرودس", "بيلاطس", "فرعون"],
    correctIndex: 1,
    reference: "متى 2: 13-16",
  },
];

export interface StoryEvent {
  id: string;
  order: number;
  text: string;
}

export const STORY_EVENTS: StoryEvent[] = [
  { id: "s1", order: 1, text: "بشّر الملاك مريم بأنها ستلد يسوع." },
  { id: "s2", order: 2, text: "وُلد يسوع في بيت لحم ووُضع في مذود." },
  { id: "s3", order: 3, text: "بشّر ملاك الرب الرعاة بميلاد يسوع." },
  { id: "s4", order: 4, text: "جاء المجوس من المشرق باتباع النجم." },
  { id: "s5", order: 5, text: "قدّم المجوس ليسوع ذهبًا ولبانًا ومرًا." },
  { id: "s6", order: 6, text: "أخذ يوسف ومريم الطفل إلى مصر هربًا من هيرودس." },
];

export const WHEEL_LABELS: string[] = [
  "هدية صغيرة",
  "نشيد ميلاد",
  "آية من الإنجيل",
  "صلاة قصيرة",
  "قصة الميلاد",
  "رسمة للطفل",
];

export interface ScrambledWord {
  id: string;
  word: string;
  clue: string;
}

export const SCRAMBLED_WORDS: ScrambledWord[] = [
  { id: "w1", word: "ميلاد", clue: "عيد يحتفل فيه المسيحيون بميلاد يسوع." },
  { id: "w2", word: "مذود", clue: "المكان الذي وضعت فيه مريم الطفل يسوع." },
  { id: "w3", word: "نجمة", clue: "ظهرت للمجوس وقادتهم إلى حيث كان الطفل." },
  { id: "w4", word: "المجوس", clue: "زاروا الطفل يسوع وقدّموا له هدايا." },
  { id: "w5", word: "الرعاة", clue: "سمعوا بشارة الملاك في ليلة الميلاد." },
  { id: "w6", word: "ذهب", clue: "أحد هدايا المجوس للطفل يسوع." },
];
