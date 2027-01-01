import {
  appendQueryString,
  createTypedApiClient,
  OPENAPI_OPERATIONS,
  type ApiQueryParams,
  type OpenApiEndpoint,
  type OpenApiGetEndpoint,
  type OpenApiOperationMeta,
  type OpenApiPostEndpoint,
  type ProxyApiEndpoint,
  type ProxyApiGetEndpoint,
  type ProxyApiPostEndpoint,
  type ProxyGetResponseMap,
  type ProxyPostRequestMap,
  type ProxyPostResponseMap,
  type TypedRequestOptions,
} from './generated-api.ts';

export {
  appendQueryString,
  createTypedApiClient,
  OPENAPI_OPERATIONS,
};
export type {
  ApiQueryParams,
  OpenApiEndpoint,
  OpenApiGetEndpoint,
  OpenApiOperationMeta,
  OpenApiPostEndpoint,
  ProxyApiEndpoint,
  ProxyApiGetEndpoint,
  ProxyApiPostEndpoint,
  ProxyGetResponseMap,
  ProxyPostRequestMap,
  ProxyPostResponseMap,
  TypedRequestOptions,
};

export type ApiResponseKind = 'json' | 'no-content' | 'binary';

export type ApiErrorKind =
  | 'network'
  | 'timeout'
  | 'aborted'
  | 'auth'
  | 'forbidden'
  | 'conflict'
  | 'precondition'
  | 'rate_limit'
  | 'client'
  | 'server'
  | 'malformed'
  | 'validation'
  | 'unexpected_no_content';

export type ApiReconciliationState = 'not_needed' | 'safe_to_retry' | 'reconcile_before_retry';

export type ResponseValidationResult =
  | boolean
  | {
      ok: boolean;
      error?: string;
      issues?: string[];
    };

export interface ApiFetchOptions extends TypedRequestOptions {
  expectedResponse?: ApiResponseKind;
  /** Top-level keys that must be present (own property and not undefined) on a JSON object payload. */
  requiredFields?: readonly string[];
  /** Custom runtime validator executed against parsed JSON payloads on 2xx responses. */
  validate?: (data: unknown) => ResponseValidationResult;
  /** Allowed MIME types (exact match or prefix ending in '/') for binary responses. */
  acceptContentTypes?: readonly string[];
  /** Allow zero-byte binary responses (default false). */
  allowEmpty?: boolean;
}

