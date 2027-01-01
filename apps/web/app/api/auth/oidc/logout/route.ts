import { NextRequest, NextResponse } from 'next/server';
import { executeOidcLogout } from '../../../../../lib/oidc-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const result = await executeOidcLogout(req);
  const res = NextResponse.json(result.body, { status: result.status });
  for (const cookieName of result.clearCookies) {
    res.cookies.set(cookieName, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: result.isHttps,
      path: '/',
      maxAge: 0,
    });
  }
  return res;
}
