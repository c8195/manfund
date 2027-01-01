import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDistinctTransferParties,
  normalizePermissions,
  validateCreditDraft,
  validateHttpsUrl,
} from './credits.mjs';
import { createCreditsHttpHandler } from './credits-http.mjs';
import { postgresCredits } from './postgres-credits.mjs';
import {
  ShowcaseValidationError,
  validateLeadStatusInput,
  validateLeadSubmissionInput,
  validateShowcasePageInput,
} from './showcases.mjs';

test('validateHttpsUrl accepts https and rejects http or credentials', () => {
  assert.equal(validateHttpsUrl('https://studio.example.invalid/about'), 'https://studio.example.invalid/about');
  assert.equal(validateHttpsUrl(''), null);
  assert.throws(() => validateHttpsUrl('http://studio.example.invalid'), /INVALID_URL/);
  assert.throws(() => validateHttpsUrl('https://user:pass@studio.example.invalid'), /INVALID_URL/);
});

test('normalizePermissions filters unknown values and deduplicates', () => {
  assert.deepEqual(
    normalizePermissions(['listings_edit', 'BAD_PERM', 'LISTINGS_EDIT', 'members_invite']),
    ['LISTINGS_EDIT', 'MEMBERS_INVITE'],
  );
});

test('assertDistinctTransferParties blocks self-transfer', () => {
  assert.throws(() => assertDistinctTransferParties('a', 'a'), /SAME_OWNER_TRANSFER_DENIED/);
  assert.doesNotThrow(() => assertDistinctTransferParties('a', 'b'));
});

test('validateCreditDraft enforces title length and valid year range', () => {
  assert.deepEqual(validateCreditDraft({ projectTitle: 'Monsoon Echoes', roleTitle: 'Colorist', creditYear: 2026 }), {
    projectTitle: 'Monsoon Echoes', roleTitle: 'Colorist', creditYear: 2026,
  });
  assert.throws(() => validateCreditDraft({ projectTitle: 'X', roleTitle: 'DP' }), /INVALID_PROJECT_TITLE/);
  assert.throws(() => validateCreditDraft({ projectTitle: 'Film', roleTitle: 'DP', creditYear: 1850 }), /INVALID_CREDIT_YEAR/);
});

test('validateShowcasePageInput validates slug, sanitizes Markdown to bodyHtml, and strips BIDI', () => {
  const out = validateShowcasePageInput({
    slug: 'Deccan-Studio-2026',
    title: 'Deccan\u202E Studio',
    bodyMarkdown: '# About\u202E\n\n<script>alert(1)</script>[Link](javascript:alert(1)) **Real**',
    published: true,
    leadFormEnabled: true,
    leadFormTitle: 'Work with us\u2066',
    leadFormDescription: 'Send a brief\u200F',
    leadButtonText: 'Send\u202A note',
  });

  assert.equal(out.slug, 'deccan-studio-2026');
  assert.equal(out.title, 'Deccan Studio');
  assert.equal(out.published, true);
  assert.equal(out.leadFormEnabled, true);
  assert.equal(out.leadFormTitle, 'Work with us');
  assert.equal(out.leadFormDescription, 'Send a brief');
  assert.equal(out.leadButtonText, 'Send note');
  assert.ok(!out.bodyMarkdown.includes('\u202E'));
  assert.ok(!out.bodyHtml.includes('<script'));
  assert.ok(!out.bodyHtml.includes('javascript:'));
  assert.ok(out.bodyHtml.includes('<strong>Real</strong>'));
});