export type ApiResult<T = unknown> = {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
  errorKind?: ApiErrorKind;
  contentType?: string;
  retryAfterSeconds?: number;
  outcomeUncertain?: boolean;
  reconciliation?: ApiReconciliationState;
  validationIssues?: string[];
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
  DRAFT_VERSION_REQUIRED: 'A newer draft already exists on the server. Compare both versions before overwriting or reloading.',
  INVALID_EXPECTED_VERSION: 'Draft revision must be a positive whole number. Reload the latest draft before saving.',
  VERIFICATION_UNAVAILABLE: 'Verification delivery is currently unavailable. Your details are preserved — retry later or contact support.',
  INVALID_PHONE: 'Enter a valid international phone number in E.164 format (for example, +919876543210).',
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
  CREDITS_DECISION_REQUIRED: 'Choose to record a credit or select Add later before continuing.',
  CREDIT_NOT_FOUND: 'That credit could not be found on your account. Save a credit or choose Add later.',
  INVALID_PROJECT_TITLE: 'Enter a project title between 2 and 140 characters.',
  INVALID_ROLE_TITLE: 'Enter a role title between 2 and 100 characters.',
  INVALID_CREDIT_YEAR: 'Enter a valid credit year between 1900 and 2100, or leave it blank.',
  STAGE_NAME_REQUIRED: 'Enter a public stage name.',
  UNSAFE_LINK_SCHEME: 'Only http:// and https:// links without embedded credentials are accepted.',
  RIGHTS_DECLARATION_REQUIRED: 'Confirm you own the rights before uploading.',
  INVALID_IMAGE: 'Upload a valid PNG image no larger than 40 KiB.',
  QUOTA_EXCEEDED: 'Storage quota reached (10 MiB synthetic limit).',
  REGISTRATION_INCOMPLETE: 'Complete email verification, mobile OTP, and 18+ consent first.',
  CSRF_DENIED: 'Security check rejected this cross-origin request. Reload and retry.',
  API_UNAVAILABLE: 'Local API is unreachable. Confirm pnpm local or ./tools/studio.ps1 is running.',
  INVALID_JSON_RESPONSE: 'The server returned an unreadable response. Your form input is still here; check whether the change was saved before retrying.',
  UNEXPECTED_EMPTY_RESPONSE: 'The server returned an empty response when data was expected. Your form input is still here; check status before retrying.',
  UNEXPECTED_NO_CONTENT: 'The server returned no content when data was expected. Your form input is still here; check status before retrying.',
  UNEXPECTED_CONTENT_TYPE: 'The server returned an unexpected response format. Your form input is still here; check status before retrying.',
  INVALID_RESPONSE_SHAPE: 'The server response was missing required details. Your form input is still here; check status before retrying.',
  REQUEST_TIMEOUT: 'The request timed out before finishing. Check whether your change was saved before retrying.',
  REQUEST_ABORTED: 'The request was cancelled before finishing. Check whether your change was saved before retrying.',
  CONFLICT: 'This action conflicted with the latest server state. Reload to review before retrying.',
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
  CANDIDATE_ELIGIBILITY_REVOKED: 'Candidate eligibility proof was revoked or flagged. Restore proof before continuing.',
  PROJECT_VERIFICATION_REVOKED: 'Project verification is no longer current. Acceptance is paused until verification is restored.',
  OFFER_DEADLINE_EXPIRED: 'This offer deadline has passed. Ask the project owner to issue a revised offer.',
  INVALID_IDEMPOTENCY_KEY: 'Invalid idempotency key. Retry with a single consistent request key (up to 128 characters).',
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
  CHANNEL_NOT_FOUND: 'That channel could not be found or is no longer accessible.',
  CHANNEL_EXISTS: 'A channel with that slug already exists.',
  CHANNEL_ARCHIVED: 'This channel is archived and read-only.',
  NOT_CHANNEL_MEMBER: 'Join the channel before reading or posting here.',
  POST_NOT_FOUND: 'That message no longer exists.',
  POST_BURNED: 'This burn-on-read message has already been wiped.',
  POST_NOT_BURN_ON_READ: 'Only burn-on-read messages can be revealed or wiped.',
  BURN_ON_READ_IMMUTABLE: 'Burn-on-read messages cannot be edited or restored.',
  LAST_OWNER_PROTECTED: 'Channels must keep at least one owner before you can leave or demote.',
  DM_INVITE_FORBIDDEN: 'Direct 1:1 messages cannot invite additional members. Start a Group DM instead.',
  DM_KICK_FORBIDDEN: 'Members cannot be removed from a 1:1 direct message.',
  GROUP_DM_LIMIT: 'Group DMs support between 2 and 8 participants.',
  SELF_DM_FORBIDDEN: 'Choose at least one other member for a direct message.',
  BLOCKED_USER: 'This action is unavailable due to a safety block.',
  JOIN_REQUEST_EXISTS: 'You already have a join request on file for this channel.',
  EMOJI_EXISTS: 'A custom emoji with that shortcode already exists.',
  INVALID_EMOJI: 'Use a lowercase shortcode (2–48 chars: a–z, 0–9, _, +, -) and a valid PNG or glyph.',
  INVALID_BOOKMARK_URL: 'Channel bookmarks must use a valid https:// URL.',
  INVALID_SCHEDULED_TIME: 'Choose a future date and time for a scheduled post.',
  SCHEDULED_IN_PAST: 'Scheduled posts must be set for a future time.',
  THREADGATE_REPLY_DENIED: 'Replies to this post are restricted by the author’s threadgate settings.',
  QUOTE_NOT_ALLOWED: 'The author of this post has disabled quoting.',
  ADR_012_DISABLED: 'Financial offerings, paid polls, and monetary fundraising are disabled.',
  POLL_CLOSED: 'This poll has closed and is no longer accepting responses.',
  POLL_ALREADY_SKIPPED: 'You already skipped this poll and cannot submit a vote.',
  POLL_ALREADY_VOTED: 'You already voted in this poll and cannot skip it.',
  INVALID_POLL_SELECTION: 'Select a valid option or range within the poll rules.',
  INVALID_POLL_SCALE_BOUNDS: 'Scale polls require an integer range where max is greater than min and (max - min) <= 20.',
  INVALID_POLL_OPTIONS: 'Choice polls require 2 to 15 non-empty options.',
  UNSAFE_ATTACHMENT_URL: 'Attachment links must use HTTPS without embedded credentials or private/local hosts.',
  MAX_ATTACHMENTS_EXCEEDED: 'A post supports at most 12 gallery or link attachments.',
  QUOTE_NOT_FOUND: 'That quote relationship was not found.',
  IMMUTABLE_QUOTE_KEY: 'Quote relationships cannot change their target posts.',
  SURVEY_ALREADY_SUBMITTED: 'You have already submitted a response to this survey.',
  SURVEY_CLOSED: 'This survey is closed.',
  INVALID_SURVEY: 'Add a title and at least one valid question to create a survey.',
  SOURCE_ATTRIBUTION_REQUIRED: 'Industry news submissions require a valid source attribution URL.',
  UNSAFE_SOURCE_ATTRIBUTION: 'Source attribution must be a valid https:// URL without embedded credentials or private/local hosts.',
  POLL_ALREADY_EXISTS: 'This post already has an attached poll.',
  INVALID_POST_BODY: 'Post text must be between 3 and 4,000 characters.',
  INVALID_POLL_QUESTION: 'Poll questions must be between 5 and 240 characters.',
  POLL_SKIP_DISABLED: 'Skipping is disabled for this poll.',
  POLL_SKIP_NOT_ALLOWED: 'Skipping is disabled for this poll.',
  INVALID_SURVEY_ANSWERS: 'Complete all required survey questions within their allowed bounds.',
  SPAM_FILTER_HELD: 'This post was held by spam filters. Revise the text and try again.',
  SPAM_DETECTED: 'This post was flagged by spam filters. Revise the text and try again.',
  COAUTHOR_NOT_MEMBER: 'Co-authors on organization or space articles must already be active members of that organization or space.',
  TOO_MANY_TAGS: 'Articles can have at most 4 tags.',
  SELF_COAUTHOR_DENIED: 'You are already the primary author of this article.',
  IMMUTABLE_COAUTHOR_KEY: 'Co-author links cannot be reassigned; remove and re-invite instead.',
  SERIES_UNPERMITTED: 'You can only attach articles to a series you own or within an organization/space where you are an active member.',
  ARTICLE_NOT_FOUND: 'That article could not be found or is no longer accessible.',
  SERIES_NOT_FOUND: 'That article series could not be found.',
  CONTEXT_NOTE_NOT_FOUND: 'That context note could not be found.',
  INVALID_ARTICLE_SUMMARY: 'Article summary must be 300 characters or fewer.',
  ARTICLE_REVISION_CONFLICT: 'This article changed in another tab. Reload the latest version before saving.',
  CANONICAL_URL_CONFLICT: 'Another published article already uses that canonical URL.',
  INVALID_CANONICAL_URL: 'Canonical URL must be an http:// or https:// URL without embedded credentials or local hosts.',
  INVALID_COVER_IMAGE_URL: 'Cover image URL must be a valid https:// URL without embedded credentials or local hosts.',
  INVALID_SERIES_TITLE: 'Series title must be between 2 and 120 characters.',
  INVALID_SERIES_SLUG: 'Series slug must be 2 to 80 lowercase letters, numbers, hyphens, or underscores.',
  INVALID_SERIES_DESCRIPTION: 'Series description must be 500 characters or fewer.',
  INVALID_NOTE_TEXT: 'Context notes must be between 10 and 1,000 characters.',
  INVALID_NOTE_KIND: 'Choose Context, Correction, or Source for the context note type.',
  COAUTHOR_NOT_FOUND: 'No active creator account matches that co-author @handle.',
  COAUTHOR_ALREADY_INVITED: 'That creator already has a pending or accepted co-author invitation.',
  COAUTHOR_INVITE_NOT_FOUND: 'That co-author invitation was not found.',
  INVALID_COAUTHOR_DECISION: 'Choose Accept or Decline to respond to a co-author invitation.',
  INVALID_COAUTHOR_HANDLE: 'Enter a valid creator @handle to invite as co-author.',
  INVALID_TITLE: 'Article title must be between 3 and 180 characters.',
  INVALID_BODY: 'Markdown body must be between 1 and 100,000 characters.',
  INVALID_SLUG: 'Article slug must be 2 to 120 lowercase letters, numbers, hyphens, or underscores.',
  INVALID_TAG: 'Tags must be 1 to 32 lowercase letters, numbers, hyphens, or underscores.',
  INVALID_TAGS: 'Provide up to 4 valid tags.',
  INVALID_AI_DISCLOSURE_LEVEL: 'Choose a valid AI disclosure level.',
  INVALID_STATUS: 'Choose a valid article status (Draft, Published, Unlisted, or Archived).',
  INVALID_SERIES_POSITION: 'Series order must be a positive whole number.',
  STARTER_PACK_NOT_FOUND: 'That starter pack could not be found or is no longer accessible.',
  COLLECTION_NOT_FOUND: 'That curated collection could not be found or is private.',
  FEED_CONFIG_NOT_FOUND: 'That custom feed configuration could not be found.',
  SHORT_LINK_NOT_FOUND: 'That short link does not exist or has expired.',
  SAFELINK_URL_BLOCKED: 'SafeLink blocked that destination URL due to safety or local-network rules.',
  ADR_009_FTS_ONLY: 'Custom feeds use full-text search (FTS) ranking only; semantic search is disabled.',
  INVALID_SEARCH_DATE: 'Use a valid YYYY-MM-DD or ISO-8601 calendar date for since: or until:.',
  INVALID_DATE_RANGE: 'The since: date cannot be later than the until: date.',
  MEMBER_NOT_FOUND: 'No active creator profile matches that @handle.',
  TOO_MANY_MEMBERS: 'Starter packs support up to 50 creators.',
  TOO_MANY_FEEDS: 'Starter packs support up to 5 custom feeds.',
  COLLECTION_ITEM_NOT_FOUND: 'That item could not be found or is not accessible to add.',
  TOO_MANY_COLLECTION_ITEMS: 'Curated collections support up to 100 items.',
  INVALID_FEED_NAME: 'Feed name must be between 2 and 60 characters.',
  INVALID_FEED_WEIGHT: 'Feed weights must be numbers between 0 and 10.',
  INVALID_LOOKBACK_HOURS: 'Lookback window must be between 1 and 720 hours.',
  INVALID_PATTERN: 'Choose domain, subdomain, or url for the SafeLink pattern.',
  INVALID_ACTION: 'Choose allow, warn, block, or whitelist for the SafeLink action.',
  SLUG_CONFLICT: 'You already have an article with that URL slug. Choose a different slug.',
  UNSUPPORTED_MEDIA_FORMAT_DISABLED: 'HEIC, HEIF, and AVIF formats are disabled (ADR-020). Upload PNG, JPEG, GIF, WebP, PDF, TXT/MD, or bounded preview MP4/WebM.',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported file format. Upload PNG, JPEG, GIF, WebP, PDF, TXT/MD, or bounded preview MP4/WebM.',
  CHUNK_SHA256_MISMATCH: 'Chunk SHA-256 checksum mismatch detected. Retry uploading the chunk.',
  FILE_SHA256_MISMATCH: 'Full-file SHA-256 checksum mismatch detected after assembly. No media was published.',
  MEDIA_QUARANTINED: 'This media item was blocked or quarantined by safety checks and cannot be attached.',
  INCOMPLETE_CHUNKS: 'Some upload chunks are missing. Resume or retry missing chunks before assembling.',
  INVALID_CHUNK_SIZE: 'Chunk size or total chunk count is outside allowed bounds.',
  INVALID_CHUNK_INDEX: 'Chunk index is out of bounds for this upload session.',
  INVALID_CHUNK_BYTE_SIZE: 'Uploaded chunk byte length does not match the expected chunk size.',
  SESSION_EXPIRED: 'This upload session expired. Start a new upload.',
  SESSION_NOT_OPEN: 'This upload session is no longer open.',
  SESSION_NOT_FOUND: 'Upload session could not be found.',
  CHUNK_CONFLICT: 'A different chunk was already uploaded for that chunk index.',
  INVALID_FILE_SIZE: 'File size exceeds allowed bounds (10 MiB max for images/documents, 8 MiB max for video previews).',
  INVALID_TOTAL_BYTES: 'File size exceeds allowed bounds (10 MiB max for images/documents, 8 MiB max for video previews).',
  INVALID_FILENAME: 'Enter a valid filename (1 to 255 characters).',
  INVALID_MIME_TYPE: 'Unsupported or missing MIME type.',
  INVALID_MEDIA_KIND: 'Media kind must be image, document, or video_preview.',
  INVALID_SHA256: 'SHA-256 checksum must be a 64-character lowercase hex digest.',
  INVALID_ALT_TEXT: 'ALT text must be 2,000 characters or fewer.',
  INVALID_FOCAL_POINT: 'Focal point coordinates must be between -1.00 and +1.00.',
  MEDIA_NOT_FOUND: 'That media item could not be found.',
  QUARANTINED_MALWARE: 'Upload quarantined: malware signature detected (EICAR blocked).',
  REJECTED_TYPE_MISMATCH: 'File bytes do not match the declared media type.',
  REJECTED_VIDEO_BOUNDS: 'Video preview exceeds ADR-020 bounds (max 8 MiB, 30s, 1280x720, 60 fps; HEVC/AV1 disabled).',
  REJECTED_DECODE: 'Media file could not be decoded safely.',
  REJECTED_UNSUPPORTED_FORMAT: 'HEIC, HEIF, and AVIF formats are disabled (ADR-020).',
  INTEGRITY_MISMATCH: 'Integrity verification failed during quarantine processing.',
  MAX_LABELERS_EXCEEDED: 'You can subscribe to at most 20 labelers. Unsubscribe from one before adding another.',
  APPEAL_REQUIRES_INDEPENDENT_REVIEWER: 'Appeals must be decided by a different governance reviewer than the original warning issuer.',
  SELF_WARNING_FORBIDDEN: 'You cannot issue an account warning to your own account.',
  SSRF_BLOCKED: 'Target URL was blocked by SSRF network protection.',
  SSRF_NON_PUBLIC_IP: 'Target URL resolved to a private or non-public IP address and was blocked.',
  SSRF_DNS_REBINDING_BLOCKED: 'Target URL failed DNS rebinding verification.',
  INVALID_CSV: 'CSV input is malformed or missing required columns (domain, severity, reason).',
  EMPTY_CSV: 'CSV input contains no domain block rows to import.',
  INVALID_RFC8058_BODY: 'One-click unsubscribe requires List-Unsubscribe=One-Click form data or a valid token.',
  INVALID_UNSUBSCRIBE_TOKEN: 'That unsubscribe token is invalid or missing.',
  UNSUBSCRIBE_TOKEN_NOT_FOUND: 'That unsubscribe token was not found.',
  UNSUBSCRIBE_TOKEN_EXPIRED: 'That unsubscribe token has expired.',
  INVALID_FILTER_TITLE: 'Enter a filter title between 1 and 256 characters.',
  INVALID_FILTER_ACTION: 'Choose warn, blur, or hide as the filter action.',
  INVALID_FILTER_CONTEXT: 'Select at least one valid filter context.',
  INVALID_FILTER_EXPIRY: 'Filter expiry must be between 60 seconds and 365 days.',
  INVALID_FILTER_KEYWORD: 'Each filter keyword must be 1 to 512 characters.',
  TOO_MANY_FILTER_KEYWORDS: 'A filter supports at most 100 keywords.',
  INVALID_FILTER_STATUS_ID: 'Filtered post IDs must be valid identifiers.',
  FILTER_NOT_FOUND: 'That custom filter could not be found.',
  LABELER_NOT_FOUND: 'That labeler was not found in the local catalog.',
  INVALID_MOD_LIST_TITLE: 'Moderation list title must be between 2 and 100 characters.',
  INVALID_MOD_LIST_PURPOSE: 'Choose mute, block, or curate for the moderation list purpose.',
  MOD_LIST_NOT_FOUND: 'That moderation list could not be found.',
  ACCOUNT_NOT_FOUND: 'No active account matches that @handle.',
  INVALID_NOTIFICATION_POLICY: 'Policy axes must be set to accept, filter, or drop.',
  NOTIFICATION_REQUEST_NOT_FOUND: 'That notification request could not be found.',
  INVALID_PUSH_ENDPOINT: 'Web Push endpoint must use a valid HTTPS URL (or loopback in test mode).',
  PUSH_ENDPOINT_INVALID: 'Web Push endpoint URL is invalid.',
  PUSH_SUBSCRIPTION_NOT_FOUND: 'No active Web Push subscription was found.',
  ENDPOINT_OWNED_BY_OTHER_ACCOUNT: 'That Web Push endpoint is registered to another account.',
  INVALID_FLAG_REASON: 'Select a valid reason for flagging this content.',
  FLAG_NOT_FOUND: 'That content flag could not be found.',
  INVALID_WARNING_REASON: 'Account warning reason must be at least 10 characters.',
  INVALID_APPEAL_REASON: 'Appeal explanation must be between 5 and 1,000 characters.',
  APPEAL_STATE_CONFLICT: 'This warning has already been appealed or resolved.',
  WARNING_NOT_FOUND: 'That account warning could not be found.',
  INVALID_DOMAIN: 'Enter a valid domain name (e.g. spam.example.com).',
  INVALID_DOMAIN_BLOCK_REASON: 'Provide a reason (up to 500 characters) for the domain block.',
  INVALID_RETENTION_DAYS: 'Retention days must be a whole number between 1 and 3,650.',
  COMPLIANCE_JOB_NOT_FOUND: 'That compliance export job could not be found.',
  COMPLIANCE_JOB_NOT_READY: 'This compliance export job is still processing or failed.',
  INVALID_WEBHOOK_NAME: 'Webhook name must be 1 to 100 characters.',
  INVALID_WEBHOOK_EVENTS: 'Select at least one valid webhook event type.',
  INVALID_WEBHOOK_SECRET: 'Webhook secret must be between 16 and 256 characters.',
  WEBHOOK_NOT_FOUND: 'That outbound webhook could not be found.',
  MODERATION_UNAVAILABLE: 'Moderation service is temporarily unavailable. Retry in a moment.',
};

