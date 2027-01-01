import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createProjectManager,
  validateCompensation,
  formatCompensationLabel,
} from './opportunities.mjs';

test('AT-MF-079 verified publisher publishes short film with no Vault; withdrawn evidence and other owner fail', () => {
  const mgr = createProjectManager();
  const project = mgr.createProject({
    ownerId: 'owner-a',
    title: 'Midnight Auto',
    format: 'short',
    region: 'Hyderabad',
    primaryLanguage: 'telugu',
    summary: 'Short thriller filmed on location.',
  });
  assert.equal(project.requiresVault, false);
  assert.equal(project.publisherVerified, false);

  const opp = mgr.createOpportunity({
    ownerId: 'owner-a',
    projectId: project.id,
    department: 'camera_dit',
    craftId: 'cinematographer',
    title: 'Director of Photography',
    duties: 'Shoot 4 night exteriors.',
    language: 'telugu',
    region: 'Hyderabad',
    engagementType: 'FREELANCE',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 2000,
    amountMax: 3000,
    payBasis: 'DAY',
  });

  // Unverified publisher cannot publish
  mgr.transitionOpportunity({ ownerId: 'owner-a', opportunityId: opp.id, nextStatus: 'REVIEW', expectedVersion: opp.version });
  assert.throws(
    () => mgr.transitionOpportunity({ ownerId: 'owner-a', opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }),
    /PUBLISHER_VERIFICATION_REQUIRED/,
  );

  // Verify publisher + photo ID live match + approved evidence -> publishes with NO Vault!
  mgr.setProjectVerification({
    projectId: project.id,
    publisherVerified: true,
    photoIdLiveMatch: true,
    evidenceStatus: 'APPROVED',
    evidenceRef: 'ev_approved_1',
    reviewerRole: 'TRUST_OFFICER',
  });

  // Different studio owner cannot publish A's role call
  assert.throws(
    () => mgr.transitionOpportunity({ ownerId: 'owner-b', opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: 2 }),
    /FORBIDDEN/,
  );

  const published = mgr.transitionOpportunity({ ownerId: 'owner-a', opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: 2 });
  assert.equal(published.status, 'PUBLISHED');
  assert.equal(published.requiresVault, false);

  // Withdraw evidence -> subsequent publish fails closed
  mgr.setProjectVerification({
    projectId: project.id,
    publisherVerified: true,
    photoIdLiveMatch: true,
    evidenceStatus: 'WITHDRAWN',
    evidenceRef: 'ev_approved_1',
    reviewerRole: 'TRUST_OFFICER',
  });
  const paused = mgr.transitionOpportunity({ ownerId: 'owner-a', opportunityId: opp.id, nextStatus: 'PAUSED', expectedVersion: published.version });
  assert.throws(
    () => mgr.transitionOpportunity({ ownerId: 'owner-a', opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: paused.version }),
    /PROJECT_EVIDENCE_REQUIRED/,
  );
});

test('AT-MF-080 pause blocks submission preserving draft; stale browser cannot republish closed role', () => {
  const mgr = createProjectManager();
  const project = mgr.createProject({ ownerId: 'o1', title: 'Deccan Dusk', format: 'film', region: 'Hyderabad', primaryLanguage: 'telugu' });
  mgr.setProjectVerification({ projectId: project.id, publisherVerified: true, photoIdLiveMatch: true, evidenceStatus: 'APPROVED', evidenceRef: 'ev1', reviewerRole: 'TRUST_OFFICER' });
  const opp = mgr.createOpportunity({
    ownerId: 'o1', projectId: project.id, department: 'sound', craftId: 'sound',
    title: 'Boom Operator', duties: 'Dialogue capture.', language: 'telugu', region: 'Hyderabad',
    engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amountMin: 2000, amountMax: 3000, payBasis: 'DAY',
  });
  const rev = mgr.transitionOpportunity({ ownerId: 'o1', opportunityId: opp.id, nextStatus: 'REVIEW', expectedVersion: opp.version });
  const pub = mgr.transitionOpportunity({ ownerId: 'o1', opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: rev.version });

  const draft = mgr.saveApplicationDraft({ applicantId: 'cand-1', opportunityId: pub.id, coverNote: 'My saved draft note' });
  const paused = mgr.transitionOpportunity({ ownerId: 'o1', opportunityId: opp.id, nextStatus: 'PAUSED', expectedVersion: pub.version });
  assert.throws(() => mgr.submitApplicationDraft({ applicantId: 'cand-1', draftId: draft.id }), /OPPORTUNITY_NOT_OPEN/);
  assert.equal(mgr.getApplicationDraft({ applicantId: 'cand-1', draftId: draft.id }).coverNote, 'My saved draft note');

  const closed = mgr.transitionOpportunity({ ownerId: 'o1', opportunityId: opp.id, nextStatus: 'CLOSED', expectedVersion: paused.version });
  assert.equal(closed.status, 'CLOSED');
  // Stale browser version cannot republish closed role
  assert.throws(
    () => mgr.transitionOpportunity({ ownerId: 'o1', opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: pub.version }),
    /VERSION_CONFLICT/,
  );
  assert.throws(
    () => mgr.transitionOpportunity({ ownerId: 'o1', opportunityId: opp.id, nextStatus: 'PUBLISHED', expectedVersion: closed.version }),
    /INVALID_TRANSITION/,
  );
});

