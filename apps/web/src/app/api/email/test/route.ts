import { NextRequest, NextResponse } from 'next/server';
import { getMailTransporter } from '@/lib/email';
import { getCurrentSuperAdminSession } from '@/lib/authSession';
import { asNonEmptyString, escapeHtml, serverErrorResponse } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const session = await getCurrentSuperAdminSession();
    if (!session || !session.isSuperAdmin) {
      return NextResponse.json({ success: false, error: 'Unauthorized: Super Admin access required' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const to = asNonEmptyString(body?.to);
    const transporter = getMailTransporter();
    await transporter.verify();

    let messageId: string | null = null;
    if (to) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return NextResponse.json({ success: false, error: 'Invalid recipient email address.' }, { status: 400 });
      }
      const from = process.env.SMTP_FROM || process.env.SMTP_USER;
      if (!from) {
        return NextResponse.json({ success: false, error: 'SMTP sender address is not configured.' }, { status: 500 });
      }
      const info = await transporter.sendMail({
        from,
        to,
        subject: 'HomeSeva ERP SMTP Diagnostic Check',
        html: `<p>SMTP connectivity check succeeded for <strong>${escapeHtml(to)}</strong>.</p>`,
      });
      messageId = info.messageId || null;
    }

    return NextResponse.json({
      success: true,
      smtpConnected: true,
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      messageId,
      message: to ? 'Diagnostic email dispatched successfully.' : 'SMTP connection verified successfully.',
    });
  } catch (err: unknown) {
    return serverErrorResponse(err, 'email/test', 'SMTP connection check failed.');
  }
}