export function formatApiError(code?: string, status?: number): string {
  if (code && FRIENDLY_ERRORS[code]) return FRIENDLY_ERRORS[code];
  if (status === 401) return FRIENDLY_ERRORS.SESSION_REQUIRED;
  if (status === 403) return FRIENDLY_ERRORS.FORBIDDEN;
  if (status === 409) return FRIENDLY_ERRORS.CONFLICT;
  if (status === 412) return FRIENDLY_ERRORS.STALE_VERSION;
  if (status === 429) return FRIENDLY_ERRORS.RATE_LIMITED;
  if (status === 503 || status === 0) return FRIENDLY_ERRORS.API_UNAVAILABLE;
  return code ? code.replaceAll('_', ' ').toLowerCase() : 'Request failed. Please try again.';
}

const SAFE_ERROR_CODE_RE = /^[A-Z0-9_]{1,80}$/;

function isWriteMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper !== 'GET' && upper !== 'HEAD';
}

function normalizeMimeType(contentType: string | null | undefined): string {
  if (!contentType) return '';
  return contentType.split(';')[0].trim().toLowerCase();
}

function isJsonContentType(contentType: string | null | undefined): boolean {
  const mime = normalizeMimeType(contentType);
  return mime === 'application/json' || mime === 'application/problem+json' || mime.endsWith('+json');
}

