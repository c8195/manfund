import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateThreadgate,
  extractHashtagsAndMentions,
  validateAttachmentUrl,
  validateAttachmentsInput,
  validateFeedPostInput,
  validatePollV2,
  validateSurveyAnswers,
  validateSurveyInput,
} from './feed-v2.mjs';
import { M4_FEED_ROUTES, postgresFeed } from './postgres-feed.mjs';
import { createFeedHttpHandler } from './feed-http.mjs';

const ACTOR_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ID = '00000000-0000-4000-8000-0000000000b2';
const POST_ID = '00000000-0000-4000-8000-0000000000f1';
const MEDIA_ID = '00000000-0000-4000-8000-0000000000e1';
const PORTFOLIO_ID = '00000000-0000-4000-8000-0000000000d1';

function makeMockPool(handler) {
  const queries = [];
  return {
    queries,
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SET LOCAL')) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('require_active_actor')) {
            return { rows: [{ account_id: ACTOR_ID }], rowCount: 1 };
          }
          if (sql.includes('set_config')) {
            return { rows: [{ set_config: '' }], rowCount: 1 };
          }
          return handler(sql, params, queries);
        },
        release() {},
      };
    },
  };
}

function assertThrowsWithStatusAndCode(fn, expectedStatus, codePattern) {
  let caught = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `Expected error matching ${codePattern} to be thrown`);
  if (caught.status !== undefined) {
    assert.equal(caught.status, expectedStatus, `Expected status ${expectedStatus}, got ${caught.status} (${caught.code || caught.message})`);
  }
  const label = String(caught.code || caught.message || '');
  assert.match(label, codePattern);
}

test('M4_FEED_ROUTES contains all 21 M4 Social Feed v2 endpoints', () => {
  assert.equal(M4_FEED_ROUTES.size, 21);
  for (const route of [
    'feed/timeline',
    'feed/post',
    'feed/posts/create',
    'feed/posts/edit',
    'feed/posts/revisions',
    'feed/posts/delete',
    'feed/threadgate',
    'feed/quotes',
    'feed/quotes/detach',
    'feed/quotes/approve',
    'feed/likes/toggle',
    'feed/reposts/toggle',
    'feed/bookmarks',
    'feed/bookmarks/toggle',
    'feed/polls',
    'feed/polls/create',
    'feed/polls/vote',
    'feed/polls/skip',
    'feed/surveys',
    'feed/surveys/create',
    'feed/surveys/respond',
  ]) {
    assert.equal(M4_FEED_ROUTES.has(route), true, `Missing M4 route ${route}`);
  }
});

test('extractHashtagsAndMentions normalizes hashtags (<=16) and mentions (<=20)', () => {
  const manyTags = Array.from({ length: 20 }, (_, i) => `#Tag_${i + 1}`).join(' ');
  const manyMentions = Array.from({ length: 24 }, (_, i) => `@User.Name_${i + 1}`).join(' ');
  const extracted = extractHashtagsAndMentions(
    `Shoot wrapped #IndieFilm #indiefilm #a @ab @Alice.Dev @alice.dev ${manyTags} ${manyMentions}`,
  );
  const mentions = extracted.mentions ?? extracted.handles ?? extracted.mentionHandles ?? [];

  assert.equal(extracted.hashtags.length, 16);
  assert.equal(extracted.hashtags[0], 'indiefilm');
  assert.ok(!extracted.hashtags.includes('a'));
  assert.equal(new Set(extracted.hashtags).size, extracted.hashtags.length);

  assert.equal(mentions.length, 20);
  assert.equal(mentions[0], 'alice.dev');
  assert.ok(!mentions.includes('ab'));
  assert.equal(new Set(mentions).size, mentions.length);
});

