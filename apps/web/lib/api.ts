export type ApiResult<T = unknown> = {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
};

const FRIENDLY_ERRORS: Record<string, string> = {
  INVALID_DEADLINE: 'Choose a future application closing time or leave it blank.',
  OPPORTUNITY_CLOSED: 'Applications have closed. Your saved draft is retained.',
  AGREED_PLAN_REQUIRED: 'Choose an interview from the applicant’s agreed plan. Update the agreement with a notice before adding a different interview.',
  INVALID_OPENING_PLAN: 'Add between one and twelve interview rounds, each with a title and an authorized evaluator.',
  EVALUATOR_PERMISSION_REQUIRED: 'Choose the opening owner or an active project coordinator as evaluator.',
  PLAN_NOTICE_REQUIRED: 'Explain the plan change before applying it to an existing applicant.',
  REQUIRED_TEST_INCOMPLETE: 'Submit the assessment required by this opening before applying.',
  QUALIFICATION_REVIEW_FORBIDDEN: 'An independent reviewer needs the assigned case, an active grant and current MFA.',
  QUALIFICATION_EVIDENCE_REQUIRED: 'A verification reference and a future expiry are required.',
  DRAFT_VERSION_CONFLICT: 'This draft changed in another tab. Your text is still here. Copy it before reloading the latest saved draft.',
  INVALID_REEL_URL: 'Use an HTTPS YouTube or Vimeo reel URL without embedded credentials.',
  RIGHTS_AND_TITLE_REQUIRED: 'Enter a title and confirm your rights to this reel.',
  REVISION_CONFLICT: 'This role changed. Reload the catalogue before saving.',
  REVIEW_FORBIDDEN: 'An active administrative grant and current MFA are required.',
  // Keep friendly error mapping identical for both synthetic and bridged local OIDC accounts.
  SESSION_REQUIRED: 'Your session expired or you are signed out. Sign in to continue.',
  INVALID_CHALLENGE: 'That verification token is invalid, expired, or already used.',
  INVALID_CODE: 'That OTP code does not match. Check the code and try again.',
  RETRY_CAP_EXCEEDED: 'Too many wrong attempts. Request a new OTP code to continue.',
  SYNTHETIC_ONLY: 'Local sandbox only accepts @example.invalid emails and +91000000XXXX phones.',
  DUPLICATE_EXTERNAL_IDENTITY: 'That synthetic subject is already registered. Choose a new subject ID.',
  HANDLE_TAKEN: 'That handle is already claimed by another creator.',
  HANDLE_RETIRED: 'That handle was retired and cannot be reused.',
  RESERVED_HANDLE: 'That handle is reserved for platform safety.',
  INVALID_HANDLE: 'Handles must be 3–30 characters: lowercase letters, numbers, dots, underscores, or hyphens (no repeats).',
  ACCOUNT_ALREADY_HAS_HANDLE: 'You already have a handle. Use Rename Handle in Profile Settings.',
  RENAME_COOLDOWN_ACTIVE: 'Handle rename is on cooldown to prevent impersonation.',
  INVALID_PERSONA: 'Select a valid craft role from the 11 film departments.',
  STAGE_NAME_REQUIRED: 'Enter a public stage name.',
  UNSAFE_LINK_SCHEME: 'Only http:// and https:// links without embedded credentials are accepted.',
  RIGHTS_DECLARATION_REQUIRED: 'Confirm you own the rights before uploading.',
  INVALID_IMAGE: 'Upload a valid PNG image no larger than 40 KiB.',
  QUOTA_EXCEEDED: 'Storage quota reached (10 MiB synthetic limit).',
  REGISTRATION_INCOMPLETE: 'Complete email verification, mobile OTP, and 18+ consent first.',
  CSRF_DENIED: 'Security check rejected this cross-origin request. Reload and retry.',
  API_UNAVAILABLE: 'Local API is unreachable. Confirm pnpm local or ./tools/studio.ps1 is running.',
  FORBIDDEN: 'You do not have permission for this action.',
  FORBIDDEN_SECURITY_HISTORY: 'You can only view your own security history.',
  PROFILE_NOT_FOUND: 'No public profile matches that handle or account yet.',
  PUBLISHER_VERIFICATION_REQUIRED: 'Publishing requires verified publisher authority + photo ID live match. An independent reviewer must approve your project in /reviews.',
  PROJECT_EVIDENCE_REQUIRED: 'Project evidence must be APPROVED (and not withdrawn) before publishing.',
  VERSION_CONFLICT: 'This role call was updated in another tab. Refresh before applying changes.',
  INVALID_TRANSITION: 'That status transition is not allowed from the current lifecycle state.',
  OPPORTUNITY_NOT_OPEN: 'This role call is paused or closed. Your application draft is safely saved.',
  EPISODES_SERIES_ONLY: 'Episodes are only supported on series projects.',
  INVERTED_COMPENSATION_RANGE: 'Minimum compensation cannot be greater than maximum compensation.',
  COMPENSATION_PERIOD_REQUIRED: 'Paid internships require an explicit duration/period (e.g. 3 months).',
  INVALID_CURSOR: 'Search filters or permissions changed. Running a fresh search resets pagination.',
  APPEAL_REQUIRES_DIFFERENT_REVIEWER: 'Appeals must be assigned to a different reviewer than the original evaluator.',
  VAULT_ACCESS_DENIED: 'Assessment rooms are strictly isolated from Vault membership.',
  ROOM_EXPIRED: 'This confidential assessment room invite has expired.',
  ASSET_NOT_ASSIGNED: 'That asset is not assigned to this assessment room invite.',
  SELF_APPLICATION_DENIED: 'You cannot apply to your own role call.',
  DUPLICATE_RECORD: 'You already have an active application for this role call.',
  INVALID_QUALIFYING_BASIS: 'Select a valid qualifying basis for your application.',
  EXPECTED_VERSION_REQUIRED: 'Reload the application before recording a decision.',
  AUTOMATED_DECISION_FORBIDDEN: 'Consequential hiring decisions must be made by a recorded human reviewer.',
  APPLICATION_IDENTITY_REQUIRED: 'Your draft is saved. You need a current personal identity verification or an independently verified identity credential to apply.',
  APPLICATION_EVIDENCE_REQUIRED: 'Edit your draft and submit an assessment for this role or select cleared portfolio work.',
  SHORTLIST_REQUIRED: 'Shortlist this applicant before scheduling an interview.',
  INVALID_SCHEDULE_TIME: 'Choose a valid date and time in the future.',
  PLAN_VERSION_CONFLICT: 'This interview changed in another tab. Reload before rescheduling.',
  INTERVIEW_CANCELLED: 'This interview is already cancelled.',
  PLAN_VERSION_REQUIRED: 'Reload the interview round before cancelling or rescheduling.',
  INTERVIEW_SLOT_CONFLICT: 'That interview time overlaps another scheduled round for this coordinator.',
  INVALID_DURATION: 'Interview duration must be between 15 and 180 minutes.',
  IMMUTABLE_REVISION_LEDGER: 'Historical interview plan revisions cannot be altered or deleted.',
  OUTSIDE_AVAILABILITY_WINDOW: 'That time falls outside the coordinator’s declared weekly availability window.',
  DELEGATE_REVOKED: 'Access to this project thread or interview has been revoked by the project owner.',
  DELEGATE_ALREADY_ACTIVE: 'That team member already has an active grant for this role.',
  SELF_DELEGATION_DENIED: 'You already own this project; delegate access is only for other accounts.',
  INVALID_AVAILABILITY_WINDOW: 'Choose a valid day (Sun–Sat) and end time later than start time.',
  INVALID_TIMEZONE: 'Enter a valid IANA timezone (e.g. Asia/Kolkata).',
  MESSAGE_CURSOR_INVALID: 'Pagination state changed. Reloading the latest messages resets the view.',
  MESSAGE_REQUEST_CONFLICT: 'Refresh the conversation and check the previous message before sending again.',
  INVALID_APPLICATION_TRANSITION: 'That application status transition is not permitted from the current state.',
  RESPECTFUL_MESSAGE_REQUIRED: 'Include a clear, respectful message (at least 5 characters) when rejecting an application.',
  PRIOR_ROUND_REQUIRED: 'Schedule the previous interview round before adding a later round.',
  INVALID_MEETING_URL: 'Meeting links must use HTTPS with no embedded credentials.',
  UNAPPROVED_MEETING_PROVIDER: 'Only Google Meet, Microsoft Teams, or Zoom HTTPS links are approved.',
  MANDATORY_NOTIFICATION_LOCKED: 'Mandatory account and Vault security alerts cannot be muted.',
  MFA_STEP_UP_REQUIRED: 'A fresh MFA step-up assertion is required for Studio Vault actions.',
  VERIFIED_PROJECT_REQUIRED: 'Independent reviewer verification is required before creating a Studio Vault.',
  NO_CANDIDATE_VAULT_MEMBERSHIP: 'Active applicants cannot receive Studio Vault grants during B06.',
  HIRING_UNAVAILABLE: 'Hiring service is temporarily unavailable. Retry in a moment.',
  STALE_VERSION: 'This record was updated in another tab. Reload to review the latest version.',
  OFFER_ALREADY_EXISTS: 'An active offer already exists for this application.',
  OFFER_STATE_CONFLICT: 'This offer cannot be changed in its current state.',
  APPLICATION_NOT_SELECTED: 'Move the application to Shortlisted or Interviewing before drafting an offer.',
  PROVISIONAL_CANDIDATE_UNRESOLVED: 'Resolve the provisional assessment review before issuing an offer, even if the Vault is ready.',
  CANDIDATE_ID_NOT_VERIFIED: 'Verified, unexpired government identity is required before issuing this offer.',
  CANDIDATE_ID_REVOKED_OR_EXPIRED: 'Identity verification expired or was revoked. Renew verification before accepting.',
  VAULT_NOT_READY: 'Create and verify a READY Studio Vault for this project before issuing an offer.',
  VACANCY_FILLED: 'All open headcount slots for this role call have been filled.',
  ONBOARDING_DEADLINE_REQUIRED: 'Set an onboarding deadline (local date/time, timezone, and UTC instant).',
  TERMS_HASH_MISMATCH: 'Offer terms changed since your last preview. Review the updated version before accepting.',
  IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY: 'A different request body was sent with the same idempotency key.',
  OUT_OF_ORDER_STEP: 'Complete the previous onboarding step before continuing.',
  DEADLINE_EXPIRED_OWNER_REVIEW: 'The onboarding deadline has passed. Wait for the project owner to extend, close, or escalate.',
  LOCKDOWN_PROOF_REQUIRED: 'Confidential content requires an approved lockdown browser proof. Non-confidential alternatives stay available.',
  MEMBERSHIP_NOT_ACTIVE: 'Active, non-revoked project membership is required to access this document.',
  FOLDER_OWNER_ONLY: 'This folder is restricted to the project owner.',
  DEPARTMENT_FORBIDDEN: 'This folder is restricted to another department.',
  TASK_DEPENDENCY_CYCLE: 'That dependency would create a circular loop on the project board.',
  CROSS_PROJECT_TASK_DEPENDENCY: 'Task dependencies must stay within the same project.',
  ASSIGNEE_NOT_IN_PROJECT: 'Tasks can only be assigned to the owner or an active member of this project.',
  ENGAGEMENTS_UNAVAILABLE: 'Engagements service is temporarily unavailable. Retry in a moment.',
  RATE_LIMITED: 'Too many attempts. Wait briefly before retrying.',
  INVALID_RECEIPT_CODE: 'Enter the 16-digit confidential receipt code (digits only or XXXX-XXXX-XXXX-XXXX).',
  INVALID_SUMMARY: 'Describe the concern with at least 10 characters.',
  APPEAL_WINDOW_EXPIRED: 'The 7-day appeal hold window has expired.',
  SPOOFED_WEB_HEADER_DENIED: 'Privileged web session and fresh MFA are required. Client headers cannot bypass authorization.',
  PRIVILEGED_SESSION_REQUIRED: 'Open this control from a privileged web session with fresh MFA.',
  PRIVILEGED_CAPABILITY_REQUIRED: 'Your account does not hold an active timed capability grant for this console. Assign the capability via an independent admin grant and complete fresh MFA.',
  BETA_GATE_CLOSED: 'Beta enrollment is closed until required human approvals match the exact build SHA.',
  GOVERNANCE_UNAVAILABLE: 'Governance service is temporarily unavailable. Retry in a moment.',
  COHORT_CLOSED: 'This pilot cohort is closed or stopped.',
  SYNTHETIC_EXCLUDED_FROM_LIVE_PILOT: 'Synthetic productions cannot be enrolled in an active live pilot cohort.',
  PILOT_UNAVAILABLE: 'Pilot operations service is temporarily unavailable.',
};