function isSuccessJsonContentType(contentType: string | null | undefined): boolean {
  const mime = normalizeMimeType(contentType);
  if (mime === 'application/problem+json') return false;
  return mime === 'application/json' || mime.endsWith('+json');
}

function matchesAcceptedContentType(mime: string, accepted: readonly string[]): boolean {
  if (!mime) return false;
  return accepted.some((entry) => {
    const target = entry.trim().toLowerCase();
    if (!target) return false;
    return target.endsWith('/') ? mime.startsWith(target) : mime === target;
  });
}

function parseRetryAfterSeconds(headerValue: string | null | undefined, data?: unknown): number | undefined {
  if (headerValue) {
    const trimmed = headerValue.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const secs = Math.ceil(Number(trimmed));
      if (Number.isFinite(secs) && secs >= 0) return secs;
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate)) {
      const delta = Math.ceil((parsedDate - Date.now()) / 1000);
      return Math.max(0, delta);
    }
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const candidate = (data as { retryAfterSeconds?: unknown }).retryAfterSeconds;
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      return Math.ceil(candidate);
    }
  }
  return undefined;
}

function extractProblemErrorCode(data: unknown): string | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const record = data as { code?: unknown; error?: unknown; status?: unknown };
  if (typeof record.code === 'string' && record.code.trim().length > 0) {
    return record.code.trim();
  }
  if (typeof record.error === 'string' && record.error.trim().length > 0) {
    return record.error.trim();
  }
  if (typeof record.status === 'string' && SAFE_ERROR_CODE_RE.test(record.status.trim())) {
    return record.status.trim();
  }
  return undefined;
}

