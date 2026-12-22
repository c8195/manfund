import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('Phase L5 free events, capacity waitlist, .ics export, saved alerts & disabled licensed catalog gates', async t => {
  const db = await localPostgres(t, { auth: true });
  const app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());

  const call = async (path, body, token, expected) => {
    const res = await fetch((await app.getUrl()) + '/api/v1/' + path, {
      method: body !== null ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    return json;
  };

  const setup = async (sub, email, handle, name) => {
    const reg = await call('auth/register', { issuer: 'https://idp.synthetic.invalid/realms/manfund', audience: 'manfund-web-synthetic', subject: sub, email }, null, 201);
    const tok = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await call('auth/otp/issue', { phone: '+910000000044', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', { isAdultConfirmed: true, ageYears: 25, consents: [{ purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true }, { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true }] }, tok, 200);
    await call('profile/handles/reserve', { handle }, tok, 201);
    await call('profile/create', { stageName: name, bio: 'Synthetic bio' }, tok, 201);
    return { id: reg.account.accountId, tok };
  };

  const host = await setup('l5-host', 'h.l5@example.invalid', 'hostl5', 'Host L5');
  const u1 = await setup('l5-u1', 'u1.l5@example.invalid', 'user1l5', 'User 1');
  const u2 = await setup('l5-u2', 'u2.l5@example.invalid', 'user2l5', 'User 2');

  // MF-069..MF-077 / MF-099: ALL licensed external catalog gates default DISABLED
  const gates = await call('events/catalog-gates', null, null, 200);
  assert.equal(gates.gates.length, 8);
  assert.ok(gates.gates.every(g => g.enabled === false));

  // MF-061 / MF-062 / MF-064 / MF-065 / MF-068: Paid ticketing blocked, capacity=1 -> u2 WAITLISTED without private link
  await call('events/create', { title: 'Paid Gala', startsAt: '2026-12-28T10:00:00Z', endsAt: '2026-12-28T12:00:00Z', capacity: 10, ticketPrice: 100 }, host.tok, 403);
  const ev = await call('events/create', {
    title: 'Color Grading Meetup', startsAt: '2026-12-28T10:00:00Z', endsAt: '2026-12-28T12:00:00Z',
    capacity: 1, publicArea: 'Hyderabad', venuePrivate: 'Room 402 Secret', meetingUrl: 'https://meet.google.com/abc-defg-hij',
  }, host.tok, 201);
  const pubList = await call('events/list', null, null, 200);
  assert.equal(pubList.events.length, 1);
  assert.equal(JSON.stringify(pubList).includes('Room 402 Secret'), false);
  const r1 = await call('events/rsvp', { eventId: ev.id }, u1.tok, 200);
  assert.equal(r1.status, 'CONFIRMED');
  assert.equal(r1.meetingUrl, 'https://meet.google.com/abc-defg-hij');
  const r2 = await call('events/rsvp', { eventId: ev.id }, u2.tok, 200);
  assert.equal(r2.status, 'WAITLISTED');
  assert.equal(r2.meetingUrl, null);
  const ics = await call(`events/ics?eventId=${ev.id}`, null, null, 200);
  assert.match(ics.ics, /BEGIN:VCALENDAR/);

  // MF-159 / MF-077: Saved alert + attribution takedown
  await call('events/alerts', { label: 'Hyderabad DP', queryText: 'cinematographer', region: 'Hyderabad' }, u1.tok, 201);
  const td = await call('events/takedown', { sourceKey: 'TMDB_CATALOG', reason: 'Synthetic test correction request for attribution.' }, u2.tok, 201);
  assert.equal(td.status, 'OPEN');
});
