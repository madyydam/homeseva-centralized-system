import nodemailer from 'nodemailer';

/**
 * Enterprise Mail Transporter configuration
 * Uses Gmail SMTP with STARTTLS (Port 587) or SSL (Port 465)
 */
export function getMailTransporter() {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user,
      pass,
    },
    tls: {
      rejectUnauthorized: process.env.NODE_ENV === 'production',
    },
  });
}

export interface SendEmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  from?: string;
}

/**
 * Generic email dispatcher with robust error handling
 */
export async function sendEmail(options: SendEmailOptions): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    const transporter = getMailTransporter();
    const fromAddress = options.from || process.env.SMTP_FROM || `"HomeSeva ERP" <${process.env.SMTP_USER || 'no-reply@homeseva.internal'}>`;

    const info = await transporter.sendMail({
      from: fromAddress,
      to: Array.isArray(options.to) ? options.to.join(', ') : options.to,
      subject: options.subject,
      html: options.html,
      text: options.text || options.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    });

    return { success: true, messageId: info.messageId };
  } catch (err: any) {
    console.error('SMTP sendEmail error:', err);
    return { success: false, error: err?.message || 'Failed to dispatch email' };
  }
}

export interface MemberCredentialsEmailParams {
  to: string;
  memberName: string;
  companyName: string;
  subcompany?: string | undefined;
  role: string;
  email: string;
  businessSlug: string;
  passwordHint?: string | undefined;
  isReminderOnly?: boolean | undefined;
  loginUrl?: string | undefined;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeLoginUrl(rawUrl: string | undefined, fallbackBase: string): string {
  if (!rawUrl || !rawUrl.trim()) return fallbackBase;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:') {
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {}
  return fallbackBase;
}

/**
 * Dispatches an HTML-escaped onboarding / access reminder card email to staff members.
 * Never transmits permanent plaintext passwords or PINs over email (B78).
 */
export async function sendMemberWelcomeCredentialsEmail(params: MemberCredentialsEmailParams) {
  const {
    to,
    memberName,
    companyName,
    subcompany,
    role,
    email,
    passwordHint,
    isReminderOnly,
  } = params;

  const rawAppUrl = (process.env.NEXT_PUBLIC_APP_URL || '').trim();
  const appBase = rawAppUrl && !rawAppUrl.includes('localhost') && !rawAppUrl.includes('vercel.app') && rawAppUrl.startsWith('https://')
    ? rawAppUrl.replace(/\/+$/, '')
    : 'https://erphomeseva.tech';

  const loginUrl = sanitizeLoginUrl(params.loginUrl, appBase);
  const displayUrl = loginUrl.replace(/^https:\/\//, '');

  const safeMemberName = escapeHtml(memberName);
  const safeCompanyName = escapeHtml(companyName);
  const safeSubcompany = subcompany ? escapeHtml(subcompany) : '';
  const safeRole = escapeHtml(role);
  const safeEmail = escapeHtml(email);
  const safeLoginUrl = escapeHtml(loginUrl);
  const safeDisplayUrl = escapeHtml(displayUrl);
  const safeHint = escapeHtml(
    passwordHint ||
      (isReminderOnly
        ? 'Use your existing password and PIN, or ask your Super Administrator to issue a reset.'
        : 'Provided securely by your Super Administrator. Please change your password after signing in.')
  );

  const targetSubcompany = subcompany || companyName;
  const subject = isReminderOnly
    ? `HomeSeva ERP Access Reminder - ${targetSubcompany}`
    : `Welcome to HomeSeva ERP - ${targetSubcompany}`;
  const safeSubject = escapeHtml(subject);

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
  <style>
    body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; color: #0f172a; }
    .email-container { max-width: 620px; margin: 25px auto; background-color: #ffffff; border-radius: 24px; overflow: hidden; box-shadow: 0 20px 40px -15px rgba(15, 23, 42, 0.12), 0 0 0 1px rgba(226, 232, 240, 0.8); }
    .header-banner { background: linear-gradient(135deg, #1e3a8a 0%, #2563eb 50%, #4f46e5 100%); padding: 36px 32px 32px; color: #ffffff; }
    .brand-pill { display: inline-block; background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.3); padding: 5px 12px; border-radius: 9999px; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #ffffff; margin-bottom: 14px; }
    .banner-title { margin: 0; font-size: 24px; font-weight: 800; color: #ffffff; }
    .banner-subtitle { margin: 6px 0 0; font-size: 13.5px; color: #bfdbfe; }
    .content-body { padding: 32px; }
    .greeting { font-size: 15px; font-weight: 600; color: #334155; margin-bottom: 18px; line-height: 1.5; }
    .cred-card { background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 18px; padding: 22px 24px; margin: 20px 0; }
    .card-header-badge { margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #e2e8f0; }
    .company-title { font-size: 17px; font-weight: 800; color: #0f172a; }
    .subcompany-badge { display: inline-block; background: #e0e7ff; color: #3730a3; padding: 3px 10px; border-radius: 6px; font-size: 11.5px; font-weight: 700; margin-left: 8px; }
    .cred-grid { width: 100%; border-collapse: collapse; }
    .cred-grid td { padding: 9px 0; vertical-align: middle; }
    .cred-label { font-size: 11.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; width: 38%; }
    .cred-value { font-size: 14px; font-weight: 700; color: #0f172a; }
    .badge-role { display: inline-block; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; padding: 4px 12px; border-radius: 8px; font-size: 12.5px; font-weight: 800; }
    .cta-container { text-align: center; margin: 28px 0 16px; }
    .cta-btn { display: inline-block; background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%); color: #ffffff !important; text-decoration: none; font-size: 14px; font-weight: 800; padding: 13px 32px; border-radius: 12px; }
    .steps-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px 20px; margin: 20px 0; }
    .steps-title { font-size: 12px; font-weight: 800; color: #1e293b; margin: 0 0 8px; text-transform: uppercase; }
    .steps-list { margin: 0; padding-left: 18px; font-size: 12.5px; color: #475569; line-height: 1.6; }
    .footer { background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 22px 32px; text-align: center; font-size: 11px; color: #94a3b8; line-height: 1.6; }
    .signature { font-size: 11px; color: #64748b; font-style: italic; margin-top: 12px; text-align: center; }
  </style>
</head>
<body>
  <div class="email-container">
    <div class="header-banner">
      <div class="brand-pill">HOMESEVA ENTERPRISE ERP</div>
      <h1 class="banner-title">Welcome to ${safeCompanyName}</h1>
      <p class="banner-subtitle">${isReminderOnly ? 'Workspace access reminder from Super Administration.' : 'Your staff account has been configured on HomeSeva Central ERP.'}</p>
    </div>

    <div class="content-body">
      <div class="greeting">
        Hello <strong>${safeMemberName}</strong>,<br>
        ${isReminderOnly ? 'Here is a reminder of your assigned workspace details:' : 'Your staff account is active. For security, passwords and PINs are never sent in plain text over email.'}
      </div>

      <div class="cred-card">
        <div class="card-header-badge">
          <span class="company-title">${safeCompanyName}</span>
          ${safeSubcompany ? `<span class="subcompany-badge">${safeSubcompany}</span>` : ''}
        </div>

        <table class="cred-grid">
          <tr>
            <td class="cred-label">Company</td>
            <td class="cred-value"><strong>${safeCompanyName}</strong></td>
          </tr>
          ${safeSubcompany ? `
          <tr>
            <td class="cred-label">Subcompany</td>
            <td class="cred-value"><strong>${safeSubcompany}</strong></td>
          </tr>` : ''}
          <tr>
            <td class="cred-label">Role</td>
            <td class="cred-value"><span class="badge-role">${safeRole}</span></td>
          </tr>
          <tr>
            <td class="cred-label">Email</td>
            <td class="cred-value"><span style="font-family: monospace; color: #1e40af; font-size: 13.5px;">${safeEmail}</span></td>
          </tr>
          <tr>
            <td class="cred-label">Credentials</td>
            <td class="cred-value" style="font-size: 12.5px; color: #334155;">${safeHint}</td>
          </tr>
        </table>
      </div>

      <div class="cta-container">
        <a href="${safeLoginUrl}" class="cta-btn" target="_blank" rel="noopener noreferrer">
          Launch Workspace Portal &rarr;
        </a>
      </div>

      <div class="steps-card">
        <div class="steps-title">How to Sign In:</div>
        <ol class="steps-list">
          <li>Open browser and go to: <a href="${safeLoginUrl}" style="color: #2563eb; font-weight: 700; text-decoration: underline;">${safeDisplayUrl}</a></li>
          <li>Select your company: <strong>${safeCompanyName}</strong></li>
          <li>Select your role: <strong>${safeRole}</strong></li>
          <li>Enter your email: <strong>${safeEmail}</strong></li>
          <li>Sign in using the temporary password and PIN shared with you separately by your administrator, then update your password.</li>
        </ol>
      </div>
    </div>

    <div class="footer">
      <div><strong>Confidential Enterprise Document</strong></div>
      <div>This message was automatically dispatched by HomeSeva Central ERP on behalf of Super Administration.</div>
      <div class="signature">Regards, HomeSeva Administration</div>
    </div>
  </div>
</body>
</html>
  `.trim();

  return await sendEmail({
    to,
    subject,
    html,
  });
}