test('validateShowcasePageInput enforces slug regex and Forem field bounds', () => {
  for (const badSlug of ['a', 'ab', '-bad', 'bad-', 'bad_slug', 'bad slug', '']) {
    assert.throws(
      () => validateShowcasePageInput({ slug: badSlug, title: 'Valid Title', bodyMarkdown: 'Hello' }),
      err => err instanceof ShowcaseValidationError && err.status === 400 && err.code === 'INVALID_SLUG',
    );
  }
  assert.throws(
    () => validateShowcasePageInput({ title: 'Valid Title' }),
    err => err instanceof ShowcaseValidationError && err.code === 'INVALID_SLUG',
  );
  const reused = validateShowcasePageInput(
    { title: 'Updated Title' },
    { existing: { slug: 'deccan-studio', title: 'Old', body_markdown: 'Body', published: true } },
  );
  assert.equal(reused.slug, 'deccan-studio');
  assert.equal(reused.published, true);

  assert.throws(
    () => validateShowcasePageInput({ slug: 'valid-slug', title: 'X' }),
    /INVALID_TITLE/,
  );
  assert.throws(
    () => validateShowcasePageInput({ slug: 'valid-slug', title: 'Valid', leadFormTitle: 'x'.repeat(151) }),
    /INVALID_LEAD_FORM_TITLE/,
  );
  assert.throws(
    () => validateShowcasePageInput({ slug: 'valid-slug', title: 'Valid', leadFormDescription: 'x'.repeat(501) }),
    /INVALID_LEAD_FORM_DESCRIPTION/,
  );
  assert.throws(
    () => validateShowcasePageInput({ slug: 'valid-slug', title: 'Valid', leadButtonText: 'x'.repeat(41) }),
    /INVALID_LEAD_BUTTON_TEXT/,
  );
});

test('validateLeadSubmissionInput requires explicit contactConsent === true and bounds message with BIDI stripped', () => {
  for (const badConsent of [false, undefined, null, 'true', 1]) {
    assert.throws(
      () => validateLeadSubmissionInput({ contactConsent: badConsent, message: 'Interested in collaborating on a film.' }),
      err => err instanceof ShowcaseValidationError && err.status === 400 && err.code === 'CONSENT_REQUIRED',
    );
  }

  assert.throws(
    () => validateLeadSubmissionInput({ contactConsent: true, message: 'short\u202Emsg' }),
    err => err instanceof ShowcaseValidationError && err.status === 400 && err.code === 'INVALID_MESSAGE',
  );
  assert.throws(
    () => validateLeadSubmissionInput({ contactConsent: true, message: 'a'.repeat(2001) }),
    err => err instanceof ShowcaseValidationError && err.status === 400 && err.code === 'INVALID_MESSAGE',
  );
  assert.throws(
    () => validateLeadSubmissionInput({ contactConsent: true, message: 'Interested in a shoot.', preferredContact: 'SMS' }),
    err => err instanceof ShowcaseValidationError && err.status === 400 && err.code === 'INVALID_PREFERRED_CONTACT',
  );

  const ok = validateLeadSubmissionInput({
    contactConsent: true,
    message: '  Hello\u202E team, interested in camera package.  ',
    preferredContact: 'email',
  });
  assert.deepEqual(ok, {
    contactConsent: true,
    message: 'Hello team, interested in camera package.',
    preferredContact: 'EMAIL',
  });
});

test('validateLeadStatusInput accepts NEW, REVIEWED, ARCHIVED only', () => {
  assert.deepEqual(validateLeadStatusInput({ status: 'reviewed' }), { status: 'REVIEWED' });
  assert.deepEqual(validateLeadStatusInput({ status: 'NEW' }), { status: 'NEW' });
  assert.deepEqual(validateLeadStatusInput({ status: 'archived' }), { status: 'ARCHIVED' });
  assert.throws(
    () => validateLeadStatusInput({ status: 'DELETED' }),
    err => err instanceof ShowcaseValidationError && err.status === 400 && err.code === 'INVALID_LEAD_STATUS',
  );
});

