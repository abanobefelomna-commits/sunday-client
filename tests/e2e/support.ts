import { expect, type BrowserContext, type Page } from "@playwright/test";

/**
 * Deterministic auth/API harness for the locale + routing scenarios.
 *
 * The UI is exercised for real (server proxy, cookies, provider, direction),
 * while every `/api/**` response is mocked so the run never depends on a
 * production database, credentials, or seeded data.
 */
export const BASE_URL =
  process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${process.env.PLAYWRIGHT_PORT ?? 3105}`;

export const LOCALE_COOKIE = "ss_locale";
export const STORAGE_KEY = "sunday-school-locale";
export const SESSION_COOKIE = "ss_session";
export const ROLE_COOKIE = "ss_role";

export type MockRoleOption = {
  role: "priest" | "admin" | "class_leader" | "servant";
  services: Array<{ id: string; key: string; name: string }>;
  requiresServiceSelection: boolean;
};

/** Default for the existing scenarios: a plain servant with no service step. */
export const DEFAULT_ROLES: MockRoleOption[] = [
  { role: "servant", services: [], requiresServiceSelection: false },
];

export const TOKEN = "e2e-access-token";
export const REFRESHED_TOKEN = "e2e-refreshed-token";

export const USER = {
  id: "user-e2e",
  name: "Mina Samy",
  email: "mina@example.test",
  phone: "01000000000",
  role: "servant",
  servantRole: "خادم",
  grades: ["first"],
  classIds: ["class-1"],
  avatar: null,
};

export const CHURCH = { id: "church-e2e", slug: "e2e-church", name: "E2E Church" };

export const CLASSES = [
  {
    id: "class-1",
    name: "First Grade",
    grade: "first",
    academicYear: "2026",
    description: "Sunday class",
    image: null,
    isActive: true,
    sortOrder: 1,
    childrenCount: 14,
    servantsCount: 2,
  },
  {
    id: "class-2",
    name: "Second Grade",
    grade: "second",
    academicYear: "2026",
    description: null,
    image: null,
    isActive: true,
    sortOrder: 2,
    childrenCount: 12,
    servantsCount: 1,
  },
];

export const ANALYTICS = {
  filters: { from: "2026-10-15", to: "2026-11-13", classId: null },
  totals: {
    students: 42,
    activeClasses: 3,
    attendanceSessions: 8,
    childrenWithAttendance: 36,
    recordedRecords: 320,
    attendanceRate: 87.5,
  },
  distribution: { present: 260, absent: 30, late: 20, excused: 10, total: 320 },
  weekly: [
    { bucket: "2026-10-04", total: 40, present: 34, absent: 3, late: 2, excused: 1, rate: 85 },
    { bucket: "2026-10-11", total: 42, present: 37, absent: 2, late: 2, excused: 1, rate: 88.1 },
    { bucket: "2026-10-18", total: 38, present: 33, absent: 3, late: 1, excused: 1, rate: 86.8 },
    { bucket: "2026-10-25", total: 44, present: 39, absent: 2, late: 2, excused: 1, rate: 88.6 },
    { bucket: "2026-11-01", total: 41, present: 36, absent: 3, late: 1, excused: 1, rate: 87.8 },
    { bucket: "2026-11-08", total: 40, present: 35, absent: 2, late: 2, excused: 1, rate: 87.5 },
  ],
  monthly: [
    { bucket: "2026-09-01", total: 120, present: 100, absent: 10, late: 6, excused: 4, rate: 83.3 },
    { bucket: "2026-10-01", total: 160, present: 132, absent: 15, late: 8, excused: 5, rate: 82.5 },
    { bucket: "2026-11-01", total: 40, present: 35, absent: 2, late: 2, excused: 1, rate: 87.5 },
  ],
  classes: [
    {
      id: "class-1",
      name: "First Grade",
      grade: "first",
      students: 14,
      total: 110,
      present: 92,
      absent: 10,
      late: 5,
      excused: 3,
      openFollowUps: 2,
      rate: 83.6,
    },
    {
      id: "class-2",
      name: "Second Grade",
      grade: "second",
      students: 12,
      total: 0,
      present: 0,
      absent: 0,
      late: 0,
      excused: 0,
      openFollowUps: 0,
      rate: null,
    },
  ],
  followUps: {
    openCases: 6,
    inProgressCases: 3,
    overdueCases: 2,
    assignedCases: 8,
    unassignedCases: 1,
    resolvedInRange: 4,
    childrenWithOpenCases: 7,
    activitiesInRange: 12,
    workload: 9,
  },
};

export const FOLLOW_UPS = {
  data: [
    {
      id: "follow-up-1",
      childId: "child-1",
      classId: "class-1",
      servantId: null,
      ruleId: null,
      visitationId: null,
      status: "open",
      priority: "high",
      source: "manual",
      reason: "Attendance follow-up",
      dueDate: "2026-11-20",
      resolvedAt: null,
      resolutionNotes: null,
      createdAt: "2026-11-10T10:00:00.000Z",
      updatedAt: "2026-11-10T10:00:00.000Z",
      isOverdue: false,
      child: { id: "child-1", name: "Mark Adel" },
      class: { id: "class-1", name: "First Grade" },
      servant: null,
      activityCount: 0,
      lastActivityAt: null,
    },
  ],
  meta: {
    total: 1,
    page: 1,
    limit: 6,
    totalPages: 1,
    summary: { open: 6, inProgress: 3, overdue: 2, resolved: 4, total: 15 },
  },
};

export const CHILD_NAME = "Mark Adel Ibrahim Hanna";

export const CHILDREN = {
  data: [
    {
      id: "child-1",
      name: CHILD_NAME,
      birthDate: "2015-04-12",
      gender: "male" as const,
      address: "12 Nile Street",
      parentName: "Adel Hanna",
      parentPhone: "01000000001",
      phone: "01000000002",
      notes: null,
      avatar: null,
      classId: "class-1",
      class: { id: "class-1", name: "First Grade", grade: "first" },
      assignedServantId: "servant-1",
      assignedServant: { id: "servant-1", name: "Mina Samy" },
      createdAt: "2026-09-01T00:00:00.000Z",
    },
    {
      id: "child-2",
      name: "Mariam Adel Ibrahim Hanna",
      birthDate: "2016-08-20",
      gender: "female" as const,
      address: null,
      parentName: "Adel Hanna",
      parentPhone: "01000000001",
      phone: null,
      notes: null,
      avatar: null,
      classId: "class-1",
      class: { id: "class-1", name: "First Grade", grade: "first" },
      assignedServantId: "servant-1",
      assignedServant: { id: "servant-1", name: "Mina Samy" },
      createdAt: "2026-09-01T00:00:00.000Z",
    },
  ],
  total: 2,
  page: 1,
  limit: 50,
  totalPages: 1,
};

export const SERVANTS = {
  data: [
    {
      id: "servant-1",
      name: "Mina Samy",
      phone: "01000000000",
      email: "mina@example.test",
      role: "خادم",
      avatar: null,
      classes: [{ id: "class-1", name: "First Grade", grade: "first" }],
      createdAt: "2026-08-01T00:00:00.000Z",
    },
  ],
  total: 1,
};

export const FOLLOW_UP_CASE = FOLLOW_UPS.data[0];

export const FOLLOW_UP_DETAIL = {
  followUp: FOLLOW_UP_CASE,
  child: {
    id: "child-1",
    name: CHILD_NAME,
    classId: "class-1",
    className: "First Grade",
  },
  activities: [],
};

export const CHILD_PROFILE = {
  student: {
    id: "child-1",
    name: CHILD_NAME,
    birthDate: "2015-04-12",
    gender: "male",
    parentPhone: "01000000001",
    parentName: "Adel Hanna",
    address: "12 Nile Street",
    notes: null,
    phone: "01000000002",
    avatar: null,
    classId: "class-1",
    assignedServantId: "servant-1",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    class: { id: "class-1", name: "First Grade", grade: "first" },
    assignedServant: { id: "servant-1", name: "Mina Samy" },
    responsibleServants: [
      { id: "servant-1", name: "Mina Samy", phone: "01000000000", role: "خادم", avatar: null },
    ],
  },
  stats: {
    attendanceRate: 87.5,
    totalSessions: 8,
    present: 6,
    absent: 1,
    late: 1,
    excused: 0,
    absencesLast30: 1,
    currentStreak: 3,
    lastAttendanceDate: "2026-11-08",
    lastVisitDate: "2026-11-01",
    openFollowUps: 1,
    progressAverage: 78,
    progressEntries: 2,
  },
  attendance: [
    { id: "attendance-1", date: "2026-11-08", status: "present", notes: null, classId: "class-1", className: "First Grade" },
    { id: "attendance-2", date: "2026-11-01", status: "late", notes: "Traffic", classId: "class-1", className: "First Grade" },
    { id: "attendance-3", date: "2026-10-25", status: "absent", notes: null, classId: "class-1", className: "First Grade" },
  ],
  progress: [
    {
      id: "progress-1",
      subject: "Bible reading",
      level: "growing",
      score: 82,
      notes: "Reads confidently.",
      assessedAt: "2026-11-01",
      assessorName: "Mina Samy",
    },
  ],
  visitations: [
    {
      id: "visitation-1",
      date: "2026-11-01",
      type: "home_visit",
      status: "completed",
      notes: "Family encouraged.",
      followUpDate: "2026-12-01",
      servantName: "Mina Samy",
      servantId: "servant-1",
    },
  ],
  followUps: [FOLLOW_UP_CASE],
  notes: [
    {
      id: "note-1",
      visibility: "class",
      body: "Brings his Bible every week.",
      authorId: "user-e2e",
      authorName: "Mina Samy",
      createdAt: "2026-11-02T10:00:00.000Z",
      updatedAt: "2026-11-02T10:00:00.000Z",
    },
  ],
  activities: [],
  timeline: [
    {
      id: "timeline-1",
      type: "attendance",
      title: "Present",
      description: "First Grade",
      date: "2026-11-08",
      status: "present",
      href: null,
    },
  ],
  permissions: { canWrite: true, canViewPrivateNotes: true, manager: true },
};

export const CLASS_DETAIL = {
  ...CLASSES[0],
  leadServant: { id: "servant-1", name: "Mina Samy" },
  servants: [{ id: "servant-1", name: "Mina Samy", phone: "01000000000", role: "خادم" }],
  children: [
    { id: "child-1", name: CHILD_NAME, phone: "01000000002" },
    { id: "child-2", name: "Mariam Adel Ibrahim Hanna", phone: "" },
  ],
};

export const FRIDAY_PREP = {
  data: [
    {
      id: "prep-1",
      serverName: "Mina Samy",
      attendanceChecked: true,
      lessonTopic: "The Good Shepherd",
      prepDate: "2026-11-13",
      content: "Read John 10 and prepare a short activity.",
      submittedAt: "2026-11-13T18:00:00.000Z",
      status: "submitted",
    },
  ],
};

export const NEWS = {
  data: [
    {
      id: "news-1",
      title: "Sunday gathering",
      content: "This week's Sunday gathering starts at 9 AM.",
      image: null,
      isPinned: false,
      authorName: "E2E Church",
      authorRole: "admin",
      author: null,
      service: {
        id: "service-sunday",
        key: "sunday_school",
        name: "مدارس الأحد",
      },
      createdAt: "2026-11-12T08:00:00.000Z",
      updatedAt: "2026-11-12T08:00:00.000Z",
    },
  ],
  total: 1,
  page: 1,
  limit: 3,
  totalPages: 1,
  publishableServices: [],
};

export const NOTIFICATIONS = {
  data: [],
  meta: { total: 0, unread: 0, limit: 1 },
};

export const NOTIFICATION_PREFERENCES = {
  followUpAssigned: true,
  followUpOverdue: true,
  followUpCompleted: true,
  attendanceAlert: true,
};

export const TODAY = {
  today: "2026-12-30",
  absent: [],
  followUps: [],
  birthdays: [],
  attendanceSummary: {
    present: 17,
    absent: 2,
    late: 1,
    excused: 0,
    recorded: 20,
  },
  todayAbsent: [
    {
      id: "child-2",
      childId: "child-2",
      name: "Mariam Adel Ibrahim Hanna",
      className: "First Grade",
      parentPhone: "01000000001",
      date: "2026-12-30",
      avatar: null,
      hasAvatar: false,
      avatarVersion: null,
    },
    {
      id: "child-3",
      childId: "child-3",
      name: "Youhanna Tarek",
      className: "Second Grade",
      parentPhone: "01000000003",
      date: "2026-12-30",
      avatar: null,
      hasAvatar: false,
      avatarVersion: null,
    },
  ],
  servantAttendanceSummary: {
    present: 8,
    absent: 1,
    late: 1,
    excused: 0,
    recorded: 10,
  },
  todayAbsentServants: [
    {
      id: "servant-2",
      servantId: "servant-2",
      name: "Boutros Emad",
      role: "خادم",
      classId: "class-2",
      className: "Second Grade",
      classGrade: "second",
      date: "2026-12-30",
      avatar: null,
      hasAvatar: false,
      avatarVersion: null,
    },
  ],
};

export type MockUser = typeof USER & {
  permissions?: string[] | null;
  [key: string]: unknown;
};

type ApiMockOptions = {
  /** Return 401 for every authenticated data endpoint and for refresh. */
  expired?: boolean;
  /** Override the signed-in profile returned by auth and /api/auth/me. */
  user?: MockUser;
  /** Override the GET /api/children response. */
  children?: unknown;
  /** Override the GET /api/servants response. */
  servants?: unknown;
  /** Override the GET /api/today response. */
  today?: unknown;
  /** Initial follow-up cases for stateful PATCH/POST handling. */
  followUps?: Array<Record<string, unknown>>;
  /** Roles returned by GET /api/auth/select-role (defaults to a single servant role). */
  roles?: MockRoleOption[];
  /** Records every POST /api/auth/select-role body, in order. */
  onSelectRole?: (body: { role?: string; serviceKey?: string }) => void;
};

function json(body: unknown, status = 200) {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  };
}

export async function installApiMocks(page: Page, options: ApiMockOptions = {}) {
  const activeUser = options.user ?? USER;
  const followUpCases = (options.followUps ?? [FOLLOW_UP_CASE]).map((item) => ({
    ...item,
  }));

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();

    if (path === "/api/auth/login" || path === "/api/auth/register") {
      await route.fulfill(
        json({
          accessToken: TOKEN,
          user: activeUser,
          church: CHURCH,
          refreshToken: "e2e-refresh-token",
        }),
      );
      return;
    }

    if (path === "/api/auth/refresh") {
      await route.fulfill(
        options.expired
          ? json({ message: "Session expired" }, 401)
          : json({ accessToken: REFRESHED_TOKEN, user: activeUser, church: CHURCH }),
      );
      return;
    }

    if (path === "/api/auth/logout") {
      await route.fulfill(json({ message: "ok" }));
      return;
    }

    if (path === "/api/auth/select-role") {
      const roles = options.roles ?? DEFAULT_ROLES;
      if (method === "POST") {
        let body: { role?: string; serviceKey?: string } = {};
        try {
          body = (request.postDataJSON() as typeof body) ?? {};
        } catch {
          body = {};
        }
        options.onSelectRole?.(body);
        const entry = roles.find((item) => item.role === body.role);
        const serviceOk =
          !entry ||
          entry.role === "priest" ||
          entry.services.length === 0 ||
          (body.serviceKey
            ? entry.services.some((service) => service.key === body.serviceKey)
            : entry.services.length === 1);
        if (!entry || !serviceOk) {
          await route.fulfill(json({ message: "forbidden", code: "ROLE_NOT_ALLOWED" }, 403));
          return;
        }
        // The real server sets this HttpOnly cookie; the mock does the same.
        await page.context().addCookies([
          { name: ROLE_COOKIE, value: entry.role, url: BASE_URL, httpOnly: true, sameSite: "Lax" },
        ]);
        await route.fulfill(
          json({
            activeRole: entry.role,
            selectedServiceKey: entry.role === "priest" ? null : (body.serviceKey ?? entry.services[0]?.key ?? null),
            redirectTo: "/dashboard",
          }),
        );
        return;
      }
      await route.fulfill(
        json({ activeRole: null, availableRoles: roles, selectedServiceKey: null }),
      );
      return;
    }

    if (options.expired) {
      await route.fulfill(json({ message: "Session expired" }, 401));
      return;
    }

    if (path === "/api/analytics/overview") {
      await route.fulfill(json(ANALYTICS));
      return;
    }

    if (path === "/api/today" && method === "GET") {
      await route.fulfill(json(options.today ?? TODAY));
      return;
    }

    if (path === "/api/classes") {
      await route.fulfill(json(CLASSES));
      return;
    }

    if (path.startsWith("/api/classes/")) {
      await route.fulfill(json(CLASSES[0]));
      return;
    }

    if (path === "/api/children" && method === "GET") {
      await route.fulfill(json(options.children ?? CHILDREN));
      return;
    }

    if (path.startsWith("/api/children/") && method === "GET") {
      await route.fulfill(json(CHILD_PROFILE));
      return;
    }

    if (path === "/api/servants" && method === "GET") {
      await route.fulfill(json(options.servants ?? SERVANTS));
      return;
    }

    if (path.startsWith("/api/servants/") && method === "GET") {
      await route.fulfill(json(SERVANTS.data[0]));
      return;
    }

    if (path === "/api/follow-ups") {
      if (method === "POST") {
        await route.fulfill(json({ followUp: followUpCases[0] ?? FOLLOW_UP_CASE }));
        return;
      }
      const statusFilter = url.searchParams.get("status");
      const visible = followUpCases.filter((item) => {
        if (!statusFilter) return true;
        if (statusFilter === "active") {
          return item.status !== "resolved" && item.status !== "dismissed";
        }
        return item.status === statusFilter;
      });
      await route.fulfill(
        json({
          ...FOLLOW_UPS,
          data: visible,
          meta: {
            ...FOLLOW_UPS.meta,
            total: visible.length,
            totalPages: Math.max(1, Math.ceil(visible.length / FOLLOW_UPS.meta.limit)),
          },
        }),
      );
      return;
    }

    if (path === "/api/follow-ups/rules" && method === "GET") {
      await route.fulfill(json({ data: [] }));
      return;
    }

    const followUpMatch = path.match(/^\/api\/follow-ups\/([^/]+)$/);
    if (followUpMatch) {
      const id = followUpMatch[1];
      const item = followUpCases.find((entry) => entry.id === id);
      if (method === "PATCH") {
        if (!item) {
          await route.fulfill(json({ message: "Not found" }, 404));
          return;
        }
        let body: Record<string, unknown> = {};
        try {
          body = (request.postDataJSON() as Record<string, unknown>) ?? {};
        } catch {
          body = {};
        }
        Object.assign(item, body, { updatedAt: new Date().toISOString() });
        if (body.status === "resolved" && !("resolvedAt" in body)) {
          item.resolvedAt = new Date().toISOString();
        }
        await route.fulfill(json({ followUp: item }));
        return;
      }
      if (method === "GET") {
        await route.fulfill(
          json({
            ...FOLLOW_UP_DETAIL,
            followUp: item ?? FOLLOW_UP_DETAIL.followUp,
          }),
        );
        return;
      }
    }

    const followUpActivityMatch = path.match(/^\/api\/follow-ups\/([^/]+)\/activities$/);
    if (followUpActivityMatch && method === "POST") {
      const id = followUpActivityMatch[1];
      let body: Record<string, unknown> = {};
      try {
        body = (request.postDataJSON() as Record<string, unknown>) ?? {};
      } catch {
        body = {};
      }
      const activity = {
        id: `activity-e2e-${Date.now()}`,
        type: typeof body.type === "string" ? body.type : "note",
        title: typeof body.title === "string" ? body.title : "",
        notes: typeof body.notes === "string" ? body.notes : null,
        occurredAt: new Date().toISOString(),
        actorName: activeUser.name,
        actorId: activeUser.id,
      };
      const item = followUpCases.find((entry) => entry.id === id);
      if (item) {
        item.activityCount = Number(item.activityCount ?? 0) + 1;
        item.lastActivityAt = activity.occurredAt;
      }
      await route.fulfill(json({ activity }));
      return;
    }

    if (path === "/api/news") {
      await route.fulfill(json(NEWS));
      return;
    }

    if (path === "/api/notifications/preferences") {
      await route.fulfill(json(NOTIFICATION_PREFERENCES));
      return;
    }

    if (path === "/api/notifications") {
      await route.fulfill(json(method === "GET" ? NOTIFICATIONS : { message: "ok" }));
      return;
    }

    if (path === "/api/attendance/sessions") {
      await route.fulfill(json({ data: [], meta: { total: 0 } }));
      return;
    }

    if (path === "/api/auth/me") {
      // The real endpoint returns the user object directly (flat), including
      // the church payload. Returning `{ user }` here made `setStoredUser`
      // treat every refresh as a different account and wipe the offline cache.
      await route.fulfill(json({ ...activeUser, church: CHURCH }));
      return;
    }

    await route.fulfill(json({}));
  });
}

/**
 * Seeds the signed-in routing cookies. By default the role is already chosen,
 * so existing scenarios land on their page; pass `{ withRole: false }` to
 * exercise the role-first sign-in flow.
 */
export async function seedSession(
  context: BrowserContext,
  options: { withRole?: boolean } = {},
) {
  const cookies = [
    {
      name: SESSION_COOKIE,
      value: "1",
      url: BASE_URL,
      httpOnly: true,
      sameSite: "Lax" as const,
    },
  ];
  if (options.withRole !== false) {
    cookies.push({
      name: ROLE_COOKIE,
      value: "servant",
      url: BASE_URL,
      httpOnly: true,
      sameSite: "Lax" as const,
    });
  }
  await context.addCookies(cookies);
}

export async function seedLocalAuth(page: Page, token = TOKEN, user: MockUser = USER) {
  await page.addInitScript(
    ([tokenValue, userValue, church]) => {
      try {
        if (window.sessionStorage.getItem("__e2e_auth_seeded")) return;
        window.sessionStorage.setItem("__e2e_auth_seeded", "1");
        window.localStorage.setItem("ss_token", tokenValue);
        window.localStorage.setItem(
          "ss_user",
          JSON.stringify({ ...userValue, church }),
        );
        window.localStorage.setItem("ss_cache_tenant", church.slug);
      } catch {
        // Storage is best-effort; tests would fail loudly if it is unavailable.
      }
    },
    [token, user, CHURCH] as const,
  );
}

/**
 * Switches the public language picker, then signs in through the real login
 * form with mocked credentials. The routing cookie is added after the login
 * page rendered (the proxy would otherwise bounce it to the dashboard).
 */
export async function signInFromLanding(
  page: Page,
  context: BrowserContext,
  locale: "ar" | "en",
) {
  await context.clearCookies();
  await page.goto("/");
  const picker = page.locator(".ps-languagePicker select");
  await picker.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");

  await page.locator(".ps-headerActions .ps-loginButton").click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);

  await seedSession(context, { withRole: false });

  await page.locator("#identifier").fill("mina@example.test");
  await page.locator("#password").fill("password123");
  await page.locator('button[type="submit"]').click();
  // Sign-in order: Login -> Role -> (Service) -> Dashboard.
  await page.waitForURL(/\/select-role/);
  await page.locator('[data-role="servant"]').click();
  await page.waitForURL(/\/dashboard/);
}

/**
 * Samples the computed opacity of the first dashboard section from before
 * hydration. A normal-motion run must dip below 1 (it starts hidden); a
 * reduced-motion run must stay fully visible at every sample.
 */
export async function sampleMotion(page: Page) {
  await page.addInitScript(() => {
    const state = { min: 1, samples: 0 };
    (window as unknown as { __motionSample: typeof state }).__motionSample = state;
    const id = window.setInterval(() => {
      const element = document.querySelector("main section");
      if (!element) return;
      const opacity = Number.parseFloat(getComputedStyle(element).opacity);
      if (!Number.isFinite(opacity)) return;
      state.samples += 1;
      if (opacity < state.min) state.min = opacity;
    }, 16);
    window.addEventListener("pagehide", () => window.clearInterval(id));
  });
}
