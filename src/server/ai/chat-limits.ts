import type { ChatMessage } from './types.ts';

/**
 * Request-body and conversation-size limits for the assistant endpoint.
 *
 * The JSON body is read through a byte-counting stream instead of `req.json()`
 * so an oversized or malformed payload is rejected with a small Arabic error
 * instead of buffering unbounded data or surfacing a generic server error.
 */
export const MAX_CHAT_BODY_BYTES = 256 * 1024;
export const MAX_CHAT_MESSAGE_CHARS = 4000;
export const MAX_CHAT_TOTAL_CHARS = 20_000;

export type ChatBodyError = {
  ok: false;
  status: 400 | 413;
  code: string;
  message: string;
};

export type ChatBodyResult = { ok: true; body: unknown } | ChatBodyError;

function tooLarge(): ChatBodyError {
  return {
    ok: false,
    status: 413,
    code: 'REQUEST_TOO_LARGE',
    message: 'حجم الطلب أكبر من المسموح. اختصر الرسالة أو المرفقات وحاول مرة أخرى.',
  };
}

function invalidJson(): ChatBodyError {
  return {
    ok: false,
    status: 400,
    code: 'INVALID_JSON',
    message: 'صيغة الطلب غير صالحة.',
  };
}

export async function readLimitedJsonBody(
  req: Request,
  maxBytes = MAX_CHAT_BODY_BYTES,
): Promise<ChatBodyResult> {
  const declared = req.headers.get('content-length');
  if (declared) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > maxBytes) return tooLarge();
  }
  if (!req.body) return invalidJson();

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // The request stream may already be closed; the rejection stands.
        }
        return tooLarge();
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'REQUEST_READ_FAILED',
      message: 'تعذر قراءة الطلب.',
    };
  }

  try {
    const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.trim()) return invalidJson();
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return invalidJson();
  }
}

export type ChatLimitResult = {
  messages: ChatMessage[];
  clippedMessages: number;
  droppedMessages: number;
};

/**
 * Enforce message-level and conversation-level character caps without
 * rejecting an otherwise valid chat: long messages are clipped and the oldest
 * turns are dropped until the total fits.
 */
export function enforceChatLimits(
  messages: ChatMessage[],
  options: { maxMessageChars?: number; maxTotalChars?: number } = {},
): ChatLimitResult {
  const maxMessageChars = options.maxMessageChars ?? MAX_CHAT_MESSAGE_CHARS;
  const maxTotalChars = options.maxTotalChars ?? MAX_CHAT_TOTAL_CHARS;

  let clippedMessages = 0;
  const normalized: ChatMessage[] = messages.map((message) => {
    if (typeof message.content !== 'string') return message;
    if (message.content.length <= maxMessageChars) return { ...message };
    clippedMessages += 1;
    return { ...message, content: message.content.slice(0, maxMessageChars) };
  });

  let totalChars = normalized.reduce(
    (sum, message) => sum + (typeof message.content === 'string' ? message.content.length : 0),
    0,
  );

  let droppedMessages = 0;
  while (normalized.length > 1 && totalChars > maxTotalChars) {
    const removed = normalized.shift();
    if (!removed) break;
    totalChars -= typeof removed.content === 'string' ? removed.content.length : 0;
    droppedMessages += 1;
  }

  // A single remaining message is already below maxTotalChars whenever
  // maxTotalChars >= maxMessageChars; guard unusual custom options anyway.
  if (normalized.length === 1 && totalChars > maxTotalChars) {
    const only = normalized[0];
    if (typeof only.content === 'string') {
      normalized[0] = { ...only, content: only.content.slice(0, Math.max(0, maxTotalChars)) };
    }
  }

  return { messages: normalized, clippedMessages, droppedMessages };
}