test('validateFeedPostInput validates kind, visibility, body bounds, contentWarning, language, and news attribution', () => {
  for (const vis of ['PUBLIC', 'UNLISTED', 'FOLLOWERS', 'PRIVATE', 'DIRECT', 'DRAFT']) {
    const ok = validateFeedPostInput({
      postKind: 'THREAD',
      body: 'Valid scene update on stage two.',
      visibility: vis,
      contentWarning: 'Spoilers',
      language: 'en-US',
    });
    assert.equal(ok.visibility, vis);
    assert.equal(ok.postKind, 'THREAD');
  }

  assert.throws(() => validateFeedPostInput({ body: 'hi' }), /INVALID_POST_BODY|INVALID_/i);
  assert.throws(() => validateFeedPostInput({ body: 'x'.repeat(4001) }), /INVALID_POST_BODY|INVALID_/i);
  assert.throws(() => validateFeedPostInput({ body: 'free money click here now' }), /SPAM_FILTER_HELD/);
  assert.throws(() => validateFeedPostInput({ postKind: 'NEWS_SUBMISSION', body: 'Festival line-up announced today.' }), /SOURCE_ATTRIBUTION_REQUIRED/);
  assert.throws(() => validateFeedPostInput({ body: 'Valid body', contentWarning: 'w'.repeat(241) }), /CONTENT_WARNING|INVALID_/i);
  assert.throws(() => validateFeedPostInput({ body: 'Valid body', language: 'invalid language!' }), /LANGUAGE|INVALID_/i);
});

test('validateAttachmentUrl enforces strict SSRF protection (https + validateRelMeUrl + SafeLink SAFE)', () => {
  const safe = validateAttachmentUrl('https://manfund.example/press-kit?ref=m4');
  assert.equal(safe, 'https://manfund.example/press-kit?ref=m4');

  const blockedUrls = [
    'http://manfund.example/insecure',
    'https://user:pass@manfund.example/creds',
    'https://xn--bcher-kva.example/idn',
    'https://127.0.0.1/loopback',
    'https://[::1]/v6-loopback',
    'https://2130706433/decimal-ip',
    'https://0x7f000001/hex-ip',
    'https://0177.0.0.1/octal-ip',
    'https://10.0.0.5/rfc1918',
    'https://192.168.1.10/rfc1918',
    'https://172.16.0.1/rfc1918',
    'https://100.64.0.1/cgnat',
    'https://localhost/admin',
    'https://metadata.internal/latest',
    'https://nas.local/share',
    'javascript:alert(1)',
  ];

  for (const url of blockedUrls) {
    assertThrowsWithStatusAndCode(() => validateAttachmentUrl(url), 400, /UNSAFE_ATTACHMENT_URL/);
  }
});

