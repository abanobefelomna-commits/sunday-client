import { Resend } from 'resend';

const EMAIL_SEND_TIMEOUT_MS = 15_000;

/**
 * The Resend SDK has no request timeout, so a stalled provider would hold the
 * caller (church registration, login verification) until the platform kills
 * the function. Fail fast instead; callers already treat a failed send as a
 * delivery failure and show a retry message.
 */
function sendWithTimeout(resend: Resend, payload: Parameters<Resend['emails']['send']>[0]) {
  return new Promise<Awaited<ReturnType<Resend['emails']['send']>>>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Object.assign(new Error('Email provider timed out'), { name: 'EmailTimeout' })),
      EMAIL_SEND_TIMEOUT_MS,
    );
    resend.emails.send(payload).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}


export type EmailPurpose = 'password_reset' | 'email_verification' | 'login_2fa';

export function isEmailDeliveryConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim(),
  );
}

/**
 * Email delivery stays disabled until the owner configures a verified sender
 * domain and explicitly enables delivery in the runtime environment.
 */
export function isEmailDeliveryActive(): boolean {
  return process.env.EMAIL_DELIVERY_ENABLED === 'true' && isEmailDeliveryConfigured();
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

export async function sendOtpEmail(
  toEmail: string,
  code: string,
  purpose: EmailPurpose = 'password_reset',
  link?: string,
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  const ttlMinutes = Number(process.env.OTP_TTL_MINUTES || 10);

  if (!isEmailDeliveryActive() || !apiKey || !from) {
    console.warn('[EmailService] Email delivery is disabled or not fully configured; no email was sent.');
    return false;
  }

  const copy: Record<EmailPurpose, { heading: string; description: string }> = {
    email_verification: {
      heading: 'تأكيد البريد الإلكتروني',
      description: 'استخدم الكود التالي لتأكيد بريدك الإلكتروني وتفعيل حسابك:',
    },
    password_reset: {
      heading: 'استعادة كلمة المرور',
      description: 'استخدم الكود التالي لإكمال عملية استعادة كلمة المرور:',
    },
    login_2fa: {
      heading: 'تأكيد تسجيل الدخول',
      description: 'استخدم الكود التالي لإكمال تسجيل الدخول. كلمة المرور وحدها لا تكفي:',
    },
  };
  const { heading, description } = copy[purpose];
  const safeHeading = escapeHtml(heading);
  const safeCode = escapeHtml(code);
  const safeLink = link ? escapeHtml(link) : undefined;

  const text = [
    'مرحبًا،',
    '',
    ...(link ? [`افتح رابط ${heading} التالي لإكمال العملية:`, link, ''] : []),
    `كود ${heading} هو: ${code}`,
    link ? 'يمكنك استخدام الرابط أو الكود، وكلاهما صالح مرة واحدة فقط.' : null,
    `صلاحية الكود ${ttlMinutes} دقائق.`,
    'إذا لم تطلب هذه العملية، يمكنك تجاهل الرسالة.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const html = `
    <div dir="rtl" style="font-family:Arial,sans-serif;max-width:520px;margin:auto;line-height:1.8;padding:20px;border:1px solid #e5e7eb;border-radius:12px;background:#ffffff">
      <h2 style="color:#1e3a8a;text-align:center">${safeHeading} - مدارس الأحد</h2>
      <p style="color:#374151">${escapeHtml(description)}</p>
      <div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:16px;background:#f3f4f6;text-align:center;border-radius:8px;color:#111827;margin:20px 0">
        ${safeCode}
      </div>
      ${
        safeLink
          ? `<p style="text-align:center;margin:24px 0">
               <a href="${safeLink}" style="display:inline-block;background:#1e3a8a;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold">تأكيد البريد الإلكتروني</a>
             </p>
             <p style="color:#6b7280;font-size:13px;word-break:break-all;text-align:center">${safeLink}</p>`
          : ''
      }
      <p style="color:#6b7280;font-size:14px">صلاحية الكود ${ttlMinutes} دقائق، ويمكن استخدامه مرة واحدة فقط.</p>
      <p style="color:#9ca3af;font-size:12px">إذا لم تطلب هذه العملية، يمكنك تجاهل هذه الرسالة بأمان.</p>
    </div>
  `;

  try {
    const resend = new Resend(apiKey);
    const { error } = await sendWithTimeout(resend, {
      from,
      to: toEmail,
      subject: `${heading} - مدارس الأحد`,
      text,
      html,
    });

    if (error) {
      console.error('[EmailService] Failed to send email:', error.name || 'ResendApiError');
      return false;
    }

    return true;
  } catch (error) {
    console.error(
      '[EmailService] Failed to send email:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return false;
  }
}

export async function sendVerificationEmail(
  toEmail: string,
  code: string,
  link?: string,
): Promise<boolean> {
  return sendOtpEmail(toEmail, code, 'email_verification', link);
}

/**
 * Send a single-use verification link before provisioning a newly registered
 * church tenant. Fails closed when email delivery is disabled/unconfigured.
 */
export async function sendChurchRegistrationVerificationEmail(input: {
  toEmail: string;
  churchName: string;
  verificationLink: string;
  ttlMinutes?: number;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();

  if (!isEmailDeliveryActive() || !apiKey || !from) {
    console.warn('[EmailService] Email delivery is disabled or not fully configured; church verification email was not sent.');
    return false;
  }

  const ttlMinutes = Math.max(5, Math.min(24 * 60, Math.floor(input.ttlMinutes ?? 60)));
  const safeChurchName = escapeHtml(input.churchName);
  const safeLink = escapeHtml(input.verificationLink);

  const text = [
    'مرحبًا،',
    '',
    `لتأكيد البريد الإلكتروني والبدء في تجهيز مساحة كنيسة "${input.churchName}" على منصة مدارس الأحد، افتح الرابط التالي:`,
    input.verificationLink,
    '',
    `الرابط صالح للاستخدام مرة واحدة فقط خلال ${ttlMinutes} دقيقة.`,
    'إذا لم تطلب تسجيل كنيسة، يمكنك تجاهل هذه الرسالة.',
  ].join('\n');

  const html = `
    <div dir="rtl" style="font-family:Arial,sans-serif;max-width:540px;margin:auto;line-height:1.8;padding:24px;border:1px solid #e5e7eb;border-radius:12px;background:#ffffff">
      <h2 style="color:#1e3a8a;text-align:center">تأكيد تسجيل الكنيسة - مدارس الأحد</h2>
      <p style="color:#374151">مرحبًا، لتأكيد بريدك الإلكتروني والبدء في تجهيز مساحة كنيسة <strong>${safeChurchName}</strong>، اضغط على الزر التالي:</p>
      <p style="text-align:center;margin:24px 0">
        <a href="${safeLink}" style="display:inline-block;background:#1e3a8a;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold">تأكيد البريد وتجهيز الكنيسة</a>
      </p>
      <p style="color:#6b7280;font-size:13px;word-break:break-all;text-align:center">${safeLink}</p>
      <p style="color:#6b7280;font-size:14px">الرابط صالح للاستخدام مرة واحدة فقط لمدة ${ttlMinutes} دقيقة.</p>
      <p style="color:#9ca3af;font-size:12px">إذا لم تطلب هذا التسجيل، يمكنك تجاهل هذه الرسالة بأمان.</p>
    </div>
  `;

  try {
    const resend = new Resend(apiKey);
    const { error } = await sendWithTimeout(resend, {
      from,
      to: input.toEmail,
      subject: 'تأكيد تسجيل الكنيسة - مدارس الأحد',
      text,
      html,
    });

    if (error) {
      console.error('[EmailService] Failed to send church verification email:', error.name || 'ResendApiError');
      return false;
    }

    return true;
  } catch (error) {
    console.error(
      '[EmailService] Failed to send church verification email:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return false;
  }
}

/**
 * Best-effort security alert to the owner-configured SUPER_ADMIN_ALERT_EMAIL
 * when a Super Admin sign-in succeeds. Contains no credentials or tokens.
 */
export async function sendSuperAdminLoginAlert(input: {
  at?: Date;
  ip?: string | null;
}): Promise<boolean> {
  const to = process.env.SUPER_ADMIN_ALERT_EMAIL?.trim();
  if (!to) return false;
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!isEmailDeliveryActive() || !apiKey || !from) return false;

  const time = (input.at ?? new Date()).toISOString();
  const ipText = input.ip && input.ip !== 'unknown' ? input.ip : 'غير معروف';
  const text = [
    'تم تسجيل دخول جديد إلى لوحة المدير العام (Super Admin).',
    '',
    `الوقت (UTC): ${time}`,
    `عنوان IP: ${ipText}`,
    '',
    'إذا لم تكن أنت من قام بهذا الدخول، غيّر كلمة المرور الرئيسية فورًا عبر مسار الاستعادة الآمن.',
  ].join('\n');

  try {
    const resend = new Resend(apiKey);
    const { error } = await sendWithTimeout(resend, {
      from,
      to,
      subject: 'تنبيه: تسجيل دخول جديد للمدير العام - مدارس الأحد',
      text,
      html: `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:520px;margin:auto;line-height:1.8;padding:20px;border:1px solid #e5e7eb;border-radius:12px;background:#ffffff">
        <h2 style="color:#b91c1c;text-align:center">تنبيه أمني: تسجيل دخول جديد</h2>
        <p style="color:#374151">تم تسجيل دخول جديد إلى لوحة المدير العام.</p>
        <p style="color:#374151"><strong>الوقت (UTC):</strong> ${escapeHtml(time)}<br/><strong>عنوان IP:</strong> ${escapeHtml(ipText)}</p>
        <p style="color:#6b7280;font-size:13px">إذا لم تكن أنت من قام بهذا الدخول، غيّر كلمة المرور الرئيسية فورًا.</p>
      </div>`,
    });
    if (error) {
      console.error('[EmailService] Failed to send Super Admin login alert:', error.name || 'ResendApiError');
      return false;
    }
    return true;
  } catch (error) {
    console.error(
      '[EmailService] Failed to send Super Admin login alert:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return false;
  }
}
