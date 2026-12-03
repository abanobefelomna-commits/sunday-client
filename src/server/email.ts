import { Resend } from 'resend';

export type EmailPurpose = 'password_reset' | 'email_verification' | 'login_2fa';

export function isEmailDeliveryConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim(),
  );
}

/**
 * Email delivery via Resend is temporarily paused until an official domain is
 * configured. Setting `EMAIL_DELIVERY_ENABLED=true` re-enables verification
 * emails and password-reset OTPs without changing any auth code.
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

  if (!apiKey || !from) {
    console.warn('[EmailService] Resend is not fully configured; no email was sent.');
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
    const { error } = await resend.emails.send({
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
