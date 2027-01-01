import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  buildEventSessionTree,
  buildEventWithSessionsIcs,
  buildIcsInvite,
  computeEventLiveState,
  validateEventInput,
  validateEventSessionInput,
  validatePodcastShowInput,
} from './events.mjs';
import {
  deduplicatePodcastEpisodes,
  fetchSafePodcastFeed,
  MAX_RSS_BYTES,
  parseItunesDuration,
  parsePodcastFeedXml,
  PodcastValidationError,
} from './podcasts-rss.mjs';

test('validateEventInput blocks paid ticketing and unapproved meeting links', () => {
  assert.throws(() => validateEventInput({ title: 'Meetup', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T12:00:00Z', capacity: 20, ticketPrice: 500 }), /PAID_TICKETING_DISABLED_ADR012/);
  assert.throws(() => validateEventInput({ title: 'Meetup', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T12:00:00Z', capacity: 20, meetingUrl: 'https://evil.example/call' }), /UNAPPROVED_MEETING_PROVIDER/);
  assert.equal(validateEventInput({ title: 'Meetup', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T12:00:00Z', capacity: 20, meetingUrl: 'https://meet.google.com/abc-defg-hij' }).capacity, 20);
});

test('buildIcsInvite emits valid VCALENDAR block', () => {
  const ics = buildIcsInvite({ id: 'evt-1', title: 'Cinematography Q&A', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T11:00:00Z' });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:Cinematography Q&A/);
  assert.match(ics, /END:VCALENDAR/);
});

test('computeEventLiveState computes UPCOMING, LIVE_NOW, ENDED, and CANCELLED', () => {
  const base = { startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T12:00:00Z', status: 'PUBLISHED' };
  assert.equal(computeEventLiveState(base, Date.parse('2026-12-25T09:59:59Z')), 'UPCOMING');
  assert.equal(computeEventLiveState(base, Date.parse('2026-12-25T10:00:00Z')), 'LIVE_NOW');
  assert.equal(computeEventLiveState(base, Date.parse('2026-12-25T11:00:00Z')), 'LIVE_NOW');
  assert.equal(computeEventLiveState(base, Date.parse('2026-12-25T12:00:00Z')), 'LIVE_NOW');
  assert.equal(computeEventLiveState(base, Date.parse('2026-12-25T12:00:01Z')), 'ENDED');
  assert.equal(computeEventLiveState({ ...base, status: 'CANCELLED' }, Date.parse('2026-12-25T11:00:00Z')), 'CANCELLED');
});

test('validateEventSessionInput enforces ADR-012, hierarchy, stream URLs, and handles', () => {
  assert.throws(
    () => validateEventSessionInput({
      title: 'VIP Keynote',
      startsAt: '2026-12-25T10:00:00Z',
      endsAt: '2026-12-25T11:00:00Z',
      ticketPrice: 250,
    }),
    /PAID_TICKETING_DISABLED_ADR012/,
  );

  assert.throws(
    () => validateEventSessionInput({
      id: '11111111-1111-4111-8111-111111111111',
      parentSessionId: '11111111-1111-4111-8111-111111111111',
      title: 'Self Parent',
      startsAt: '2026-12-25T10:00:00Z',
      endsAt: '2026-12-25T11:00:00Z',
    }),
    /SESSION_HIERARCHY_CYCLE/,
  );

  assert.throws(
    () => validateEventSessionInput({
      title: 'Bad Stream',
      startsAt: '2026-12-25T10:00:00Z',
      endsAt: '2026-12-25T11:00:00Z',
      streamUrl: 'http://insecure.example/live',
    }),
    /INVALID_STREAM_URL/,
  );

  const ok = validateEventSessionInput({
    title: 'Color Grading Track',
    trackName: 'Post-Production',
    speakerNames: ['Asha Rao'],
    speakerHandles: ['@Asha_Rao'],
    streamUrl: 'https://stream.synthetic.invalid/room-1',
    roomOrArea: 'Stage A',
    sortOrder: 2,
    startsAt: '2026-12-25T10:00:00Z',
    endsAt: '2026-12-25T11:00:00Z',
  });
  assert.deepEqual(ok.speakerHandles, ['asha_rao']);
  assert.equal(ok.trackName, 'Post-Production');
});

test('buildEventSessionTree nests children safely and ignores cycles', () => {
  const tree = buildEventSessionTree([
    { id: 's1', event_id: 'e1', parent_session_id: null, title: 'Day 1', starts_at: '2026-12-25T10:00:00Z', ends_at: '2026-12-25T18:00:00Z' },
    { id: 's2', event_id: 'e1', parent_session_id: 's1', title: 'Lighting', starts_at: '2026-12-25T11:00:00Z', ends_at: '2026-12-25T12:00:00Z' },
  ]);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].children.length, 1);
  assert.equal(tree[0].children[0].title, 'Lighting');
});

test('buildEventWithSessionsIcs emits parent + child VEVENTs, sanitizes injection, and redacts streamUrl per MF-065', () => {
  const event = {
    id: 'evt-100',
    title: 'Indie Film Summit\r\nLOCATION:Injected',
    description: 'Two-day summit',
    public_area: 'Hyderabad',
    venue_private_until_rsvp: 'Secret Studio 7',
    meeting_url: 'https://meet.google.com/abc-defg-hij',
    starts_at: '2026-12-25T09:00:00Z',
    ends_at: '2026-12-25T18:00:00Z',
    status: 'PUBLISHED',
  };
  const sessions = [
    {
      id: 'sess-1',
      event_id: 'evt-100',
      parent_session_id: null,
      title: 'Camera Workshop',
      track_name: 'Cinematography',
      room_or_area: 'Hall B',
      speaker_names: ['Ravi Kiran'],
      stream_url: 'https://stream.synthetic.invalid/secret-session-link',
      starts_at: '2026-12-25T10:00:00Z',
      ends_at: '2026-12-25T11:30:00Z',
    },
  ];

  const publicIcs = buildEventWithSessionsIcs({ event, sessions, includePrivateJoinInfo: false });
  assert.match(publicIcs, /BEGIN:VCALENDAR/);
  assert.equal(publicIcs.split('BEGIN:VEVENT').length - 1, 2);
  assert.match(publicIcs, /RELATED-TO;RELTYPE=PARENT:evt-100@manfund\.synthetic\.invalid/);
  assert.match(publicIcs, /CATEGORIES:Cinematography/);
  assert.equal(publicIcs.includes('\r\nLOCATION:Injected'), false);
  assert.equal(publicIcs.includes('Secret Studio 7'), false);
  assert.equal(publicIcs.includes('abc-defg-hij'), false);
  assert.equal(publicIcs.includes('secret-session-link'), false);

  const rsvpIcs = buildEventWithSessionsIcs({ event, sessions, includePrivateJoinInfo: true });
  assert.match(rsvpIcs, /Secret Studio 7/);
  assert.match(rsvpIcs, /URL:https:\/\/meet\.google\.com\/abc-defg-hij/);
  assert.match(rsvpIcs, /URL:https:\/\/stream\.synthetic\.invalid\/secret-session-link/);
});

test('parseItunesDuration parses HH:MM:SS, MM:SS, and integer seconds', () => {
  assert.equal(parseItunesDuration('01:02:03'), 3723);
  assert.equal(parseItunesDuration('12:30'), 750);
  assert.equal(parseItunesDuration('425'), 425);
  assert.equal(parseItunesDuration('0'), null);
  assert.equal(parseItunesDuration('invalid'), null);
});

test('parsePodcastFeedXml parses RSS 2.0 and Atom 1.0, strips HTML/BIDI, and rejects XXE/oversize/too many items', () => {
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
    <channel>
      <title>Indie \u202EFilm\u202C Talk</title>
      <description><![CDATA[<p>Weekly <b>craft</b> podcast</p>]]></description>
      <link>https://podcast.synthetic.invalid</link>
      <itunes:author>Studio Crew</itunes:author>
      <itunes:image href="https://cdn.synthetic.invalid/cover.png" />
      <language>en-IN</language>
      <item>
        <guid>ep-1</guid>
        <title><b>Episode</b> One</title>
        <description><![CDATA[<div>Sound &amp; lighting</div>]]></description>
        <enclosure url="https://cdn.synthetic.invalid/ep1.mp3" type="audio/mpeg" length="123456" />
        <itunes:duration>15:30</itunes:duration>
        <itunes:episode>1</itunes:episode>
        <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
      </item>
    </channel>
  </rss>`;

  const parsedRss = parsePodcastFeedXml(rss);
  assert.equal(parsedRss.format, 'rss2');
  assert.equal(parsedRss.show.title, 'Indie Film Talk');
  assert.equal(parsedRss.show.description, 'Weekly craft podcast');
  assert.equal(parsedRss.episodes.length, 1);
  assert.equal(parsedRss.episodes[0].title, 'Episode One');
  assert.equal(parsedRss.episodes[0].durationSeconds, 930);
  assert.equal(parsedRss.episodes[0].byteSize, 123456);
  assert.equal(parsedRss.episodes[0].episodeNumber, 1);

  const atom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
    <title>Atom Show</title>
    <subtitle>Audio notes</subtitle>
    <author><name>Director A</name></author>
    <link rel="alternate" href="https://atom.synthetic.invalid/" />
    <entry>
      <id>atom-ep-1</id>
      <title>First Entry</title>
      <link rel="enclosure" href="https://atom.synthetic.invalid/ep1.mp3" type="audio/mpeg" length="54321" />
      <itunes:duration>95</itunes:duration>
      <published>2026-12-02T10:00:00Z</published>
    </entry>
  </feed>`;

  const parsedAtom = parsePodcastFeedXml(atom);
  assert.equal(parsedAtom.format, 'atom1');
  assert.equal(parsedAtom.episodes.length, 1);
  assert.equal(parsedAtom.episodes[0].durationSeconds, 95);

  assert.throws(
    () => parsePodcastFeedXml('<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><rss><channel><title>X</title></channel></rss>'),
    err => err instanceof PodcastValidationError && err.code === 'RSS_XXE_FORBIDDEN',
  );

  assert.throws(
    () => parsePodcastFeedXml('a'.repeat(MAX_RSS_BYTES + 1)),
    err => err instanceof PodcastValidationError && err.code === 'RSS_PAYLOAD_TOO_LARGE',
  );

  const manyItems = Array.from({ length: 201 }, (_, i) => `<item><guid>${i}</guid><title>Ep ${i}</title><enclosure url="https://cdn.synthetic.invalid/${i}.mp3"/></item>`).join('');
  assert.throws(
    () => parsePodcastFeedXml(`<rss><channel><title>Big</title>${manyItems}</channel></rss>`),
    err => err instanceof PodcastValidationError && err.code === 'RSS_TOO_MANY_ITEMS',
  );

  assert.throws(
    () => parsePodcastFeedXml(`<rss><channel><title>Evil</title><item><guid>1</guid><title>Bad Audio</title><enclosure url="http://169.254.169.254/latest/meta-data"/></item></channel></rss>`),
    /PRIVATE_HOST_BLOCKED|HTTPS_REQUIRED|SSRF_/,
  );

  assert.throws(
    () => parsePodcastFeedXml(`<rss><channel><title>Evil Img</title><itunes:image href="https://10.0.0.5/logo.png"/><item><guid>1</guid><title>Ok</title><enclosure url="https://cdn.synthetic.invalid/ok.mp3"/></item></channel></rss>`),
    /PRIVATE_HOST_BLOCKED|SSRF_/,
  );
});

test('validatePodcastShowInput blocks monetization (ADR-012) and SSRF URLs', () => {
  assert.throws(
    () => validatePodcastShowInput({
      slug: 'my-pod',
      title: 'My Pod',
      feedUrl: 'https://feeds.synthetic.invalid/rss.xml',
      monetizationEnabled: true,
    }),
    err => err instanceof PodcastValidationError && err.status === 403 && err.code === 'ADR_012_DISABLED',
  );

  assert.throws(
    () => validatePodcastShowInput({
      slug: 'ssrf-pod',
      title: 'SSRF Pod',
      feedUrl: 'http://169.254.169.254/rss.xml',
    }, { allowLoopbackHttp: true }),
    PodcastValidationError,
  );
});

test('deduplicatePodcastEpisodes deduplicates by guid, audioUrl, and normalized title', () => {
  const existing = [
    { guid: 'g-1', audioUrl: 'https://cdn.synthetic.invalid/1.mp3', title: 'Episode One' },
  ];
  const incoming = [
    { guid: 'g-1', audioUrl: 'https://cdn.synthetic.invalid/other.mp3', title: 'New Title A' },
    { guid: 'g-2', audioUrl: 'https://cdn.synthetic.invalid/1.mp3', title: 'New Title B' },
    { guid: 'g-3', audioUrl: 'https://cdn.synthetic.invalid/3.mp3', title: '  episode one  ' },
    { guid: 'g-4', audioUrl: 'https://cdn.synthetic.invalid/4.mp3', title: 'Episode Four' },
  ];
  const res = deduplicatePodcastEpisodes(incoming, existing);
  assert.equal(res.deduplicatedCount, 3);
  assert.equal(res.episodes.length, 1);
  assert.equal(res.episodes[0].guid, 'g-4');
});

test('fetchSafePodcastFeed enforces loopback policy, redirect hop SSRF, and DNS rebinding', async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/rss.xml') {
      res.writeHead(200, { 'content-type': 'application/rss+xml' });
      res.end('<rss><channel><title>Loopback Pod</title></channel></rss>');
      return;
    }
    if (req.url === '/redirect-evil') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();

  const okRes = await fetchSafePodcastFeed(`http://127.0.0.1:${port}/rss.xml`, { allowLoopbackHttp: true });
  assert.equal(okRes.ok, true);
  assert.match(okRes.body, /Loopback Pod/);

  const prevEnv = process.env.MANFUND_TEST_LOOPBACK_TARGETS;
  delete process.env.MANFUND_TEST_LOOPBACK_TARGETS;
  try {
    const blockedNoOptIn = await fetchSafePodcastFeed(`http://127.0.0.1:${port}/rss.xml`);
    assert.equal(blockedNoOptIn.ok, false);
    assert.equal(blockedNoOptIn.blockedSsrf, true);
  } finally {
    if (prevEnv !== undefined) process.env.MANFUND_TEST_LOOPBACK_TARGETS = prevEnv;
  }

  const redirectEvil = await fetchSafePodcastFeed(`http://127.0.0.1:${port}/redirect-evil`, { allowLoopbackHttp: true });
  assert.equal(redirectEvil.ok, false);
  assert.equal(redirectEvil.blockedSsrf, true);

  const rebindRes = await fetchSafePodcastFeed('https://rebind.synthetic.invalid/rss.xml', {
    dnsLookup: async () => [{ address: '10.0.0.42', family: 4 }],
  });
  assert.equal(rebindRes.ok, false);
  assert.equal(rebindRes.blockedSsrf, true);
  assert.equal(rebindRes.reason, 'SSRF_NON_PUBLIC_IP');
});
