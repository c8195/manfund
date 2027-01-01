import { NextResponse } from 'next/server';

const ATPROTO_DID = 'did:web:manfund.synthetic.invalid';

export async function GET() {
  return new NextResponse(ATPROTO_DID, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
