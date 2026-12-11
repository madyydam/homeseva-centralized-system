import { NextResponse } from 'next/server';
import { APP_BUILD_VERSION } from '@/lib/appVersion';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { buildId: APP_BUILD_VERSION },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
      },
    }
  );
}