test('validateAttachmentsInput supports >4 gallery attachments, ALT text, ordering, and strict IMAGE vs LINK_CARD rules', () => {
  const fiveItems = [
    { attachmentKind: 'IMAGE', portfolioItemId: PORTFOLIO_ID, altText: 'Slate frame 1', sortOrder: 0 },
    { attachmentKind: 'IMAGE', mediaId: MEDIA_ID, altText: 'Lighting diagram 2', sortOrder: 1 },
    { attachmentKind: 'LINK_CARD', url: 'https://manfund.example/lookbook', altText: 'Lookbook deck', sortOrder: 2 },
    { attachmentKind: 'LINK_CARD', url: 'https://manfund.example/schedule', altText: 'Shoot schedule', sortOrder: 3 },
    { attachmentKind: 'LINK_CARD', url: 'https://manfund.example/credits', altText: 'Department credits', sortOrder: 4 },
  ];
  const validated = validateAttachmentsInput(fiveItems);
  const items = Array.isArray(validated) ? validated : (validated.items ?? validated.attachments);
  assert.equal(items.length, 5);
  const promoted = Array.isArray(validated)
    ? items.every(i => (i.isGalleryPromoted ?? i.galleryPromoted) === true)
    : Boolean(validated.galleryPromoted ?? items.every(i => i.isGalleryPromoted || i.galleryPromoted));
  assert.equal(promoted, true);
  assert.equal(items[0].altText, 'Slate frame 1');
  assert.equal(items[4].sortOrder, 4);

  // >12 attachments rejected
  const thirteen = Array.from({ length: 13 }, (_, idx) => ({
    attachmentKind: 'LINK_CARD',
    url: `https://manfund.example/item-${idx}`,
    altText: `Item ${idx}`,
    sortOrder: idx,
  }));
  assertThrowsWithStatusAndCode(() => validateAttachmentsInput(thirteen), 400, /ATTACHMENT|MAX_ATTACHMENTS/i);

  // IMAGE cannot specify external url
  assertThrowsWithStatusAndCode(
    () => validateAttachmentsInput([{ attachmentKind: 'IMAGE', portfolioItemId: PORTFOLIO_ID, url: 'https://manfund.example/x.png', altText: 'bad' }]),
    400,
    /ATTACHMENT|IMAGE/i,
  );

  // IMAGE must specify portfolioItemId or mediaId
  assertThrowsWithStatusAndCode(
    () => validateAttachmentsInput([{ attachmentKind: 'IMAGE', altText: 'missing id' }]),
    400,
    /ATTACHMENT|IMAGE/i,
  );

  // LINK_CARD cannot specify portfolioItemId/mediaId and must pass validateAttachmentUrl
  assertThrowsWithStatusAndCode(
    () => validateAttachmentsInput([{ attachmentKind: 'LINK_CARD', portfolioItemId: PORTFOLIO_ID, url: 'https://manfund.example/x', altText: 'bad' }]),
    400,
    /ATTACHMENT|LINK_CARD/i,
  );
  assertThrowsWithStatusAndCode(
    () => validateAttachmentsInput([{ attachmentKind: 'LINK_CARD', url: 'http://127.0.0.1/bad', altText: 'ssrf' }]),
    400,
    /UNSAFE_ATTACHMENT_URL/,
  );

  // ALT text > 2000 rejected
  assertThrowsWithStatusAndCode(
    () => validateAttachmentsInput([{ attachmentKind: 'LINK_CARD', url: 'https://manfund.example/ok', altText: 'a'.repeat(2001) }]),
    400,
    /ALT_TEXT|ATTACHMENT/i,
  );
});

test('validatePollV2 enforces ADR-012 financial poll rejection (403) and single/multi/scale<=20/text bounds', () => {
  // ADR-012 financial poll -> 403 ADR_012_DISABLED
  assertThrowsWithStatusAndCode(
    () => validatePollV2({
      question: 'Invest in slate A or slate B?',
      pollType: 'single',
      options: ['Slate A', 'Slate B'],
      isFinancialOffering: true,
    }),
    403,
    /ADR_012_DISABLED/,
  );

  // single valid & invalid
  const singleOk = validatePollV2({ question: 'Preferred lens set?', pollType: 'single', options: ['Anamorphic', 'Spherical'] });
  assert.equal(singleOk.pollType, 'single');
  assertThrowsWithStatusAndCode(
    () => validatePollV2({ question: 'Too few options?', pollType: 'single', options: ['Only one'] }),
    400,
    /POLL|OPTION/i,
  );
  assertThrowsWithStatusAndCode(
    () => validatePollV2({
      question: 'Too many options?',
      pollType: 'single',
      options: Array.from({ length: 16 }, (_, i) => `Opt ${i}`),
    }),
    400,
    /POLL|OPTION/i,
  );

  // multi valid & maxChoices bounds
  const multiOk = validatePollV2({
    question: 'Pick up to 2 sound mixers',
    pollType: 'multi',
    options: ['Mixer A', 'Mixer B', 'Mixer C'],
    maxChoices: 2,
  });
  assert.equal(multiOk.maxChoices, 2);
  assertThrowsWithStatusAndCode(
    () => validatePollV2({
      question: 'Invalid maxChoices > options',
      pollType: 'multi',
      options: ['A', 'B'],
      maxChoices: 3,
    }),
    400,
    /POLL|MAX_CHOICES/i,
  );

  // scale <= 20 span valid vs > 20 rejected (400)
  const scaleOk = validatePollV2({ question: 'Rate scene pacing', pollType: 'scale', scaleMin: 1, scaleMax: 21 });
  assert.equal(scaleOk.scaleMax - scaleOk.scaleMin, 20);
  assertThrowsWithStatusAndCode(
    () => validatePollV2({ question: 'Too wide scale', pollType: 'scale', scaleMin: 1, scaleMax: 22 }),
    400,
    /SCALE|POLL/i,
  );
  assertThrowsWithStatusAndCode(
    () => validatePollV2({ question: 'Inverted scale', pollType: 'scale', scaleMin: 5, scaleMax: 5 }),
    400,
    /SCALE|POLL/i,
  );

  // text poll requires 0 options
  const textOk = validatePollV2({ question: 'What notes do you have?', pollType: 'text', options: [] });
  assert.equal(textOk.pollType, 'text');
  assertThrowsWithStatusAndCode(
    () => validatePollV2({ question: 'Text poll with options', pollType: 'text', options: ['A', 'B'] }),
    400,
    /TEXT|OPTION|POLL/i,
  );
});

