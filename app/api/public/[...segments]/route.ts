import { NextResponse, after } from "next/server";
import { sanitizePublicSuccess } from "@/src/server/public-response";

import type { ChurchRegistrationInput } from "@/src/server/platform/churches";

// Provisioning runs after the registration response is sent, so the route
// needs room for tenant migrations and seeding.
export const maxDuration = 300;

type RouteContext = { params: Promise<{ segments: string[] }> };

function allowedPath(method: string, path: string): boolean {
  if (method === "GET") {
    return path === "churches" || path === "preview" || /^church-registrations\/[0-9a-f-]{36}\/status$/i.test(path);
  }
  if (method === "POST") {
    return path === "church-registrations"
      || path === "church-registrations/verify"
      || path === "church-code/lookup";
  }
  return false;
}

async function proxy(request: Request, context: RouteContext): Promise<Response> {
  const { segments } = await context.params;
  const path = segments.join("/");
  if (!allowedPath(request.method, path)) {
    return NextResponse.json({ code: "PUBLIC_ROUTE_NOT_FOUND" }, { status: 404 });
  }

  if (request.method === "GET") {
    const search = new URL(request.url).searchParams.get("search");
    if (search && search.length > 120) {
      return NextResponse.json({ code: "INVALID_REQUEST" }, { status: 400, headers: { "Cache-Control": "no-store" } });
    }
  }

  const contentType = request.headers.get("content-type");
  let body: ArrayBuffer | undefined;
  if (request.method === "POST") {
    if (!contentType?.toLowerCase().startsWith("application/json")) {
      return NextResponse.json({ code: "INVALID_REQUEST" }, { status: 415, headers: { "Cache-Control": "no-store" } });
    }
    const incomingBody = await request.arrayBuffer();
    if (incomingBody.byteLength > 64_000) {
      return NextResponse.json({ code: "REQUEST_TOO_LARGE" }, { status: 413, headers: { "Cache-Control": "no-store" } });
    }
    body = incomingBody;
  }

  const apiOrigin = (process.env.NEST_API_URL || process.env.NEXT_PUBLIC_API_URL || "").replace(/\/+$/, "");
  if (!apiOrigin) {
    if (request.method === "POST" && path === "church-code/lookup") {
      const { getRequestIp } = await import("@/src/server/security");
      const { rateLimitDurable } = await import("@/src/server/rate-limit");
      const ip = getRequestIp(request);
      const limit = await rateLimitDurable(`public-church-code-lookup:${ip}`, 20, 60 * 60);
      if (!limit.allowed) {
        return NextResponse.json(
          { message: "محاولات كثيرة. حاول مرة أخرى بعد قليل." },
          { status: 429, headers: { "Cache-Control": "no-store" } },
        );
      }

      let payload: unknown;
      try {
        payload = body ? JSON.parse(new TextDecoder().decode(body)) : null;
      } catch {
        return NextResponse.json({ code: "INVALID_REQUEST" }, { status: 400 });
      }
      const input = payload && typeof payload === "object" && !Array.isArray(payload)
        ? payload as { code?: unknown; slug?: unknown }
        : null;
      const code = typeof input?.code === "string" ? input.code.trim() : "";
      const slug = typeof input?.slug === "string" ? input.slug.trim().toLowerCase() : "";
      if ((!code && !slug) || (code && slug) || code.length > 64 || (slug && !/^[a-z0-9-]{2,63}$/.test(slug))) {
        return NextResponse.json({ code: "INVALID_REQUEST" }, { status: 400 });
      }

      // A code is resolved centrally so the server, not the client, decides
      // which church and role it authorizes.
      if (code) {
        let resolved;
        try {
          const { resolveRegistrationCode } = await import("@/src/server/platform/registration-codes");
          resolved = await resolveRegistrationCode(code);
        } catch (error) {
          console.error(
            "[PublicChurchCodeLookup] code resolution failed:",
            error instanceof Error ? error.name : "UnknownError",
          );
          return NextResponse.json(
            { code: "PUBLIC_LOOKUP_UNAVAILABLE", message: "تعذر التحقق من الرمز الآن. حاول مرة أخرى لاحقًا." },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
        if (!resolved) {
          return NextResponse.json(
            { message: "رمز التسجيل غير صالح أو منتهي الصلاحية أو تم استخدامه" },
            { status: 404, headers: { "Cache-Control": "no-store" } },
          );
        }
        return NextResponse.json(
          {
            church: { slug: resolved.churchSlug, name: resolved.churchName },
            registration: {
              purpose: resolved.purpose,
              role: resolved.role,
              className: resolved.purpose === "class_leader" ? resolved.className : null,
            },
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      const { platformQueryOne } = await import("@/src/server/platform/db");
      let church: {
        slug: string;
        name: string;
        city: string | null;
        verificationStatus: "verified" | "unverified" | "pending" | "rejected";
      } | null;
      try {
        church = await platformQueryOne(
          `SELECT c."slug", c."name", c."city", c."verificationStatus"
           FROM "churches" c
           WHERE c."slug" = $1 AND c."status" = 'active'
           LIMIT 1`,
          [slug],
        );
      } catch (error) {
        console.error(
          "[PublicChurchCodeLookup] database query failed:",
          error instanceof Error ? error.name : "UnknownError",
        );
        return NextResponse.json(
          { code: "PUBLIC_LOOKUP_UNAVAILABLE", message: "تعذر البحث عن الكنيسة الآن. حاول مرة أخرى لاحقًا." },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        );
      }
      if (!church) {
        return NextResponse.json(
          { message: "الكنيسة غير موجودة" },
          { status: 404, headers: { "Cache-Control": "no-store" } },
        );
      }
      return NextResponse.json(
        { church: { ...church, publicDescription: null } },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (request.method === "POST" && path === "church-registrations") {
      const { getRequestIp, rateLimitedResponse } = await import("@/src/server/security");
      const { rateLimitDurable } = await import("@/src/server/rate-limit");
      const { prepareChurchRegistration } = await import("@/src/server/platform/pending-registrations");
      const { verifyTurnstileToken } = await import("@/src/server/turnstile");
      const ip = getRequestIp(request);
      const limit = await rateLimitDurable(`church-registrations:${ip}`, 5, 15 * 60);
      if (!limit.allowed) {
        return rateLimitedResponse(limit.retryAfterSeconds);
      }
      const globalLimit = await rateLimitDurable("church-registrations:global", 60, 60 * 60);
      if (!globalLimit.allowed) {
        return rateLimitedResponse(globalLimit.retryAfterSeconds);
      }
      let payload: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = body ? JSON.parse(new TextDecoder().decode(body)) : {};
        payload = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
        if (!payload) throw new Error("invalid shape");
      } catch {
        return NextResponse.json({ message: "بيانات غير صالحة", code: "INVALID_REQUEST" }, { status: 400 });
      }
      const captcha = await verifyTurnstileToken({ token: payload.captchaToken, ip });
      if (!captcha.ok) {
        return NextResponse.json(
          { message: captcha.message, code: captcha.code },
          { status: captcha.status },
        );
      }
      try {
        // The church and provisioning job are only created after the admin
        // proves ownership of the email address through the verification link.
        const result = await prepareChurchRegistration({
          ...(payload as unknown as ChurchRegistrationInput),
          ip,
        });
        return NextResponse.json({
          pending: true,
          emailSent: result.emailSent,
          expiresAt: result.expiresAt,
        });
      } catch (err: unknown) {
        const status = (err as { status?: number }).status || 400;
        const message = err instanceof Error ? err.message : "فشل التسجيل";
        const code = (err as { code?: string }).code || "REGISTRATION_FAILED";
        return NextResponse.json({ message, code }, { status });
      }
    }

    if (request.method === "POST" && path === "church-registrations/verify") {
      const { getRequestIp, rateLimitedResponse } = await import("@/src/server/security");
      const { rateLimitDurable } = await import("@/src/server/rate-limit");
      const { verifyChurchRegistration } = await import("@/src/server/platform/pending-registrations");
      const ip = getRequestIp(request);
      const limit = await rateLimitDurable(`church-registration-verify:${ip}`, 20, 15 * 60);
      if (!limit.allowed) {
        return rateLimitedResponse(limit.retryAfterSeconds);
      }
      let token = "";
      try {
        const parsed: unknown = body ? JSON.parse(new TextDecoder().decode(body)) : {};
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          const value = (parsed as { token?: unknown }).token;
          if (typeof value === "string") token = value;
        }
      } catch {
        return NextResponse.json({ message: "بيانات غير صالحة", code: "INVALID_REQUEST" }, { status: 400 });
      }
      try {
        const result = await verifyChurchRegistration({ token, ip });

        // Start provisioning immediately after the response instead of making
        // the new church wait for the daily retry cron. The job is already
        // durably queued, so a failure here is safe: the cron retries it.
        after(async () => {
          try {
            const { provisionChurch } = await import("@/src/server/platform/provisioning");
            await provisionChurch(result.jobId, { type: "public", ip });
          } catch (error: unknown) {
            console.error(
              "[Provisioning] background start failed:",
              error instanceof Error ? error.name : "UnknownError",
            );
          }
        });

        return NextResponse.json({ jobId: result.jobId, provisioningToken: result.provisioningToken });
      } catch (err: unknown) {
        const status = (err as { status?: number }).status || 400;
        const message = err instanceof Error ? err.message : "فشل التحقق";
        const code = (err as { code?: string }).code || "VERIFICATION_FAILED";
        return NextResponse.json({ message, code }, { status });
      }
    }

    const matchStatus = path.match(/^church-registrations\/([0-9a-f-]{36})\/status$/i);
    if (request.method === "GET" && matchStatus) {
      const { platformQueryOne } = await import("@/src/server/platform/db");
      const { sha256Hex } = await import("@/src/server/platform/crypto");
      const { getRequestIp } = await import("@/src/server/security");
      const jobId = matchStatus[1];
      const provisioningToken = (request.headers.get("x-provisioning-token") || "").trim();
      if (!provisioningToken) {
        return NextResponse.json({ code: "PROVISIONING_TOKEN_REQUIRED" }, { status: 401 });
      }
      // The token hash binds provisioning status to the caller that started the job.
      const job = await platformQueryOne<{
        status: string;
        currentStep: string;
        attempts: number;
        maxAttempts: number;
        stale: boolean;
      }>(
        `SELECT "status", "currentStep", "attempts", "maxAttempts",
                ("status" = 'running' AND "lockedAt" < now() - interval '15 minutes') AS "stale"
         FROM "provisioning_jobs"
         WHERE "id" = $1 AND "provisioningTokenHash" = $2 LIMIT 1`,
        [jobId, sha256Hex(provisioningToken)],
      );
      if (!job) return NextResponse.json({ code: "NOT_FOUND" }, { status: 404 });
      const canRetry = job.status === "failed" && job.attempts < job.maxAttempts;
      if (canRetry || (job.stale && job.attempts < job.maxAttempts)) {
        // A failed attempt used to wait for the daily cron. The registering
        // user is already polling this endpoint, so use it to retry as soon
        // as the job's backoff has elapsed. claimJob is atomic, so concurrent
        // polls cannot start the same job twice.
        const retryIp = getRequestIp(request);
        after(async () => {
          try {
            const { provisionChurch } = await import("@/src/server/platform/provisioning");
            await provisionChurch(jobId, { type: "public", ip: retryIp });
          } catch (error: unknown) {
            console.error(
              "[Provisioning] retry start failed:",
              error instanceof Error ? error.name : "UnknownError",
            );
          }
        });
      }
      return NextResponse.json({
        status: job.status,
        canRetry,
        progress: job.status === "succeeded" ? 100 : job.status === "running" ? 50 : 20,
      });
    }

    if (request.method === "GET" && path === "preview") {
      const { getPreviewStatus } = await import("@/src/server/platform/preview");
      const preview = await getPreviewStatus();
      return NextResponse.json(preview);
    }

    if (request.method === "GET" && path === "churches") {
      const { listChurches } = await import("@/src/server/platform/churches");
      const search = new URL(request.url).searchParams.get("search");
      const result = await listChurches({ search, page: 1, limit: 100 });
      return NextResponse.json({
        data: result.data.map((c) => ({
          slug: c.slug,
          name: c.name,
          city: c.city,
          publicDescription: c.legalName,
          verificationStatus: c.verificationStatus,
        })),
      });
    }

    return NextResponse.json(
      { code: "PUBLIC_API_UNAVAILABLE", message: "The public platform service is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = new URL(`${apiOrigin}/api/public/${path}${incomingUrl.search}`);
  const headers = new Headers({ Accept: "application/json" });
  if (contentType) headers.set("Content-Type", contentType);
  for (const name of ["authorization", "x-provisioning-token"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  try {
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    const responseHeaders = new Headers({
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
    });
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) responseHeaders.set("Retry-After", retryAfter);
    if (!upstream.ok) {
      return NextResponse.json(
        { code: "PUBLIC_REQUEST_FAILED" },
        { status: upstream.status, headers: responseHeaders },
      );
    }
    const upstreamBody = await upstream.json().catch(() => null) as unknown;
    const safeBody = sanitizePublicSuccess(request.method, path, upstreamBody);
    if (!safeBody) {
      return NextResponse.json(
        { code: "PUBLIC_API_INVALID_RESPONSE" },
        { status: 502, headers: responseHeaders },
      );
    }
    return NextResponse.json(safeBody, { status: upstream.status, headers: responseHeaders });
  } catch {
    return NextResponse.json(
      { code: "PUBLIC_API_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const GET = proxy;
export const POST = proxy;
