import { NextResponse } from 'next/server';

const APPLE_APP_SITE_ASSOCIATION = {
  applinks: {
    apps: [],
    details: [
      {
        appIDs: ['0000000000.app.manfund.synthetic'],
        components: [
          { '/': '/u/*' },
          { '/': '/starter-packs/*' },
          { '/': '/collections/*' },
          { '/': '/l/*' },
          { '/': '/post/*' },
          { '/': '/articles/*' },
        ],
        paths: ['/u/*', '/starter-packs/*', '/collections/*', '/l/*', '/post/*', '/articles/*'],
      },
    ],
  },
  webcredentials: {
    apps: ['0000000000.app.manfund.synthetic'],
  },
};

export async function GET() {
  return NextResponse.json(APPLE_APP_SITE_ASSOCIATION, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
