import type {
  Breadcrumb,
  ErrorEvent,
  Event,
  ExhaustiveDataCollection,
  Log,
  NodeOptions,
} from "@sentry/nextjs";

/**
 * Privacy configuration and sanitizers for Sentry.
 *
 * This module is intentionally dependency-free at runtime so it can be shared
 * by the browser and Node.js Sentry configs and unit tested with Node's test
 * runner. Sentry must never receive children's or members' personal data,
 * student/attendance records, credentials, tokens, cookies, uploaded document
 * contents, or private church information.
 */

type SentrySpanPayload = Parameters<NonNullable<NodeOptions["beforeSendSpan"]>>[0];
type SentryTransactionEvent = Parameters<
  NonNullable<NodeOptions["beforeSendTransaction"]>
>[0];
type UnknownRecord = Record<string, unknown>;
type BreadcrumbLevel = NonNullable<Breadcrumb["level"]>;
type LogLevel = Log["level"];

const DEFAULT_MAX_TEXT_LENGTH = 500;
const MAX_BREADCRUMBS = 30;
const MAX_STACK_FRAMES = 200;
const MAX_EXCEPTIONS = 20;
const MAX_SPAN_ATTRIBUTES = 80;
const MAX_SPAN_ATTRIBUTE_LENGTH = 300;
const MAX_DEBUG_IMAGES = 200;

/**
 * Exhaustive opt-out of every automatic data-collection category. The
 * `satisfies ExhaustiveDataCollection` check makes a future SDK update that
 * adds another category fail the type check until it is reviewed here.
 */
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
  hostName: false,
} satisfies ExhaustiveDataCollection;

/** 100% sampling outside production for verification; 10% in production. */
export function getSentryTracesSampleRate(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): number {
  return nodeEnv === "production" ? 0.1 : 1.0;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function limitText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function redactHomeDirectory(value: string): string {
  return value
    .replace(/\b[A-Za-z]:\\Users\\[^\\/\s]+/gi, "[user]")
    .replace(/\/?[A-Za-z]:\/Users\/[^/\s]+/gi, "[user]")
    .replace(/\/Users\/[^/\s]+/g, "[user]")
    .replace(/\/home\/[^/\s]+/g, "[user]");
}

const DATABASE_URL_PATTERN =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver):\/\/[^\s"'<>]+/gi;
const HTTP_URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const POSTGRES_KEY_DETAIL_PATTERN = /Key\s*\([^)]*\)\s*=\s*\([^)]*\)/gi;
const SECRET_ASSIGNMENT_PATTERN =
  /\b([A-Za-z0-9_.-]*(?:password|passwd|pwd|passcode|secret|token|credential|authorization|cookie|session|jwt|dsn|connection[_-]?string|database[_-]?url|api[_-]?key|apikey|access[_-]?key|accesskey|security[_-]?token|signature|private[_-]?key|phone|mobile|whatsapp|address|name)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}&]+)/gi;
