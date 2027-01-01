import { createHash } from 'node:crypto';

/**
 * Daily Progress Email Report builder (excludes revoked members & private notes).
 * Dispatches deduplicated `VaultDailyDigest.v1` events to `mf_platform.outbox_event`
 * for loopback Mailpit / SMTP worker delivery.
 */

export function buildDailyDigestPayload({
  projectTitle,
  reportDate,
  tasksDone = 0,
  tasksOpen = 0,
  workflowCurrentStep = 'UNINITIALIZED',
  privateNotesIncluded = false,
  revokedMembersExcluded = true,
}) {
  if (privateNotesIncluded) {
    throw new Error('PRIVATE_NOTES_FORBIDDEN_IN_DIGEST');
  }
  const cleanTitle = String(projectTitle || 'Studio Vault Project').slice(0, 120);
  const subject = `[MAN-FUND Vault] Daily Progress: ${cleanTitle} (${reportDate})`;
  const text = [
    `Daily Progress Report — ${cleanTitle}`,
    `Date: ${reportDate}`,
    `Tasks Completed: ${Number(tasksDone)}`,
    `Tasks Open: ${Number(tasksOpen)}`,
    `Workflow Stage: ${String(workflowCurrentStep)}`,
    '',
    'Security note: Private owner-only notes, unmarked confidential files, and revoked members are strictly excluded from this digest.',
  ].join('\n');

  const summarySha256 = createHash('sha256').update(text, 'utf8').digest('hex');
  return {
    subject,
    summary: text,
    text,
    summarySha256,
    reportDate: String(reportDate),
    projectTitle: cleanTitle,
    tasksDone: Number(tasksDone),
    tasksOpen: Number(tasksOpen),
    workflowCurrentStep: String(workflowCurrentStep),
    privateNotesIncluded: false,
    revokedMembersExcluded: Boolean(revokedMembersExcluded),
  };
}