export function formatApiError(code?: string, status?: number): string {
  if (code && FRIENDLY_ERRORS[code]) return FRIENDLY_ERRORS[code];
  if (status === 401) return FRIENDLY_ERRORS.SESSION_REQUIRED;
  if (status === 403) return FRIENDLY_ERRORS.FORBIDDEN;
  if (status === 503 || status === 0) return FRIENDLY_ERRORS.API_UNAVAILABLE;
  return code ? code.replaceAll('_', ' ').toLowerCase() : 'Request failed. Please try again.';
}

export async function apiFetch<T = Record<string, unknown>>(
  endpoint: string,
  options?: {
    method?: 'GET' | 'POST';
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs?: number;
  },
): Promise<ApiResult<T>> {
  const method = options?.method ?? (options?.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = {
    'x-mf-csrf': '1',
    ...(options?.headers ?? {}),
  };
  if (method === 'POST') headers['content-type'] = 'application/json';

  try {
    const res = await fetch(`/api/proxy/${endpoint}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: method === 'POST' ? JSON.stringify(options?.body ?? {}) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(options?.timeoutMs ?? 10000),
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    return {
      ok: res.ok,
      status: res.status,
      data,
      error: res.ok ? undefined : data?.error ?? 'REQUEST_FAILED',
    };
  } catch {
    return {
      ok: false,
      status: 0,
      data: {} as T,
      error: 'API_UNAVAILABLE',
    };
  }
}