const SIGNED_URL_QUERY_PARAM_PATTERN =
  /\b(x-amz-(?:signature|credential|security-token|session-token))=([^&\s"'<>]+)/gi;
const QUERY_STRING_PATTERN =
  /\?(?:[^=\s"'<>]+=[^\s&"'<>]*)(?:&[^=\s"'<>]+=[^\s&"'<>]*)*/g;
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const UUID_SEGMENT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE_PATTERN =
  /\+\d{1,3}[\s().-]?\d{1,4}[\s().-]?\d{3,4}[\s.-]?\d{3,4}\b|\b0\d{1,3}[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b|\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b|\b\d{10,15}\b/g;
const LONG_TOKEN_PATTERN = /[A-Za-z0-9+/=_-]{32,}/g;

/**
 * Redacts, rather than merely truncates, sensitive patterns in free-form text
 * such as exception messages, span names, log messages, and breadcrumb text.
 */
export function sanitizeSentryText(
  input: unknown,
  maxLength: number = DEFAULT_MAX_TEXT_LENGTH,
): string {
  if (input === null || input === undefined) return "";
  const raw = typeof input === "string" ? input : String(input);
  if (!raw.trim()) return "";

  let text = raw;
  text = redactHomeDirectory(text);
  text = text.replace(DATABASE_URL_PATTERN, "[database-url]");
  text = text.replace(HTTP_URL_PATTERN, "[url]");
  text = text.replace(JWT_PATTERN, "[token]");
  text = text.replace(AUTH_SCHEME_PATTERN, "$1 [redacted]");
  text = text.replace(EMAIL_PATTERN, "[email]");
  text = text.replace(POSTGRES_KEY_DETAIL_PATTERN, "[database-detail]");
  text = text.replace(SIGNED_URL_QUERY_PARAM_PATTERN, "$1=[redacted]");
  text = text.replace(SECRET_ASSIGNMENT_PATTERN, "$1$2[redacted]");
  text = text.replace(QUERY_STRING_PATTERN, "?[redacted]");
  text = text.replace(UUID_PATTERN, "[id]");
  text = text.replace(PHONE_PATTERN, "[phone]");
  text = text.replace(LONG_TOKEN_PATTERN, "[token]");

  return limitText(text.trim(), maxLength);
}

const ROUTE_PARAM_SEGMENT = /^\[[A-Za-z0-9_$.-]{1,32}\]$/;
const PLAIN_PATH_SEGMENT = /^[A-Za-z0-9._~-]+$/;

function sanitizePathSegment(segment: string): string {
  if (!segment) return segment;
  if (segment === "." || segment === "..") return segment;
  if (ROUTE_PARAM_SEGMENT.test(segment)) return segment;
  if (UUID_SEGMENT.test(segment)) return "[id]";
  if (/^\d+$/.test(segment)) return "[id]";
  if (/^[0-9a-f]{8,}$/i.test(segment)) return "[id]";
  if (/^[A-Za-z0-9_-]{20,}$/.test(segment)) return "[id]";
  if (/[^\x20-\x7E]/.test(segment)) return "[id]";
  if (PLAIN_PATH_SEGMENT.test(segment) && !/\d{4,}/.test(segment)) return segment;
  return "[id]";
}

/**
 * Keeps only the pathname, drops origin/query/hash, and replaces UUIDs,
 * numeric IDs, hex hashes, tokens, encoded values, and non-ASCII segments
 * with stable placeholders. Used for breadcrumb URLs and span URL attributes.
 */
export function sanitizeSentryPath(input: unknown, maxLength = 300): string {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return "/";

  let parsed: URL;
  try {
    parsed = new URL(raw, "https://sentry.invalid");
  } catch {
    return "/";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "/";

  const segments = (parsed.pathname || "/")
    .split("/")
    .map(sanitizePathSegment)
    .join("/");
  const safePath = segments.startsWith("/") ? segments : `/${segments}`;
  return limitText(safePath || "/", maxLength);
}

/**
 * Frame filenames and source-map image paths are sanitized less aggressively
 * than free-form text so stack traces stay readable: origins, query strings,
 * hashes, home directories, emails, JWTs, and UUIDs are removed, while chunk
 * hashes and source file names are preserved.
 */
function sanitizeFrameFilename(input: unknown, maxLength = 300): string | undefined {
  let raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return undefined;

  raw = raw.split(/[?#]/, 1)[0] ?? raw;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).pathname || "/";
    } catch {
      raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "") || "/";
    }
  }
  raw = redactHomeDirectory(raw);
  // Any remaining absolute Windows path could disclose a local checkout path;
  // keep only the basename so stack traces stay useful without the directory.
  raw = raw.replace(/^[A-Za-z]:[\\/].*[\\/](?=[^\\/]+$)/, "[root]/");
  raw = raw.replace(DATABASE_URL_PATTERN, "[database-url]");
  raw = raw.replace(HTTP_URL_PATTERN, "[url]");
  raw = raw.replace(JWT_PATTERN, "[token]");
  raw = raw.replace(EMAIL_PATTERN, "[email]");
  raw = raw.replace(UUID_PATTERN, "[id]");
  return limitText(raw, maxLength) || undefined;
}

const ALLOWED_BREADCRUMB_TYPES = new Set(["navigation", "fetch", "xhr", "http"]);
const SAFE_HTTP_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);
const SAFE_SEVERITY_LEVELS = new Set(["fatal", "error", "warning", "log", "info", "debug"]);
const SAFE_LOG_LEVELS = new Set(["trace", "debug", "info", "warn", "error", "fatal"]);

function isBreadcrumbLevel(value: unknown): value is BreadcrumbLevel {
  return typeof value === "string" && SAFE_SEVERITY_LEVELS.has(value);
}

function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === "string" && SAFE_LOG_LEVELS.has(value);
}

/**
 * Keeps only navigation/fetch/xhr/http breadcrumbs with path-only URLs and
 * allowlisted HTTP metadata. Console messages, UI clicks, DOM text, custom
 * breadcrumbs, and Sentry's own breadcrumbs are dropped.
 */
export function sanitizeSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (!isRecord(breadcrumb)) return null;

  const candidates = [breadcrumb.type, breadcrumb.category].filter(
    (value): value is string => typeof value === "string",
  );
  const kind = candidates.find((value) => ALLOWED_BREADCRUMB_TYPES.has(value));
  if (!kind) return null;

  const inputData = isRecord(breadcrumb.data) ? breadcrumb.data : {};
  const data: Record<string, string | number> = {};

  const methodRaw = inputData.method ?? inputData["http.request.method"];
  if (typeof methodRaw === "string") {
    const method = methodRaw.toUpperCase();
    if (SAFE_HTTP_METHODS.has(method)) data.method = method;
  }

  const statusRaw =
    inputData.status_code ?? inputData.statusCode ?? inputData["http.response.status_code"];
  if (
    typeof statusRaw === "number" &&
    Number.isInteger(statusRaw) &&
    statusRaw >= 100 &&
    statusRaw <= 599
  ) {
    data.status_code = statusRaw;
  }

  const urlRaw = inputData.url ?? inputData["url.full"] ?? inputData["http.url"];
  if (typeof urlRaw === "string") data.url = sanitizeSentryPath(urlRaw);

  const fromRaw = inputData.from;
  if (typeof fromRaw === "string") data.from = sanitizeSentryPath(fromRaw);

  const toRaw = inputData.to;
  if (typeof toRaw === "string") data.to = sanitizeSentryPath(toRaw);

  const sanitized: Breadcrumb = { type: kind, category: kind };
  if (isBreadcrumbLevel(breadcrumb.level)) sanitized.level = breadcrumb.level;
  if (typeof breadcrumb.timestamp === "number" && Number.isFinite(breadcrumb.timestamp)) {
    sanitized.timestamp = breadcrumb.timestamp;
  }

  let message: string | undefined;
  if (kind === "navigation") {
    if (data.from || data.to) message = `${data.from ?? "/"} -> ${data.to ?? "/"}`;
  } else if (data.method || data.url) {
    message = [data.method, data.url].filter(Boolean).join(" ");
  }
  if (!message) {
    const fallback = sanitizeSentryText(breadcrumb.message, 200);
    if (fallback) message = fallback;
  }
  if (message) sanitized.message = message;
  if (Object.keys(data).length > 0) sanitized.data = data;

  return sanitized;
}

const SENSITIVE_ATTRIBUTE_KEY_PATTERN =
  /(?:^|[._-])(?:host|hostname|header|headers|cookie|cookies|body|payload|query|db|database|sql|gen[_-]?ai|mcp|user|input|output|email|phone|mobile|whatsapp|address|name|child|student|member|parent|guardian|contact|secret[_-]?access[_-]?key|access[_-]?key(?:[_-]?id)?|accesskey|api[_-]?key(?:[_-]?id)?|apikey|security[_-]?token|session[_-]?token|token|secret|password|authorization|session|jwt|dsn|credential|signature|x-amz|profile|replay|feedback|ip)(?:$|[._-])/i;
const PATH_LIKE_ATTRIBUTE_KEY_PATTERN = /(?:^|[._-])(?:url|uri|path|target|route)(?:$|[._-])/i;

function sanitizeAttributeValue(key: string, value: unknown): unknown {
  if (typeof value === "string") {
    return PATH_LIKE_ATTRIBUTE_KEY_PATTERN.test(key) || /^https?:\/\//i.test(value)
      ? sanitizeSentryPath(value, MAX_SPAN_ATTRIBUTE_LENGTH)
      : sanitizeSentryText(value, MAX_SPAN_ATTRIBUTE_LENGTH);
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (typeof entry === "string") return sanitizeSentryText(entry, 200);
        if (typeof entry === "number") return Number.isFinite(entry) ? entry : undefined;
        if (typeof entry === "boolean") return entry;
        return undefined;
      })
      .filter(isDefined);
  }
  if (isRecord(value) && "value" in value) {
    const keys = Object.keys(value);
    if (keys.every((entry) => entry === "value" || entry === "unit" || entry === "type")) {
      const inner = sanitizeAttributeValue(key, value.value);
      if (inner === undefined) return undefined;
      const attribute: UnknownRecord = { value: inner };
      if (typeof value.unit === "string" && /^[A-Za-z0-9._-]{1,24}$/.test(value.unit)) {
        attribute.unit = value.unit;
      }
      if (typeof value.type === "string" && /^[A-Za-z0-9._-]{1,24}$/.test(value.type)) {
        attribute.type = value.type;
      }
      return attribute;
    }
  }
  return undefined;
}