test('evaluateThreadgate enforces EVERYONE, FOLLOWERS, MENTIONED, and NONE -> 403 THREADGATE_REPLY_DENIED', () => {
  assert.equal(
    evaluateThreadgate({ policy: { replyScope: 'EVERYONE' }, actorId: OTHER_ID, ownerId: ACTOR_ID, isFollower: false, isMentioned: false }).allowed,
    true,
  );

  // FOLLOWERS
  assert.equal(
    evaluateThreadgate({ policy: { replyScope: 'FOLLOWERS' }, actorId: OTHER_ID, ownerId: ACTOR_ID, isFollower: true, isMentioned: false }).allowed,
    true,
  );
  const fDenied = evaluateThreadgate({ policy: { replyScope: 'FOLLOWERS' }, actorId: OTHER_ID, ownerId: ACTOR_ID, isFollower: false, isMentioned: false });
  assert.equal(fDenied.allowed, false);
  assert.equal(fDenied.code, 'THREADGATE_REPLY_DENIED');

  // MENTIONED
  assert.equal(
    evaluateThreadgate({ policy: { replyScope: 'MENTIONED' }, actorId: OTHER_ID, ownerId: ACTOR_ID, isFollower: false, isMentioned: true }).allowed,
    true,
  );
  const mDenied = evaluateThreadgate({ policy: { replyScope: 'MENTIONED' }, actorId: OTHER_ID, ownerId: ACTOR_ID, isFollower: false, isMentioned: false });
  assert.equal(mDenied.allowed, false);
  assert.equal(mDenied.code, 'THREADGATE_REPLY_DENIED');

  // NONE: owner allowed (self-thread), others denied
  assert.equal(
    evaluateThreadgate({ policy: { replyScope: 'NONE' }, actorId: ACTOR_ID, ownerId: ACTOR_ID, isFollower: false, isMentioned: false }).allowed,
    true,
  );
  const nDenied = evaluateThreadgate({ policy: { replyScope: 'NONE' }, actorId: OTHER_ID, ownerId: ACTOR_ID, isFollower: true, isMentioned: true });
  assert.equal(nDenied.allowed, false);
  assert.equal(nDenied.code, 'THREADGATE_REPLY_DENIED');
});

