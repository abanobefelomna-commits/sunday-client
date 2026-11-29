import nodemailer from 'nodemailer';

export type EmailPurpose = 'password_reset' | 'email_verification';

export interface EmailTransportLike {
  sendMail(mail: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<unknown>;
}

export interface SendEmailOptions {
  verificationUrl?: string;
  transport?: EmailTransportLike;
}

export async function sendOtpEmail(
  toEmail: string,
  code: string,
  purpose: EmailPurpose = 'password_reset',
  options?: SendEmailOptions,
): Promise<boolean> {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 465);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.MAIL_FROM || user || 'noreply@sunday-school.local';
  const ttlMinutes = Number(process.env.OTP_TTL_MINUTES || 10);

  if (!options?.transport && (!host || !user || !pass || !from)) {
    // Never print live OTPs or verification tokens in logs.
    console.warn(`[EmailService] SMTP is not fully configured; email skipped (${purpose}).`);
    return process.env.NODE_ENV !== 'production';
  }

  const isVerification = purpose === 'email_verification';
  const heading = isVerification ? 'تأكيد البريد الإلكتروني' : 'استعادة كلمة المرور';
  const description = isVerification
    ? 'استخدم الكود التالي لتأكيد بريدك الإلكتروني وتفعيل حسابك:'
    : 'استخدم الكود التالي لإكمال عملية استعادة كلمة المرور:';
  const verificationUrl =
    isVerification && options?.verificationUrl ? options.verificationUrl : null;

  const transporter: EmailTransportLike =
    options?.transport ??
    nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });

  const textLines = [
    `مرحبًا،`,
    ``,
    `كود ${heading} هو: ${code}`,
    `صلاحية الكود ${ttlMinutes} دقائق.`,
  ];
  if (verificationUrl) {
    textLines.push(``, `أو يمكنك التأكيد مباشرة عبر الرابط التالي:`, verificationUrl);
  }
  textLines.push(``, `إذا لم تطلب هذه العملية، يمكنك تجاهل الرسالة.`);
  const text = textLines.join('\n');

  const linkBlock = verificationUrl
    ? `<div style="text-align:center;margin:20px 0">
         <a href="${verificationUrl}" style="display:inline-block;padding:12px 24px;background:#1e3a8a;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold">
           تأكيد البريد الإلكتروني
         </a>
       </div>`
    : '';

  const html = `
    <div dir="rtl" style="font-family:Arial,sans-serif;max-width:520px;margin:auto;line-height:1.8;padding:20px;border:1px solid #e5e7eb;border-radius:12px;background:#ffffff">
      <h2 style="color:#1e3a8a;text-align:center">${heading} - مدارس الأحد</h2>
      <p style="color:#374151">${description}</p>
      <div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:16px;background:#f3f4f6;text-align:center;border-radius:8px;color:#111827;margin:20px 0">
        ${code}
      </div>
      ${linkBlock}
      <p style="color:#6b7280;font-size:14px">صلاحية الكود ${ttlMinutes} دقائق، ويمكن استخدامه مرة واحدة فقط.</p>
      <p style="color:#9ca3af;font-size:12px">إذا لم تطلب هذه العملية، يمكنك تجاهل هذه الرسالة بأمان.</p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from,
      to: toEmail,
      subject: `${heading} - مدارس الأحد`,
      text,
      html,
    });
    return true;
  } catch (error) {
    console.error('[EmailService] Failed to send email:', error instanceof Error ? error.name : 'UnknownError');
    return false;
  }
}

export async function sendVerificationEmail(
  toEmail: string,
  code: string,
  options?: SendEmailOptions,
): Promise<boolean> {
  return sendOtpEmail(toEmail, code, 'email_verification', options);
}