function classifyHttpError(status: number): { fallbackCode: string; errorKind: ApiErrorKind } {
  if (status === 401) return { fallbackCode: 'SESSION_REQUIRED', errorKind: 'auth' };
  if (status === 403) return { fallbackCode: 'FORBIDDEN', errorKind: 'forbidden' };
  if (status === 409) return { fallbackCode: 'CONFLICT', errorKind: 'conflict' };
  if (status === 412) return { fallbackCode: 'VERSION_CONFLICT', errorKind: 'precondition' };
  if (status === 429) return { fallbackCode: 'RATE_LIMITED', errorKind: 'rate_limit' };
  if (status === 502 || status === 503 || status === 504) {
    return { fallbackCode: 'API_UNAVAILABLE', errorKind: 'server' };
  }
  if (status >= 500) return { fallbackCode: 'REQUEST_FAILED', errorKind: 'server' };
  return { fallbackCode: 'REQUEST_FAILED', errorKind: 'client' };
}

function reconciliationForHttpError(method: string, status: number): {
  outcomeUncertain: boolean;
  reconciliation: ApiReconciliationState;
} {
  if (!isWriteMethod(method)) {
    const retryable = status === 429 || status >= 500;
    return {
      outcomeUncertain: false,
      reconciliation: retryable ? 'safe_to_retry' : 'not_needed',
    };
  }
  if (status === 502 || status === 503 || status === 504 || status === 408) {
    return { outcomeUncertain: true, reconciliation: 'reconcile_before_retry' };
  }
  if (status === 409 || status === 412) {
    return { outcomeUncertain: false, reconciliation: 'reconcile_before_retry' };
  }
  if (status === 429) {
    return { outcomeUncertain: false, reconciliation: 'safe_to_retry' };
  }
  if (status >= 500) {
    return { outcomeUncertain: true, reconciliation: 'reconcile_before_retry' };
  }
  return { outcomeUncertain: false, reconciliation: 'not_needed' };
}