test('AT-MF-081 rejects inverted range and formats ₹2,000–3,000 per day alongside negotiated offer', () => {
  assert.throws(
    () => validateCompensation({ engagementType: 'FREELANCE', payStatus: 'PAID', currency: 'INR', amountMin: 5000, amountMax: 2000, payBasis: 'DAY' }),
    /INVERTED_COMPENSATION_RANGE/,
  );
  const comp = validateCompensation({ engagementType: 'FREELANCE', payStatus: 'PAID', currency: 'INR', amountMin: 2000, amountMax: 3000, payBasis: 'DAY' });
  assert.equal(formatCompensationLabel(comp), '₹2,000–3,000 per day');
  assert.equal(formatCompensationLabel(comp, 3500), '₹2,000–3,000 per day (Negotiated: ₹3,500)');
});

test('AT-MF-082 paid internship without period cannot publish; unpaid role displays explicit label', () => {
  assert.throws(
    () => validateCompensation({ engagementType: 'INTERNSHIP', payStatus: 'PAID', currency: 'INR', amountMin: 8000, amountMax: 12000, payBasis: 'MONTH' }),
    /COMPENSATION_PERIOD_REQUIRED/,
  );
  const unpaid = validateCompensation({ engagementType: 'VOLUNTEER', payStatus: 'UNPAID', expensesNote: 'Meals & local transit covered.' });
  assert.equal(unpaid.explicitLabel, 'UNPAID · VOLUNTEER');
  assert.equal(unpaid.expensesNote, 'Meals & local transit covered.');
});

test('AT-MF-120 only series supports episode hierarchy; all formats enforce same publication checks', () => {
  const mgr = createProjectManager();
  const music = mgr.createProject({ ownerId: 'o1', title: 'Neon Rain MV', format: 'music', region: 'Hyderabad', primaryLanguage: 'hindi' });
  const feature = mgr.createProject({ ownerId: 'o1', title: 'Monsoon Line', format: 'film', region: 'Hyderabad', primaryLanguage: 'telugu' });
  const doc = mgr.createProject({ ownerId: 'o1', title: 'Old Looms', format: 'short', region: 'Warangal', primaryLanguage: 'telugu' });
  const series = mgr.createProject({ ownerId: 'o1', title: 'Studio 9', format: 'series', region: 'Hyderabad', primaryLanguage: 'telugu' });

  for (const nonSeries of [music, feature, doc]) {
    assert.throws(() => mgr.addEpisode({ ownerId: 'o1', projectId: nonSeries.id, episodeNumber: 1, title: 'Pilot' }), /EPISODES_SERIES_ONLY/);
  }
  const ep = mgr.addEpisode({ ownerId: 'o1', projectId: series.id, episodeNumber: 1, title: 'Pilot' });
  assert.equal(ep.episodeNumber, 1);
  assert.equal(series.requiresVault, false);
});

test('J12 project verification state machine covers SUBMITTED, CORRECTION, APPROVED, REJECTED, and APPEAL without owner self-approval', () => {
  const mgr = createProjectManager();
  const project = mgr.createProject({ ownerId: 'owner-1', title: 'Delta Dawn', format: 'film', region: 'Hyderabad', primaryLanguage: 'telugu' });
  assert.equal(project.evidenceStatus, 'PENDING');

  // Owner cannot self-approve
  assert.throws(
    () => mgr.setProjectVerification({ projectId: project.id, publisherVerified: true, photoIdLiveMatch: true, evidenceStatus: 'APPROVED', reviewerRole: 'OWNER' }),
    /REVIEWER_AUTHORITY_REQUIRED/,
  );

  // PENDING -> SUBMITTED -> CORRECTION -> SUBMITTED -> REJECTED -> APPEAL -> APPROVED
  const sub1 = mgr.submitProjectVerification({ ownerId: 'owner-1', projectId: project.id, expectedVersion: 1, action: 'SUBMIT', note: 'Initial submission' });
  assert.equal(sub1.evidenceStatus, 'SUBMITTED');

  const corr = mgr.setProjectVerification({ projectId: project.id, publisherVerified: false, photoIdLiveMatch: false, evidenceStatus: 'CORRECTION', evidenceNote: 'Attach clearer call sheet.', reviewerRole: 'TRUST_OFFICER' });
  assert.equal(corr.evidenceStatus, 'CORRECTION');

  // Wrong owner cannot resubmit
  assert.throws(
    () => mgr.submitProjectVerification({ ownerId: 'other-owner', projectId: project.id, expectedVersion: corr.version, action: 'SUBMIT' }),
    /FORBIDDEN/,
  );

  const sub2 = mgr.submitProjectVerification({ ownerId: 'owner-1', projectId: project.id, expectedVersion: corr.version, action: 'SUBMIT', note: 'Updated call sheet' });
  assert.equal(sub2.evidenceStatus, 'SUBMITTED');

  const rej = mgr.setProjectVerification({ projectId: project.id, publisherVerified: false, photoIdLiveMatch: false, evidenceStatus: 'REJECTED', evidenceNote: 'Incomplete proof.', reviewerRole: 'TRUST_OFFICER' });
  assert.equal(rej.evidenceStatus, 'REJECTED');

  assert.throws(
    () => mgr.submitProjectVerification({ ownerId: 'owner-1', projectId: project.id, expectedVersion: rej.version, action: 'APPEAL', note: 'no' }),
    /APPEAL_REASON_REQUIRED/,
  );

  const app = mgr.submitProjectVerification({ ownerId: 'owner-1', projectId: project.id, expectedVersion: rej.version, action: 'APPEAL', note: 'Providing secondary verifiable production memo.' });
  assert.equal(app.evidenceStatus, 'APPEAL');

  const approved = mgr.setProjectVerification({ projectId: project.id, publisherVerified: true, photoIdLiveMatch: true, evidenceStatus: 'APPROVED', evidenceRef: 'ev-j12-ok', reviewerRole: 'TRUST_OFFICER' });
  assert.equal(approved.evidenceStatus, 'APPROVED');
  assert.equal(approved.publisherVerified, true);
});