test('postgresCredits enforces owner-only inbox, consent-gated lead submit, and openapi paths', async () => {
  const actorId = '11111111-1111-4111-8111-111111111111';
  const orgId = '22222222-2222-4222-8222-222222222222';
  const showcaseId = '33333333-3333-4333-8333-333333333333';
  const leadId = '44444444-4444-4444-8444-444444444444';

  const makeMockPool = (onQuery) => ({
    async connect() {
      return {
        async query(sql, params = []) {
          const text = String(sql).trim();
          if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK' || text.startsWith('SET LOCAL')
            || text.startsWith('SELECT set_config') || text.startsWith('SAVEPOINT')
            || text.startsWith('RELEASE SAVEPOINT') || text.startsWith('ROLLBACK TO SAVEPOINT')) {
            return { rows: [], rowCount: 0 };
          }
          if (text.includes('mf_engagements.require_active_actor')) {
            return { rows: [{ account_id: actorId }], rowCount: 1 };
          }
          return onQuery(text, params);
        },
        release() {},
      };
    },
  });

  // 1. Non-owner calling leads/inbox gets 403 FORBIDDEN
  const nonOwnerInbox = await postgresCredits(
    makeMockPool((sql) => {
      if (sql.includes('mf_orgs.is_org_owner')) return { rows: [{ is_owner: false }], rowCount: 1 };
      throw new Error('UNEXPECTED_QUERY: ' + sql);
    }),
    {
      route: 'orgs/leads/inbox',
      method: 'GET',
      token: 'valid_synthetic_token_1234',
      params: new URLSearchParams({ orgId }),
    },
  );
  assert.deepEqual(nonOwnerInbox, [403, { error: 'FORBIDDEN' }]);

  // 2. Anonymous showcase detail on draft/private (no row returned under RLS) returns 404
  const hiddenDetail = await postgresCredits(
    makeMockPool(() => ({ rows: [], rowCount: 0 })),
    {
      route: 'orgs/showcases/detail',
      method: 'GET',
      params: new URLSearchParams({ id: showcaseId }),
    },
  );
  assert.deepEqual(hiddenDetail, [404, { error: 'NOT_FOUND' }]);

  // 3. Lead submit without consent returns 400 CONSENT_REQUIRED
  const noConsent = await postgresCredits(
    makeMockPool(() => ({ rows: [], rowCount: 0 })),
    {
      route: 'orgs/leads/submit',
      method: 'POST',
      token: 'valid_synthetic_token_1234',
      body: { showcasePageId: showcaseId, contactConsent: false, message: 'Interested in collaborating soon.' },
    },
  );
  assert.deepEqual(noConsent, [400, { error: 'CONSENT_REQUIRED' }]);

  // 4. Owner updating lead status updates only status/reviewed_by/reviewed_at/updated_at
  let capturedUpdateSql = '';
  const statusUpdate = await postgresCredits(
    makeMockPool((sql) => {
      if (sql.includes('FROM mf_orgs.org_lead_submission WHERE id = $1')) {
        return { rows: [{ id: leadId, org_id: orgId }], rowCount: 1 };
      }
      if (sql.includes('mf_orgs.is_org_owner')) return { rows: [{ is_owner: true }], rowCount: 1 };
      if (sql.startsWith('UPDATE mf_orgs.org_lead_submission')) {
        capturedUpdateSql = sql;
        return {
          rows: [{
            id: leadId,
            org_id: orgId,
            showcase_page_id: showcaseId,
            submitter_id: '55555555-5555-4555-8555-555555555555',
            message: 'Hello team, inquiry here.',
            contact_consent: true,
            preferred_contact: 'IN_APP',
            status: 'REVIEWED',
            reviewed_by: actorId,
            reviewed_at: '2026-12-28T10:15:00Z',
            created_at: '2026-12-28T10:00:00Z',
            updated_at: '2026-12-28T10:15:00Z',
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }),
    {
      route: 'orgs/leads/status',
      method: 'POST',
      token: 'valid_synthetic_token_1234',
      body: { leadId, status: 'REVIEWED' },
    },
  );
  assert.equal(statusUpdate[0], 200);
  assert.equal(statusUpdate[1].lead.status, 'REVIEWED');
  assert.equal(statusUpdate[1].lead.reviewedBy, actorId);
  assert.ok(!/SET[\s\S]*\b(message|submitter_id|contact_consent|org_id)\b/.test(capturedUpdateSql));

  // 5. credits-http serves OpenAPI containing all 7 M9 showcase/lead routes
  const handler = createCreditsHttpHandler({ authPool: null });
  let statusCode = 0;
  let rawBody = '';
  await handler(
    { url: '/api/v1/credits/openapi.json', method: 'GET', headers: {} },
    {
      writeHead(code) { statusCode = code; },
      end(chunk) { rawBody = String(chunk || ''); },
    },
  );
  assert.equal(statusCode, 200);
  const spec = JSON.parse(rawBody);
  for (const p of [
    '/api/v1/credits/orgs/showcases',
    '/api/v1/credits/orgs/showcases/detail',
    '/api/v1/credits/orgs/showcases/upsert',
    '/api/v1/credits/orgs/showcases/delete',
    '/api/v1/credits/orgs/leads/submit',
    '/api/v1/credits/orgs/leads/inbox',
    '/api/v1/credits/orgs/leads/status',
  ]) {
    assert.ok(spec.paths[p], `missing OpenAPI path ${p}`);
  }
});