function buildMalformedResult<T>(
  method: string,
  status: number,
  error: string,
  errorKind: ApiErrorKind,
  contentType?: string,
  validationIssues?: string[],
): ApiResult<T> {
  const uncertain = isWriteMethod(method);
  return {
    ok: false,
    status,
    data: null as T,
    error,
    errorKind,
    ...(contentType ? { contentType } : {}),
    ...(validationIssues && validationIssues.length > 0 ? { validationIssues } : {}),
    outcomeUncertain: uncertain,
    reconciliation: uncertain ? 'reconcile_before_retry' : 'safe_to_retry',
  };
}

function validateJsonPayload(
  data: unknown,
  options?: Pick<ApiFetchOptions, 'requiredFields' | 'validate'>,
): { ok: true } | { ok: false; error: string; issues: string[] } {
  if (options?.requiredFields && options.requiredFields.length > 0) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues: ['root_not_object'] };
    }
    const obj = data as Record<string, unknown>;
    const missing = options.requiredFields.filter(
      (field) => !Object.prototype.hasOwnProperty.call(obj, field) || obj[field] === undefined,
    );
    if (missing.length > 0) {
      return {
        ok: false,
        error: 'INVALID_RESPONSE_SHAPE',
        issues: missing.map((field) => `missing:${field}`),
      };
    }
  }
  if (typeof options?.validate === 'function') {
    const outcome = options.validate(data);
    if (outcome === false) {
      return { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues: ['validation_failed'] };
    }
    if (typeof outcome === 'object' && outcome !== null && !outcome.ok) {
      return {
        ok: false,
        error: outcome.error || 'INVALID_RESPONSE_SHAPE',
        issues: outcome.issues && outcome.issues.length > 0 ? outcome.issues : ['validation_failed'],
      };
    }
  }
  return { ok: true };
}