function sanitizeSentryAttributes(input: unknown): Record<string, unknown> | undefined {
  if (!isRecord(input)) return undefined;
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(input)) {
    if (count >= MAX_SPAN_ATTRIBUTES) break;
    if (!key || key.length > 100 || SENSITIVE_ATTRIBUTE_KEY_PATTERN.test(key)) continue;
    const cleanKey = key.replace(/[^A-Za-z0-9_.:/-]/g, "_");
    const sanitized = sanitizeAttributeValue(cleanKey, value);
    if (sanitized === undefined) continue;
    out[cleanKey] = sanitized;
    count += 1;
  }
  return out;
}

const SAFE_IDENTIFIER = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_TOKEN = /^[A-Za-z0-9_.:/-]{1,120}$/;

function sanitizeSpanName(input: unknown): string {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return "span";
  const match = /^(?:HTTP\s+)?(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)$/i.exec(raw);
  if (match) {
    return `${match[1].toUpperCase()} ${sanitizeSentryPath(match[2], 250)}`;
  }
  return sanitizeSentryText(raw, 250) || "span";
}

/**
 * Sanitizes a streamed span. Only structural identifiers and allowlisted,
 * sanitized attributes are kept; links and all host/header/cookie/body/query/
 * database/genAI/user/input/output attributes are dropped.
 */
