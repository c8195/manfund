import assert from 'node:assert/strict';
import test from 'node:test';
import { canTransitionListing, validateHoldWindow, validateListingInput } from './marketplace.mjs';
import {
  buildMarketplaceSearchWhere,
  decodeMarketplaceCursor,
  encodeMarketplaceCursor,
  escapeLike,
  postgresMarketplace,
} from './postgres-marketplace.mjs';

test('validateListingInput enforces film resource types and blocks unrelated promotions', () => {
  assert.equal(validateListingInput({ resourceType: 'equipment', title: 'ARRI Alexa Mini', region: 'Hyderabad' }).resourceType, 'EQUIPMENT');
  assert.throws(() => validateListingInput({ resourceType: 'GADGET', title: 'Phone', region: 'Mumbai' }), /INVALID_RESOURCE_TYPE/);
  assert.throws(() => validateListingInput({ resourceType: 'SERVICE', title: 'Crypto loan offer', region: 'Delhi' }), /UNRELATED_PROMOTION_DENIED/);
});

test('validateHoldWindow rejects reversed windows and caps TTL', () => {
  const ok = validateHoldWindow({ startIso: '2026-12-25T10:00:00Z', endIso: '2026-12-26T10:00:00Z', ttlHours: 999 });
  assert.equal(ok.ttlHours, 168);
  assert.throws(() => validateHoldWindow({ startIso: '2026-12-26T10:00:00Z', endIso: '2026-12-25T10:00:00Z' }), /INVALID_HOLD_WINDOW/);
});

test('listing transitions follow DRAFT -> REVIEW -> PUBLISHED -> CLOSED', () => {
  assert.equal(canTransitionListing('DRAFT', 'PUBLISHED'), false);
  assert.equal(canTransitionListing('DRAFT', 'REVIEW'), true);
  assert.equal(canTransitionListing('REVIEW', 'PUBLISHED'), true);
  assert.equal(canTransitionListing('PUBLISHED', 'CLOSED'), true);
});

test('marketplace/search enforces resource_type allowlist, ESCAPE \\ LIKE escaping, and keyset cursor pagination', async () => {
  assert.equal(escapeLike('100%_test\\region'), '100\\%\\_test\\\\region');

  assert.throws(
    () => buildMarketplaceSearchWhere(new URLSearchParams({ type: "EQUIPMENT' OR 1=1--" })),
    /INVALID_RESOURCE_TYPE/,
  );
  assert.throws(
    () => buildMarketplaceSearchWhere(new URLSearchParams({ limit: '999' })),
    /INVALID_LIMIT/,
  );

  const built = buildMarketplaceSearchWhere(new URLSearchParams({
    region: '100%_Hydera\\bad',
    type: 'equipment',
    limit: '2',
  }));
  assert.equal(built.whereSql, "WHERE region ILIKE $1 ESCAPE '\\' AND resource_type = $2");
  assert.deepEqual(built.args, ['%100\\%\\_Hydera\\\\bad%', 'EQUIPMENT']);
  assert.equal(built.limit, 2);

  const seenQueries = [];
  const row1 = {
    id: '11111111-1111-4111-8111-111111111112',
    created_at: '2026-12-28T12:00:00.000Z',
    resource_type: 'EQUIPMENT',
    region: 'Hyderabad',
  };
  const row2 = {
    id: '11111111-1111-4111-8111-111111111111',
    created_at: '2026-12-28T11:00:00.000Z',
    resource_type: 'EQUIPMENT',
    region: 'Hyderabad',
  };
  const row3 = {
    id: '11111111-1111-4111-8111-111111111110',
    created_at: '2026-12-28T10:00:00.000Z',
    resource_type: 'EQUIPMENT',
    region: 'Hyderabad',
  };

  const mockPool = {
    async connect() {
      return {
        async query(sql, params = []) {
          seenQueries.push({ sql, params });
          if (sql.includes('FROM mf_marketplace.public_listings')) {
            return { rows: [row1, row2, row3] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };

  const [badStatus, badBody] = await postgresMarketplace(mockPool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ type: 'INVALID_KIND' }),
  });
  assert.equal(badStatus, 400);
  assert.equal(badBody.error, 'INVALID_RESOURCE_TYPE');

  const [status1, data1] = await postgresMarketplace(mockPool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ type: 'EQUIPMENT', region: 'Hydera_bad', limit: '2' }),
  });
  assert.equal(status1, 200);
  assert.equal(data1.listings.length, 2);
  assert.ok(data1.nextCursor);
  const decoded = decodeMarketplaceCursor(data1.nextCursor);
  assert.equal(decoded.id, row2.id);
  assert.equal(decoded.ts, row2.created_at);

  const [status2] = await postgresMarketplace(mockPool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({
      type: 'EQUIPMENT',
      region: 'Hydera_bad',
      limit: '2',
      cursor: encodeMarketplaceCursor({ createdAt: row2.created_at, id: row2.id }),
    }),
  });
  assert.equal(status2, 200);
  const page2Query = seenQueries.filter(q => q.sql.includes('FROM mf_marketplace.public_listings'))[1];
  assert.match(page2Query.sql, /\(created_at, id\) < \(\$3::timestamptz, \$4::uuid\)/);
  assert.match(page2Query.sql, /ESCAPE '\\'/);
});