function composeAbortSignal(
  timeoutMs: number,
  callerSignal?: AbortSignal,
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const safeTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.trunc(timeoutMs) : 10000;
  const timer = setTimeout(() => {
    timedOut = true;
    if (!controller.signal.aborted) {
      const reason = typeof DOMException === 'function'
        ? new DOMException('Request timed out', 'TimeoutError')
        : Object.assign(new Error('Request timed out'), { name: 'TimeoutError' });
      controller.abort(reason);
    }
  }, safeTimeoutMs);

  const onCallerAbort = () => {
    clearTimeout(timer);
    if (!controller.signal.aborted) {
      controller.abort(callerSignal?.reason);
    }
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

async function parseErrorResponse<T>(
  res: Response,
  method: string,
  contentType: string,
): Promise<ApiResult<T>> {
  let parsedData: unknown = null;
  try {
    const raw = await res.text();
    const trimmed = raw.trim();
    if (trimmed.length > 0 && (isJsonContentType(contentType) || trimmed.startsWith('{') || trimmed.startsWith('['))) {
      parsedData = JSON.parse(trimmed);
    }
  } catch {
    parsedData = null;
  }
  const { fallbackCode, errorKind } = classifyHttpError(res.status);
  const code = extractProblemErrorCode(parsedData) ?? fallbackCode;
  const retryAfterSeconds = parseRetryAfterSeconds(res.headers.get('retry-after'), parsedData);
  const { outcomeUncertain, reconciliation } = reconciliationForHttpError(method, res.status);
  return {
    ok: false,
    status: res.status,
    data: parsedData as T,
    error: code,
    errorKind,
    ...(contentType ? { contentType } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    outcomeUncertain,
    reconciliation,
  };
}

export async function apiFetch<T = Record<string, unknown>>(
  endpoint: ProxyApiEndpoint | `${ProxyApiEndpoint}?${string}`,
  options?: ApiFetchOptions,
): Promise<ApiResult<T>> {
  const method = (options?.method ?? (options?.body !== undefined ? 'POST' : 'GET')).toUpperCase();
  const isWrite = isWriteMethod(method);
  const expectedResponse: ApiResponseKind = options?.expectedResponse ?? 'json';
  const headers: Record<string, string> = {
    'x-mf-csrf': '1',
    ...(options?.headers ?? {}),
  };
  if (isWrite && options?.body !== undefined && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json';
  } else if (method === 'POST' && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json';
  }

  if (options?.signal?.aborted) {
    return {
      ok: false,
      status: 0,
      data: null as T,
      error: 'REQUEST_ABORTED',
      errorKind: 'aborted',
      outcomeUncertain: false,
      reconciliation: 'not_needed',
    };
  }

  const { signal, didTimeout, cleanup } = composeAbortSignal(options?.timeoutMs ?? 10000, options?.signal);
  try {
    const res = await fetch(`/api/proxy/${endpoint}`, {
      method,
      credentials: 'same-origin',
      headers,
      body:
        method === 'POST'
          ? JSON.stringify(options?.body ?? {})
          : isWrite && options?.body !== undefined
            ? JSON.stringify(options.body)
            : undefined,
      cache: 'no-store',
      signal,
    });
    const contentType = res.headers.get('content-type') || '';

    if (!res.ok) {
      return await parseErrorResponse<T>(res, method, contentType);
    }

    if (expectedResponse === 'no-content') {
      if (res.status === 204 || res.status === 205) {
        return {
          ok: true,
          status: res.status,
          data: null as T,
          ...(contentType ? { contentType } : {}),
        };
      }
      let raw: string;
      try {
        raw = await res.text();
      } catch (readErr) {
        if (didTimeout() || options?.signal?.aborted) throw readErr;
        raw = '';
      }
      if (raw.trim().length > 0) {
        return buildMalformedResult<T>(
          method,
          res.status,
          'INVALID_RESPONSE_SHAPE',
          'validation',
          contentType,
          ['expected_no_content'],
        );
      }
      return buildMalformedResult<T>(
        method,
        res.status,
        'INVALID_RESPONSE_SHAPE',
        'validation',
        contentType,
        [`expected_204_got_${res.status}`],
      );
    }

    if (expectedResponse === 'binary') {
      if (res.status === 204 || res.status === 205) {
        return buildMalformedResult<T>(
          method,
          res.status,
          'UNEXPECTED_NO_CONTENT',
          'unexpected_no_content',
          contentType,
        );
      }
      const mime = normalizeMimeType(contentType);
      if (options?.acceptContentTypes && options.acceptContentTypes.length > 0) {
        if (!matchesAcceptedContentType(mime, options.acceptContentTypes)) {
          return buildMalformedResult<T>(
            method,
            res.status,
            'UNEXPECTED_CONTENT_TYPE',
            'malformed',
            contentType,
          );
        }
      } else if (isJsonContentType(mime) || mime === 'text/html' || mime === 'text/plain') {
        return buildMalformedResult<T>(
          method,
          res.status,
          'UNEXPECTED_CONTENT_TYPE',
          'malformed',
          contentType,
        );
      }
      let blob: Blob;
      try {
        blob = await res.blob();
      } catch (readErr) {
        if (didTimeout() || options?.signal?.aborted) throw readErr;
        return buildMalformedResult<T>(
          method,
          res.status,
          'INVALID_RESPONSE_SHAPE',
          'malformed',
          contentType,
        );
      }
      if (blob.size === 0 && !options?.allowEmpty) {
        return buildMalformedResult<T>(
          method,
          res.status,
          'UNEXPECTED_EMPTY_RESPONSE',
          'malformed',
          contentType,
        );
      }
      return {
        ok: true,
        status: res.status,
        data: blob as T,
        ...(contentType ? { contentType } : {}),
      };
    }

    // Default: expectedResponse === 'json'
    if (res.status === 204 || res.status === 205) {
      return buildMalformedResult<T>(
        method,
        res.status,
        'UNEXPECTED_NO_CONTENT',
        'unexpected_no_content',
        contentType,
      );
    }
    if (contentType && !isSuccessJsonContentType(contentType)) {
      return buildMalformedResult<T>(
        method,
        res.status,
        'UNEXPECTED_CONTENT_TYPE',
        'malformed',
        contentType,
      );
    }
    let rawText: string;
    try {
      rawText = await res.text();
    } catch (readErr) {
      if (didTimeout() || options?.signal?.aborted) throw readErr;
      return buildMalformedResult<T>(
        method,
        res.status,
        'INVALID_JSON_RESPONSE',
        'malformed',
        contentType,
      );
    }
    if (rawText.trim().length === 0) {
      return buildMalformedResult<T>(
        method,
        res.status,
        'UNEXPECTED_EMPTY_RESPONSE',
        'malformed',
        contentType,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return buildMalformedResult<T>(
        method,
        res.status,
        'INVALID_JSON_RESPONSE',
        'malformed',
        contentType,
      );
    }
    if (parsed === null || typeof parsed !== 'object') {
      return buildMalformedResult<T>(
        method,
        res.status,
        'INVALID_RESPONSE_SHAPE',
        'validation',
        contentType,
        [parsed === null ? 'root_is_null' : 'root_not_object_or_array'],
      );
    }
    const validation = validateJsonPayload(parsed, options);
    if (!validation.ok) {
      return buildMalformedResult<T>(
        method,
        res.status,
        validation.error,
        'validation',
        contentType,
        validation.issues,
      );
    }
    return {
      ok: true,
      status: res.status,
      data: parsed as T,
      ...(contentType ? { contentType } : {}),
    };
  } catch (err) {
    if (didTimeout() || (err instanceof Error && err.name === 'TimeoutError')) {
      return {
        ok: false,
        status: 0,
        data: null as T,
        error: 'REQUEST_TIMEOUT',
        errorKind: 'timeout',
        outcomeUncertain: isWrite,
        reconciliation: isWrite ? 'reconcile_before_retry' : 'safe_to_retry',
      };
    }
    if (options?.signal?.aborted) {
      return {
        ok: false,
        status: 0,
        data: null as T,
        error: 'REQUEST_ABORTED',
        errorKind: 'aborted',
        outcomeUncertain: isWrite,
        reconciliation: isWrite ? 'reconcile_before_retry' : 'safe_to_retry',
      };
    }
    return {
      ok: false,
      status: 0,
      data: null as T,
      error: 'API_UNAVAILABLE',
      errorKind: 'network',
      outcomeUncertain: isWrite,
      reconciliation: isWrite ? 'reconcile_before_retry' : 'safe_to_retry',
    };
  } finally {
    cleanup();
  }
}

export async function apiFetchNoContent(
  endpoint: ProxyApiEndpoint | `${ProxyApiEndpoint}?${string}`,
  options?: Omit<ApiFetchOptions, 'expectedResponse' | 'requiredFields' | 'validate' | 'acceptContentTypes' | 'allowEmpty'>,
): Promise<ApiResult<null>> {
  return apiFetch<null>(endpoint, {
    ...options,
    expectedResponse: 'no-content',
  });
}

export async function apiPostNoContent<P extends ProxyApiPostEndpoint>(
  path: P,
  body?: ProxyPostRequestMap[P] | Record<string, unknown>,
  options?: Omit<ApiFetchOptions, 'method' | 'body' | 'expectedResponse' | 'requiredFields' | 'validate' | 'acceptContentTypes' | 'allowEmpty'>,
): Promise<ApiResult<null>> {
  return apiFetchNoContent(path, {
    ...options,
    method: 'POST',
    body: body ?? {},
  });
}

export async function apiFetchBinary(
  endpoint: ProxyApiEndpoint | `${ProxyApiEndpoint}?${string}`,
  options?: Omit<ApiFetchOptions, 'expectedResponse' | 'requiredFields' | 'validate'>,
): Promise<ApiResult<Blob | null>> {
  return apiFetch<Blob | null>(endpoint, {
    ...options,
    expectedResponse: 'binary',
  });
}

export async function apiGetBinary<P extends ProxyApiGetEndpoint>(
  path: P,
  query?: ApiQueryParams,
  options?: Omit<ApiFetchOptions, 'method' | 'body' | 'expectedResponse' | 'requiredFields' | 'validate'>,
): Promise<ApiResult<Blob | null>> {
  return apiFetchBinary(appendQueryString(path, query), {
    ...options,
    method: 'GET',
  });
}

export async function apiGet<
  P extends ProxyApiGetEndpoint,
  T = ProxyGetResponseMap[P],
>(
  path: P,
  query?: ApiQueryParams,
  options?: Omit<ApiFetchOptions, 'method' | 'body'>,
): Promise<ApiResult<T>> {
  return apiFetch<T>(appendQueryString(path, query), {
    ...options,
    method: 'GET',
  });
}

export async function apiPost<
  P extends ProxyApiPostEndpoint,
  T = ProxyPostResponseMap[P],
>(
  path: P,
  body?: ProxyPostRequestMap[P] | Record<string, unknown>,
  options?: Omit<ApiFetchOptions, 'method' | 'body'>,
): Promise<ApiResult<T>> {
  return apiFetch<T>(path, {
    ...options,
    method: 'POST',
    body: body ?? {},
  });
}

export async function reconcileUncertainWrite<TWrite, TRead>(params: {
  write: () => Promise<ApiResult<TWrite>>;
  reconcile: () => Promise<ApiResult<TRead>>;
  isApplied: (state: TRead) => boolean;
  retryWrite?: () => Promise<ApiResult<TWrite>>;
}): Promise<{
  outcome:
    | 'succeeded'
    | 'reconciled_applied'
    | 'reconciled_absent_retry_succeeded'
    | 'reconciled_absent_retry_failed'
    | 'reconciliation_failed'
    | 'failed';
  result: ApiResult<TWrite>;
  reconciledState?: TRead | null;
}> {
  const first = await params.write();
  if (first.ok) {
    return { outcome: 'succeeded', result: first };
  }
  const needsReconcile =
    first.outcomeUncertain === true || first.reconciliation === 'reconcile_before_retry';
  if (!needsReconcile) {
    return { outcome: 'failed', result: first };
  }
  const read = await params.reconcile();
  if (!read.ok) {
    return {
      outcome: 'reconciliation_failed',
      result: {
        ...first,
        outcomeUncertain: true,
        reconciliation: 'reconcile_before_retry',
      },
      reconciledState: null,
    };
  }
  if (params.isApplied(read.data)) {
    return {
      outcome: 'reconciled_applied',
      result: first,
      reconciledState: read.data,
    };
  }
  if (!params.retryWrite) {
    return {
      outcome: 'failed',
      result: {
        ...first,
        outcomeUncertain: false,
        reconciliation: 'safe_to_retry',
      },
      reconciledState: read.data,
    };
  }
  const retried = await params.retryWrite();
  return {
    outcome: retried.ok ? 'reconciled_absent_retry_succeeded' : 'reconciled_absent_retry_failed',
    result: retried,
    reconciledState: read.data,
  };
}

export const apiClient = createTypedApiClient(apiFetch);