export function sanitizeSentrySpan(span: SentrySpanPayload): SentrySpanPayload {
  if (!isRecord(span)) return span;

  const attributes = (sanitizeSentryAttributes(span.attributes) ?? {}) as SentrySpanPayload["attributes"];
  const sanitized: SentrySpanPayload = {
    trace_id: typeof span.trace_id === "string" && SAFE_IDENTIFIER.test(span.trace_id)
      ? span.trace_id
      : "",
    span_id: typeof span.span_id === "string" && SAFE_IDENTIFIER.test(span.span_id)
      ? span.span_id
      : "",
    name: sanitizeSpanName(span.name),
    start_timestamp:
      typeof span.start_timestamp === "number" && Number.isFinite(span.start_timestamp)
        ? span.start_timestamp
        : 0,
    status: span.status === "error" ? "error" : "ok",
    is_segment: Boolean(span.is_segment),
    attributes,
  };

  if (typeof span.parent_span_id === "string" && SAFE_IDENTIFIER.test(span.parent_span_id)) {
    sanitized.parent_span_id = span.parent_span_id;
  }
  if (typeof span.end_timestamp === "number" && Number.isFinite(span.end_timestamp)) {
    sanitized.end_timestamp = span.end_timestamp;
  }
  return sanitized;
}

/**
 * Protects logs even though automatic console capture is not enabled. Only an
 * explicit Sentry.logger call could reach this, and its message and attributes
 * are sanitized the same way as errors and spans.
 */
export function sanitizeSentryLog(log: Log): Log | null {
  if (!isRecord(log) || !isLogLevel(log.level)) return null;

  const sanitized: Log = {
    level: log.level,
    message: sanitizeSentryText(log.message, DEFAULT_MAX_TEXT_LENGTH),
  };
  const attributes = sanitizeSentryAttributes(log.attributes);
  if (attributes && Object.keys(attributes).length > 0) sanitized.attributes = attributes;
  if (typeof log.severityNumber === "number" && Number.isFinite(log.severityNumber)) {
    sanitized.severityNumber = log.severityNumber;
  }
  return sanitized;
}