test('postgresFeed and createFeedHttpHandler reject missing pool/auth, duplicate multi indices, and unknown routes', async () => {
  const [s503] = await postgresFeed(null, { route: 'feed/timeline', method: 'GET' });
  assert.equal(s503, 503);

  const pool = makeMockPool(async sql => {
    if (sql.includes('FROM mf_community.creative_poll')) {
      return {
        rows: [{
          id: POST_ID,
          poll_type: 'multi',
          options: ['Opt A', 'Opt B', 'Opt C'],
          max_choices: 2,
          closes_at: null,
          closed_at: null,
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  const [s401] = await postgresFeed(pool, { route: 'feed/posts/create', method: 'POST', token: '', body: { body: 'hello' } });
  assert.equal(s401, 401);

  const [sDup, dDup] = await postgresFeed(pool, {
    route: 'feed/polls/vote',
    method: 'POST',
    token: 'tok_123456',
    body: { pollId: POST_ID, optionIndices: [1, 1] },
  });
  assert.equal(sDup, 400);
  assert.match(String(dDup.error || ''), /INVALID_POLL_SELECTION|DUPLICATE/i);

  // createFeedHttpHandler returns RFC 9457 problem+json on unknown route
  const handler = createFeedHttpHandler({ authPool: pool });
  let statusCode = 0;
  let headers = {};
  await handler(
    { url: '/api/v1/community/feed/does-not-exist', method: 'GET', headers: {} },
    {
      writeHead(st, hdrs) {
        statusCode = st;
        headers = hdrs;
      },
      end() {},
    },
  );
  assert.equal(statusCode, 404);
  assert.ok(String(headers['content-type'] || '').includes('problem+json'));
});

test('validateSurveyInput enforces ADR-012 (403), question schema, and poll-type bounds', () => {
  // ADR-012 at survey level and question level -> 403 ADR_012_DISABLED
  assertThrowsWithStatusAndCode(
    () => validateSurveyInput({
      title: 'Paid investment survey',
      isFinancialOffering: true,
      questions: [{ id: 'q1', prompt: 'Invest?', type: 'single', options: ['Yes', 'No'] }],
    }),
    403,
    /ADR_012_DISABLED/,
  );
  assertThrowsWithStatusAndCode(
    () => validateSurveyInput({
      title: 'Mixed survey',
      questions: [{ id: 'q1', prompt: 'Buy shares?', type: 'single', options: ['Yes', 'No'], isFinancialOffering: true }],
    }),
    403,
    /ADR_012_DISABLED/,
  );

  // Invalid envelope, title, question count, prompt, type, closesAt -> 400
  for (const badSurvey of [
    null,
    [],
    { title: 'ab', questions: [{ prompt: 'Valid prompt', type: 'text' }] },
    { title: 'x'.repeat(161), questions: [{ prompt: 'Valid prompt', type: 'text' }] },
    { title: 'Valid title', questions: [] },
    {
      title: 'Too many questions',
      questions: Array.from({ length: 26 }, (_, i) => ({ prompt: `Question ${i + 1}`, type: 'text' })),
    },
    { title: 'Bad question item', questions: [null] },
    { title: 'Short prompt', questions: [{ prompt: 'Hi', type: 'text' }] },
    { title: 'Bad type', questions: [{ prompt: 'Valid prompt', type: 'ranking' }] },
    { title: 'Past closesAt', questions: [{ prompt: 'Valid prompt', type: 'text' }], closesAt: '2020-01-01T00:00:00Z' },
    { title: 'Bad closesAt', questions: [{ prompt: 'Valid prompt', type: 'text' }], closesAt: 'not-a-date' },
  ]) {
    assertThrowsWithStatusAndCode(() => validateSurveyInput(badSurvey), 400, /INVALID_SURVEY/);
  }

  // Nested poll bounds still enforced (scale > 20, multi maxChoices, text with options)
  assertThrowsWithStatusAndCode(
    () => validateSurveyInput({
      title: 'Wide scale survey',
      questions: [{ prompt: 'Rate 1 to 25', type: 'scale', scaleMin: 1, scaleMax: 25 }],
    }),
    400,
    /INVALID_POLL_SCALE_BOUNDS/,
  );
  assertThrowsWithStatusAndCode(
    () => validateSurveyInput({
      title: 'Bad multi survey',
      questions: [{ prompt: 'Pick options', type: 'multi', options: ['A', 'B'], maxChoices: 3 }],
    }),
    400,
    /INVALID_POLL_MAX_CHOICES/,
  );
  assertThrowsWithStatusAndCode(
    () => validateSurveyInput({
      title: 'Bad text survey',
      questions: [{ prompt: 'Notes?', type: 'text', options: ['Unexpected'] }],
    }),
    400,
    /INVALID_POLL_OPTIONS/,
  );

  // Valid multi-format survey normalization
  const futureIso = new Date(Date.now() + 3_600_000).toISOString();
  const valid = validateSurveyInput({
    title: '  Post-Screening Feedback  ',
    closesAt: futureIso,
    questions: [
      { prompt: 'Favorite reel?', type: 'single', options: ['Reel 1', 'Reel 2'] },
      { id: 'depts', prompt: 'Standout departments?', type: 'multi', options: ['Camera', 'Sound', 'Color'], maxChoices: 2, required: false },
      { id: 'pacing', prompt: 'Rate pacing 0..20', type: 'scale', scaleMin: 0, scaleMax: 20 },
      { id: 'notes', prompt: 'Any final notes?', type: 'text', required: false },
    ],
  });
  assert.equal(valid.title, 'Post-Screening Feedback');
  assert.equal(valid.closesAt, futureIso);
  assert.equal(valid.questions.length, 4);
  assert.equal(valid.questions[0].id, 'q_1');
  assert.equal(valid.questions[0].required, true);
  assert.equal(valid.questions[1].required, false);
  assert.equal(valid.questions[1].maxChoices, 2);
  assert.equal(valid.questions[2].scaleMin, 0);
  assert.equal(valid.questions[2].scaleMax, 20);
  assert.equal(valid.questions[3].type, 'text');
});

test('validateSurveyAnswers enforces required questions and single/multi/scale/text bounds', () => {
  const questions = [
    { id: 'q_single', type: 'single', options: ['Yes', 'No'], required: true },
    { id: 'q_multi', type: 'multi', options: ['Cam', 'Sound', 'Grip'], maxChoices: 2, required: true },
    { id: 'q_scale', type: 'scale', scaleMin: 1, scaleMax: 10, required: true },
    { id: 'q_text', type: 'text', required: true },
    { id: 'q_opt', type: 'text', required: false },
  ];

  // Happy path: object form + optional omitted -> null
  assert.deepEqual(
    validateSurveyAnswers(questions, {
      q_single: 1,
      q_multi: [0, 2],
      q_scale: 10,
      q_text: '  Great lighting setup.  ',
    }),
    [1, [0, 2], 10, 'Great lighting setup.', null],
  );

  // Happy path: array form + optional empty string -> null
  assert.deepEqual(
    validateSurveyAnswers(questions, [0, [1], 1, 'Crisp audio.', '']),
    [0, [1], 1, 'Crisp audio.', null],
  );

  // Invalid envelope / wrong length / empty questions
  for (const [qs, ans] of [
    [[], [0]],
    [questions, null],
    [questions, 'bad'],
    [questions, [0, [1], 5]],
  ]) {
    assertThrowsWithStatusAndCode(() => validateSurveyAnswers(qs, ans), 400, /INVALID_SURVEY_ANSWERS/);
  }

  // Required enforcement (null, undefined, '')
  for (const missing of [null, undefined, '']) {
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(questions, { q_single: missing, q_multi: [0], q_scale: 5, q_text: 'ok' }),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(questions, { q_single: 0, q_multi: [0], q_scale: 5, q_text: missing }),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
  }

  // Single bounds
  for (const badSingle of [-1, 2, 0.5, 'bad']) {
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(questions, [badSingle, [0], 5, 'ok', null]),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
  }

  // Multi bounds (empty, duplicate, >maxChoices, out-of-range, non-integer)
  for (const badMulti of ['not-array', [], [0, 0], [0, 1, 2], [-1], [3], [1.5]]) {
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(questions, [0, badMulti, 5, 'ok', null]),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
  }

  // Scale bounds (below min, above max, non-integer)
  for (const badScale of [0, 11, 5.5, 'five']) {
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(questions, [0, [0], badScale, 'ok', null]),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
  }

  // Text bounds (whitespace-only, >500 chars)
  for (const badText of ['   ', 't'.repeat(501)]) {
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(questions, [0, [0], 5, badText, null]),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
  }
});

test('Gate 2 regressions: validatePollV2 & validateSurveyAnswers reject null/false/"" without 0-coercion, and validateFeedPostInput validates sourceAttribution', () => {
  // validatePollV2 must reject null, false, and "" on scale bounds (no silent coercion to 0)
  for (const badBound of [null, false, '']) {
    assertThrowsWithStatusAndCode(
      () => validatePollV2({ question: 'Scale min coercion?', pollType: 'scale', scaleMin: badBound, scaleMax: 5 }),
      400,
      /INVALID_POLL_SCALE_BOUNDS/,
    );
    assertThrowsWithStatusAndCode(
      () => validatePollV2({ question: 'Scale max coercion?', pollType: 'scale', scaleMin: -5, scaleMax: badBound }),
      400,
      /INVALID_POLL_SCALE_BOUNDS/,
    );
  }
  for (const badMax of [false, '']) {
    assertThrowsWithStatusAndCode(
      () => validatePollV2({ question: 'Multi maxChoices coercion?', pollType: 'multi', options: ['A', 'B'], maxChoices: badMax }),
      400,
      /INVALID_POLL_MAX_CHOICES/,
    );
  }

  // validateSurveyAnswers must reject null, false, and "" on required single/scale(0..5) and [null/false/""] on multi
  const reqQuestions = [
    { id: 'q_s', type: 'single', options: ['Zero', 'One'], required: true },
    { id: 'q_m', type: 'multi', options: ['Zero', 'One'], maxChoices: 2, required: true },
    { id: 'q_sc', type: 'scale', scaleMin: 0, scaleMax: 5, required: true },
  ];
  for (const badVal of [null, false, '']) {
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(reqQuestions, [badVal, [0], 1]),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(reqQuestions, [0, [badVal], 1]),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
    assertThrowsWithStatusAndCode(
      () => validateSurveyAnswers(reqQuestions, [0, [0], badVal]),
      400,
      /INVALID_SURVEY_ANSWERS/,
    );
  }
  // Even on optional questions, false must never silently coerce to 0
  const optQuestions = [
    { id: 'q_s_opt', type: 'single', options: ['Zero', 'One'], required: false },
    { id: 'q_sc_opt', type: 'scale', scaleMin: 0, scaleMax: 5, required: false },
  ];
  assertThrowsWithStatusAndCode(
    () => validateSurveyAnswers(optQuestions, [false, 0]),
    400,
    /INVALID_SURVEY_ANSWERS/,
  );
  assertThrowsWithStatusAndCode(
    () => validateSurveyAnswers(optQuestions, [0, false]),
    400,
    /INVALID_SURVEY_ANSWERS/,
  );

  // validateFeedPostInput rejects javascript:alert(1) in sourceAttribution (400 UNSAFE_SOURCE_ATTRIBUTION) and accepts https://
  assertThrowsWithStatusAndCode(
    () => validateFeedPostInput({
      postKind: 'NEWS_SUBMISSION',
      body: 'Festival line-up announced today.',
      sourceAttribution: 'javascript:alert(1)',
    }),
    400,
    /UNSAFE_SOURCE_ATTRIBUTION/,
  );
  const okNews = validateFeedPostInput({
    postKind: 'NEWS_SUBMISSION',
    body: 'Festival line-up announced today.',
    sourceAttribution: 'https://festival.example.invalid',
  });
  assert.equal(okNews.sourceAttribution, 'https://festival.example.invalid');
});