function sanitizeStackFrame(frame: unknown): UnknownRecord | undefined {
  if (!isRecord(frame)) return undefined;
  const out: UnknownRecord = {};

  const filename = sanitizeFrameFilename(frame.filename);
  if (filename) out.filename = filename;
  if (typeof frame.function === "string") {
    const sanitizedFunction = sanitizeSentryText(frame.function, 120);
    if (sanitizedFunction) out.function = sanitizedFunction;
  }
  if (typeof frame.module === "string") {
    const moduleName = sanitizeFrameFilename(frame.module, 200);
    if (moduleName) out.module = moduleName;
  }
  if (typeof frame.platform === "string" && /^[a-z0-9._-]{1,24}$/i.test(frame.platform)) {
    out.platform = frame.platform;
  }
  if (typeof frame.lineno === "number" && Number.isFinite(frame.lineno)) {
    out.lineno = Math.max(0, Math.trunc(frame.lineno));
  }
  if (typeof frame.colno === "number" && Number.isFinite(frame.colno)) {
    out.colno = Math.max(0, Math.trunc(frame.colno));
  }
  if (typeof frame.in_app === "boolean") out.in_app = frame.in_app;
  if (typeof frame.debug_id === "string" && /^[0-9a-f-]{8,64}$/i.test(frame.debug_id)) {
    out.debug_id = frame.debug_id;
  }
  if (
    typeof frame.instruction_addr === "string" &&
    /^0x[0-9a-f]{1,32}$/i.test(frame.instruction_addr)
  ) {
    out.instruction_addr = frame.instruction_addr;
  }
  if (typeof frame.addr_mode === "string" && /^[a-z0-9._-]{1,24}$/i.test(frame.addr_mode)) {
    out.addr_mode = frame.addr_mode;
  }

  // abs_path, contexts, vars, module_metadata, and source context lines are
  // intentionally never copied.
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeException(exception: unknown): UnknownRecord | undefined {
  if (!isRecord(exception)) return undefined;
  const out: UnknownRecord = {};

  const type = sanitizeSentryText(exception.type, 120);
  if (type) out.type = type;
  const value = sanitizeSentryText(exception.value, 1000);
  if (value) out.value = value;

  if (typeof exception.module === "string") {
    const moduleName = sanitizeFrameFilename(exception.module, 200);
    if (moduleName) out.module = moduleName;
  }

  if (isRecord(exception.mechanism)) {
    const mechanism: UnknownRecord = {};
    if (
      typeof exception.mechanism.type === "string" &&
      /^[A-Za-z0-9_.:-]{1,80}$/.test(exception.mechanism.type)
    ) {
      mechanism.type = exception.mechanism.type;
    }
    if (typeof exception.mechanism.handled === "boolean") {
      mechanism.handled = exception.mechanism.handled;
    }
    if (Object.keys(mechanism).length > 0) out.mechanism = mechanism;
  }

  if (isRecord(exception.stacktrace) && Array.isArray(exception.stacktrace.frames)) {
    const frames = exception.stacktrace.frames
      .slice(-MAX_STACK_FRAMES)
      .map(sanitizeStackFrame)
      .filter(isDefined);
    if (frames.length > 0) out.stacktrace = { frames };
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeDebugImage(image: unknown): UnknownRecord | undefined {
  if (!isRecord(image)) return undefined;
  const out: UnknownRecord = {};

  if (
    typeof image.type === "string" &&
    /^(?:sourcemap|macho|wasm|elf|pe|pdb|proguard)$/i.test(image.type)
  ) {
    out.type = image.type;
  }
  const codeFile = sanitizeFrameFilename(image.code_file);
  if (codeFile) out.code_file = codeFile;
  if (typeof image.debug_id === "string" && /^[0-9a-f-]{8,64}$/i.test(image.debug_id)) {
    out.debug_id = image.debug_id;
  }
  const debugFile = sanitizeFrameFilename(image.debug_file);
  if (debugFile) out.debug_file = debugFile;
  if (typeof image.code_id === "string" && /^[0-9a-f-]{8,64}$/i.test(image.code_id)) {
    out.code_id = image.code_id;
  }
  if (typeof image.image_addr === "string" && /^0x[0-9a-f]{1,32}$/i.test(image.image_addr)) {
    out.image_addr = image.image_addr;
  }
  if (typeof image.image_size === "number" && Number.isFinite(image.image_size)) {
    out.image_size = image.image_size;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeDebugMeta(debugMeta: unknown): UnknownRecord | undefined {
  if (!isRecord(debugMeta) || !Array.isArray(debugMeta.images)) return undefined;
  const images = debugMeta.images
    .slice(0, MAX_DEBUG_IMAGES)
    .map(sanitizeDebugImage)
    .filter(isDefined);
  return images.length > 0 ? { images } : undefined;
}

function sanitizeStringContextValue(key: string, value: string): string {
  if (/(?:path|route|url)$/i.test(key)) return sanitizeSentryPath(value, 200);
  return sanitizeSentryText(value, 120);
}

function sanitizeTraceContext(context: unknown): UnknownRecord | undefined {
  if (!isRecord(context)) return undefined;
  const out: UnknownRecord = {};
  for (const key of ["trace_id", "span_id", "parent_span_id"] as const) {
    const value = context[key];
    if (typeof value === "string" && SAFE_IDENTIFIER.test(value)) out[key] = value;
  }
  for (const key of ["op", "status", "origin"] as const) {
    const value = context[key];
    if (typeof value === "string") {
      out[key] = SAFE_TOKEN.test(value) ? value : sanitizeSentryText(value, 80);
    }
  }
  if (typeof context.transaction === "string") {
    const transaction = sanitizeSentryText(context.transaction, 200);
    if (transaction) out.transaction = transaction;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeNextjsContext(context: unknown): UnknownRecord | undefined {
  if (!isRecord(context)) return undefined;
  const out: UnknownRecord = {};
  const allowedKeys = [
    "routePath",
    "routeType",
    "routerKind",
    "renderSource",
    "revalidateReason",
    "route",
    "requestPath",
    "renderType",
    "isAppPath",
    "isServerAction",
  ];
  for (const key of allowedKeys) {
    const value = context[key];
    if (typeof value === "string") {
      const sanitized = sanitizeStringContextValue(key, value);
      if (sanitized) out[key] = sanitized;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === "boolean") {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeRuntimeContext(context: unknown): UnknownRecord | undefined {
  if (!isRecord(context)) return undefined;
  const out: UnknownRecord = {};
  for (const key of ["name", "version"] as const) {
    const value = context[key];
    if (typeof value === "string") {
      const sanitized = sanitizeSentryText(value, 80);
      if (sanitized) out[key] = sanitized;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeEventContexts(contexts: unknown): UnknownRecord | undefined {
  if (!isRecord(contexts)) return undefined;
  const out: UnknownRecord = {};
  const trace = sanitizeTraceContext(contexts.trace);
  if (trace) out.trace = trace;
  const nextjs = sanitizeNextjsContext(contexts.nextjs);
  if (nextjs) out.nextjs = nextjs;
  const runtime = sanitizeRuntimeContext(contexts.runtime);
  if (runtime) out.runtime = runtime;
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeStaticSpan(span: unknown): UnknownRecord | undefined {
  if (!isRecord(span)) return undefined;
  const out: UnknownRecord = {};

  for (const key of ["span_id", "trace_id", "parent_span_id", "segment_id"] as const) {
    const value = span[key];
    if (typeof value === "string" && SAFE_IDENTIFIER.test(value)) out[key] = value;
  }
  if (typeof span.op === "string") out.op = sanitizeSentryText(span.op, 80);
  if (typeof span.description === "string") {
    out.description = sanitizeSentryText(span.description, 300);
  }
  if (typeof span.start_timestamp === "number" && Number.isFinite(span.start_timestamp)) {
    out.start_timestamp = span.start_timestamp;
  }
  if (typeof span.timestamp === "number" && Number.isFinite(span.timestamp)) {
    out.timestamp = span.timestamp;
  }
  if (typeof span.status === "string") out.status = sanitizeSentryText(span.status, 40);
  if (typeof span.origin === "string") out.origin = sanitizeSentryText(span.origin, 80);
  if (typeof span.is_segment === "boolean") out.is_segment = span.is_segment;
  const data = sanitizeSentryAttributes(span.data);
  if (data && Object.keys(data).length > 0) out.data = data;
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeEvent(event: unknown): Event | null {
  if (!isRecord(event)) return null;

  const eventType = event.type;
  if (eventType !== undefined && eventType !== "transaction") return null;

  const out: Event = {};

  if (typeof event.event_id === "string" && /^[0-9a-f]{8,64}$/i.test(event.event_id)) {
    out.event_id = event.event_id;
  }
  if (typeof event.timestamp === "number" && Number.isFinite(event.timestamp)) {
    out.timestamp = event.timestamp;
  }
  if (typeof event.start_timestamp === "number" && Number.isFinite(event.start_timestamp)) {
    out.start_timestamp = event.start_timestamp;
  }
  if (isBreadcrumbLevel(event.level)) out.level = event.level;
  if (typeof event.platform === "string" && /^[A-Za-z0-9._-]{1,40}$/.test(event.platform)) {
    out.platform = event.platform;
  }
  if (typeof event.release === "string" && /^[A-Za-z0-9._@+/-]{1,120}$/.test(event.release)) {
    out.release = event.release;
  }
  if (typeof event.dist === "string" && /^[A-Za-z0-9._-]{1,40}$/.test(event.dist)) {
    out.dist = event.dist;
  }
  if (typeof event.environment === "string") {
    const environment = sanitizeSentryText(event.environment, 40);
    if (environment) out.environment = environment;
  }
  if (typeof event.logger === "string") {
    const logger = sanitizeSentryText(event.logger, 80);
    if (logger) out.logger = logger;
  }
  if (typeof event.transaction === "string") {
    const rawTransaction = event.transaction.trim();
    const transaction = /^(?:\/|https?:\/\/)/i.test(rawTransaction)
      ? sanitizeSentryPath(rawTransaction, 200)
      : sanitizeSentryText(rawTransaction, 200);
    if (transaction) out.transaction = transaction;
  }
  if (eventType === "transaction") out.type = "transaction";

  if (typeof event.message === "string") {
    const message = sanitizeSentryText(event.message, 1000);
    if (message) out.message = message;
  }
  if (isRecord(event.logentry)) {
    const message = sanitizeSentryText(event.logentry.message, 1000);
    if (message) out.logentry = { message };
  }

  if (isRecord(event.sdk)) {
    const sdk: UnknownRecord = {};
    if (typeof event.sdk.name === "string" && /^[A-Za-z0-9._/-]{1,80}$/.test(event.sdk.name)) {
      sdk.name = event.sdk.name;
    }
    if (
      typeof event.sdk.version === "string" &&
      /^[A-Za-z0-9._+-]{1,40}$/.test(event.sdk.version)
    ) {
      sdk.version = event.sdk.version;
    }
    if (Object.keys(sdk).length > 0) out.sdk = sdk as Event["sdk"];
  }

  if (isRecord(event.exception) && Array.isArray(event.exception.values)) {
    const values = event.exception.values
      .slice(0, MAX_EXCEPTIONS)
      .map(sanitizeException)
      .filter(isDefined);
    if (values.length > 0) out.exception = { values };
  }

  const contexts = sanitizeEventContexts(event.contexts);
  if (contexts) out.contexts = contexts as Event["contexts"];

  const debugMeta = sanitizeDebugMeta(event.debug_meta);
  if (debugMeta) out.debug_meta = debugMeta as Event["debug_meta"];

  if (Array.isArray(event.breadcrumbs)) {
    const breadcrumbs = event.breadcrumbs
      .slice(-MAX_BREADCRUMBS)
      .map((breadcrumb) => sanitizeSentryBreadcrumb(breadcrumb as Breadcrumb))
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
    if (breadcrumbs.length > 0) out.breadcrumbs = breadcrumbs;
  }

  if (Array.isArray(event.spans)) {
    const spans = event.spans.map(sanitizeStaticSpan).filter(isDefined);
    if (spans.length > 0) out.spans = spans as unknown as Event["spans"];
  }

  // Deliberately omitted: user, request, server_name, extra, tags, modules,
  // threads, fingerprint, measurements, sdkProcessingMetadata, and all other
  // contexts (browser, os, device, culture, response, state, profile, etc.).

  if (!out.exception && !out.message && !out.logentry && out.type !== "transaction") {
    return null;
  }
  return out;
}

/** Allowlist reconstruction of an error event before it is sent to Sentry. */
export function sanitizeSentryEvent(event: ErrorEvent): ErrorEvent | null {
  if (!isRecord(event)) return null;
  return sanitizeEvent(event) as ErrorEvent | null;
}

/** Same reconstruction for transaction events when the SDK uses static spans. */
export function sanitizeSentryTransaction(
  event: SentryTransactionEvent,
): SentryTransactionEvent | null {
  if (!isRecord(event)) return null;
  return sanitizeEvent(event) as SentryTransactionEvent | null;
}
