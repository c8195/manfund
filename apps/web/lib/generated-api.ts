// Generated from openapi/*.json and apps/web/app/api/proxy/[...path]/route.ts by pnpm web-client:generate. Do not edit.

export type HttpMethod = 'GET' | 'POST';

export type ApiQueryParams = Record<string, string | number | boolean | null | undefined>;

export interface TypedRequestOptions {
  method?: HttpMethod;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface TypedApiResult<T = unknown> {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
}

export interface AutosaveConflict {
  currentContent: Record<string, unknown>;
  currentVersion: number;
  error: string;
  updatedAt?: string | null;
}

export interface AutosaveDraft {
  content: Record<string, unknown>;
  resource_key: string;
  updated_at?: string;
  version: number;
}

export interface AutosaveGetResponse {
  draft: AutosaveDraft | null;
}

export interface AutosaveRequest {
  content?: Record<string, unknown>;
  createOnly?: boolean;
  expectedVersion?: number;
  forceOverwrite?: boolean;
  resourceKey: string;
}

export interface FieldError {
  field: string;
  reason: string;
}

export interface InquiryMessage {
  applicationId: string;
  body: string;
  createdAt: number;
  deliveredAt?: number;
  id: string;
  mine?: boolean;
  readAt?: number;
  senderId: string;
}

export interface MediaItem {
  altText: string;
  aspectRatio?: number | null;
  audioCodec?: string | null;
  blurhash?: string | null;
  byteSize: number;
  createdAt?: string;
  dominantColor?: string | null;
  durationMs?: number | null;
  extractedText?: string;
  extractedTextPreview?: string;
  extractionStatus: string;
  filename: string;
  focalX: number;
  focalY: number;
  frameRate?: number | null;
  height?: number | null;
  isPublicMassVideo: boolean;
  mediaId: string;
  mediaKind: "image" | "document" | "video_preview";
  mimeType: string;
  ownerId: string;
  pageCount?: number | null;
  previewUrl?: string | null;
  processedAt?: string | null;
  processingError?: string | null;
  processingStatus: string;
  scanStatus: string;
  updatedAt?: string;
  videoCodec?: string | null;
  width?: number | null;
}

export interface OfferDetailResponse {
  activeVersion?: Record<string, unknown>;
  offer: {
    comparison?: Record<string, unknown>;
    id: string;
    status: string;
    vaultStatus?: string;
    version: number;
  };
  versions?: Record<string, unknown>[];
}

export interface OnboardingResumeResponse {
  capabilities?: string[];
  completedSteps: string[];
  craftId?: string;
  credit?: Record<string, unknown>;
  creditId?: string;
  creditsDecision?: string;
  goals: string[];
  isStaff?: boolean;
  languages: string[];
  reservedHandle?: string;
  skippedSteps: string[];
}

export interface ProblemDetails {
  code: string;
  errors?: {
      field: string;
      reason: string;
    }[];
  status: number;
  title: string;
  traceId: string;
  type: string;
}

export interface PutChunkResponse {
  byteSize: number;
  chunkIndex: number;
  chunkSha256: string;
  deduplicated: boolean;
  receivedBytes: number;
  sessionId: string;
  status: string;
  totalBytes: number;
  totalChunks: number;
}

export interface RevokeResponse {
  ok?: boolean;
  revoked?: boolean;
  revokedCount?: number;
}

export interface SessionAccountResponse {
  accountId: string;
  ageEligible?: boolean;
  currentSessionId: string;
  email?: string;
  emailVerifiedAt?: number;
  externalIdentity?: {
    audience?: string;
    issuer?: string;
    subject?: string;
    subjectExpiresAt?: number;
  };
  handle?: string;
  hasHandle?: boolean;
  hasProfile?: boolean;
  phoneVerifiedAt?: number;
  reviewAccess?: Record<string, unknown>;
  sessions: {
      createdAt: number;
      deviceId: string;
      expiresAt: number;
      ipMasked?: string;
      isCurrent: boolean;
      sessionId: string;
      userAgentSummary?: string;
    }[];
  stage?: string;
  status: string;
}

export interface UploadSession {
  altText?: string;
  chunkSize: number;
  createdAt?: string;
  expectedSha256?: string | null;
  expiresAt: string;
  filename: string;
  focalX?: number;
  focalY?: number;
  mediaKind: "image" | "document" | "video_preview";
  mimeType: string;
  ownerId: string;
  receivedBytes: number;
  sessionId: string;
  status: string;
  targetScope?: string;
  totalBytes: number;
  totalChunks: number;
}

export interface UploadSessionStatus {
  altText?: string;
  assembledAt?: string | null;
  chunkSize: number;
  createdAt?: string;
  expectedSha256?: string | null;
  expiresAt?: string;
  filename?: string;
  focalX?: number;
  focalY?: number;
  lastError?: string | null;
  mediaId?: string | null;
  mediaKind?: string;
  metadata?: MediaItem | null;
  mimeType?: string;
  missingChunkIndices: number[];
  ownerId?: string;
  receivedBytes: number;
  sessionId: string;
  status: string;
  targetScope?: string;
  totalBytes: number;
  totalChunks: number;
  updatedAt?: string;
  uploadedChunks: {
      byteSize: number;
      chunkIndex: number;
      chunkSha256: string;
    }[];
}

export type OpenApiGetEndpoint =
  | "articles/context-notes"
  | "articles/detail"
  | "articles/feed.atom"
  | "articles/feed.rss"
  | "articles/list"
  | "articles/openapi.json"
  | "articles/orgs"
  | "articles/series"
  | "auth/me"
  | "auth/openapi.json"
  | "auth/security-events"
  | "community/bookmarks"
  | "community/bots"
  | "community/categories"
  | "community/channels"
  | "community/channels/members"
  | "community/channels/posts"
  | "community/channels/posts/burn-audit"
  | "community/channels/posts/revisions"
  | "community/commands"
  | "community/drafts"
  | "community/emojis"
  | "community/feed"
  | "community/feed/bookmarks"
  | "community/feed/polls"
  | "community/feed/post"
  | "community/feed/posts/revisions"
  | "community/feed/quotes"
  | "community/feed/surveys"
  | "community/feed/timeline"
  | "community/join-requests"
  | "community/oauth/apps"
  | "community/oauth/consent/info"
  | "community/oauth/userinfo"
  | "community/openapi.json"
  | "community/reminders"
  | "community/scheduled-posts"
  | "community/spaces"
  | "community/spaces/detail"
  | "credits/credits"
  | "credits/openapi.json"
  | "credits/orgs"
  | "credits/orgs/leads/inbox"
  | "credits/orgs/showcases"
  | "credits/orgs/showcases/detail"
  | "credits/passkeys"
  | "credits/public"
  | "discovery/.well-known/apple-app-site-association"
  | "discovery/.well-known/assetlinks.json"
  | "discovery/.well-known/atproto-did"
  | "discovery/collections"
  | "discovery/collections/detail"
  | "discovery/feeds/configs"
  | "discovery/feeds/run"
  | "discovery/links/resolve"
  | "discovery/oembed"
  | "discovery/og-card"
  | "discovery/openapi.json"
  | "discovery/safelink/check"
  | "discovery/safelink/rules"
  | "discovery/search"
  | "discovery/starter-packs"
  | "discovery/starter-packs/detail"
  | "discovery/starter-packs/qr"
  | "discovery/trends"
  | "docs"
  | "engagements/audit"
  | "engagements/capability-matrix"
  | "engagements/dashboard"
  | "engagements/docs"
  | "engagements/docs/versions"
  | "engagements/engagements"
  | "engagements/engagements/detail"
  | "engagements/members"
  | "engagements/offers"
  | "engagements/offers/detail"
  | "engagements/openapi.json"
  | "engagements/roster"
  | "engagements/seb/config"
  | "engagements/tasks/list"
  | "engagements/vacancies/detail"
  | "engagements/vault/analytics"
  | "engagements/vault/assets"
  | "engagements/vault/board"
  | "engagements/vault/hiring-advisory"
  | "engagements/vault/nsfw-incidents"
  | "engagements/vault/policy"
  | "engagements/vault/search"
  | "engagements/vault/sessions"
  | "engagements/vault/workflow"
  | "engagements/vault/workflow/templates"
  | "events/catalog-gates"
  | "events/catalog-ingest-runs"
  | "events/detail"
  | "events/ics"
  | "events/list"
  | "events/openapi.json"
  | "events/podcasts"
  | "events/podcasts/detail"
  | "governance/budget"
  | "governance/capabilities"
  | "governance/incidents"
  | "governance/moderation/cases"
  | "governance/openapi.json"
  | "governance/privacy/requests"
  | "governance/release/check"
  | "governance/transparency"
  | "governance/whistleblower/queue"
  | "health/live"
  | "health/ready"
  | "hiring/applications"
  | "hiring/availability"
  | "hiring/delegates"
  | "hiring/interviews"
  | "hiring/interviews/revisions"
  | "hiring/messages"
  | "hiring/notifications"
  | "hiring/notifications/open"
  | "hiring/openapi.json"
  | "hiring/plans"
  | "hiring/plans/agreement"
  | "hiring/qualifications"
  | "hiring/vault"
  | "marketplace/enquiries"
  | "marketplace/listings"
  | "marketplace/openapi.json"
  | "marketplace/search"
  | "media/detail"
  | "media/list"
  | "media/openapi.json"
  | "media/preview"
  | "media/uploads/status"
  | "moderation/compliance/jobs"
  | "moderation/compliance/jobs/download"
  | "moderation/domain-blocks"
  | "moderation/domain-blocks/export.csv"
  | "moderation/filters"
  | "moderation/flags"
  | "moderation/labelers"
  | "moderation/metrics"
  | "moderation/mod-lists"
  | "moderation/notifications/inbox"
  | "moderation/notifications/policy"
  | "moderation/notifications/requests"
  | "moderation/openapi.json"
  | "moderation/push/subscriptions"
  | "moderation/retention"
  | "moderation/thread-mutes"
  | "moderation/warnings"
  | "moderation/webhooks"
  | "moderation/worker/dlq"
  | "moderation/worker/health"
  | "opportunities/assessments/tasks"
  | "opportunities/detail"
  | "opportunities/drafts"
  | "opportunities/list"
  | "opportunities/openapi.json"
  | "opportunities/projects"
  | "opportunities/search"
  | "pilot/kill-switch"
  | "pilot/openapi.json"
  | "pilot/overview"
  | "prodops/attendance"
  | "prodops/autosave"
  | "prodops/baseline"
  | "prodops/budgets"
  | "prodops/doc-approvals"
  | "prodops/epk"
  | "prodops/expenses"
  | "prodops/graph"
  | "prodops/lookbook"
  | "prodops/openapi.json"
  | "profile/crafts/details"
  | "profile/me"
  | "profile/onboarding/resume"
  | "profile/openapi.json"
  | "profile/public"
  | "profile/taxonomy"
  | "realtime/health"
  | "realtime/stream"
  | "realtime/ws"
  | "sandbox/openapi.json"
  | "sandbox/overview"
  | "superset/abac/policies"
  | "superset/accounts/lookup"
  | "superset/age-assurance"
  | "superset/age-assurance/regions"
  | "superset/articles"
  | "superset/channels"
  | "superset/cidr/rules"
  | "superset/federation/gates"
  | "superset/filters"
  | "superset/groups"
  | "superset/guests"
  | "superset/links"
  | "superset/metrics"
  | "superset/oauth/pkce/clients"
  | "superset/openapi.json"
  | "superset/passkeys"
  | "superset/pins"
  | "superset/podcasts"
  | "superset/presence"
  | "superset/properties"
  | "superset/rbac/schemes"
  | "superset/resources/lookup"
  | "superset/sessions/accounts";

export type OpenApiPostEndpoint =
  | "articles/coauthors/invite"
  | "articles/coauthors/remove"
  | "articles/coauthors/respond"
  | "articles/context-notes/create"
  | "articles/context-notes/moderate"
  | "articles/create"
  | "articles/delete"
  | "articles/preview"
  | "articles/series/upsert"
  | "articles/update"
  | "auth/cases/claim"
  | "auth/consent"
  | "auth/email/change"
  | "auth/email/verify"
  | "auth/otp/issue"
  | "auth/otp/verify"
  | "auth/register"
  | "auth/session/revoke"
  | "auth/session/revoke-all"
  | "auth/session/signin"
  | "community/bookmarks/delete"
  | "community/bookmarks/reorder"
  | "community/bookmarks/upsert"
  | "community/bots/create"
  | "community/bots/post"
  | "community/bots/rotate-token"
  | "community/bots/toggle"
  | "community/categories/delete"
  | "community/categories/order"
  | "community/categories/upsert"
  | "community/channels/create"
  | "community/channels/dm"
  | "community/channels/members/invite"
  | "community/channels/members/kick"
  | "community/channels/members/role"
  | "community/channels/posts/acknowledge"
  | "community/channels/posts/burn"
  | "community/channels/posts/create"
  | "community/channels/posts/edit"
  | "community/channels/posts/pin"
  | "community/channels/posts/priority"
  | "community/channels/posts/restore"
  | "community/channels/posts/reveal"
  | "community/channels/read"
  | "community/channels/typing"
  | "community/channels/update"
  | "community/commands/delete"
  | "community/commands/execute"
  | "community/commands/upsert"
  | "community/comments"
  | "community/comments/accept"
  | "community/dm/request"
  | "community/dm/respond"
  | "community/dm/send"
  | "community/drafts/delete"
  | "community/drafts/upsert"
  | "community/emojis/create"
  | "community/emojis/delete"
  | "community/feed/bookmarks/toggle"
  | "community/feed/likes/toggle"
  | "community/feed/polls/create"
  | "community/feed/polls/skip"
  | "community/feed/polls/vote"
  | "community/feed/posts/create"
  | "community/feed/posts/delete"
  | "community/feed/posts/edit"
  | "community/feed/quotes/approve"
  | "community/feed/quotes/detach"
  | "community/feed/reposts/toggle"
  | "community/feed/surveys/create"
  | "community/feed/surveys/respond"
  | "community/feed/threadgate"
  | "community/follow"
  | "community/join-requests/create"
  | "community/join-requests/decide"
  | "community/join-requests/withdraw"
  | "community/newsletter"
  | "community/oauth/apps/upsert"
  | "community/oauth/authorize"
  | "community/oauth/revoke"
  | "community/oauth/token"
  | "community/polls"
  | "community/polls/vote"
  | "community/posts"
  | "community/reactions/toggle"
  | "community/reminders/complete"
  | "community/reminders/create"
  | "community/scheduled-posts/cancel"
  | "community/scheduled-posts/create"
  | "community/spaces/join"
  | "community/spaces/leave"
  | "community/spaces/members/manage"
  | "community/spaces/upsert"
  | "credits/credits"
  | "credits/credits/corroborate"
  | "credits/credits/dispute"
  | "credits/fan-profile"
  | "credits/orgs"
  | "credits/orgs/leads/status"
  | "credits/orgs/leads/submit"
  | "credits/orgs/members/invite"
  | "credits/orgs/members/respond"
  | "credits/orgs/role-group"
  | "credits/orgs/showcases/delete"
  | "credits/orgs/showcases/upsert"
  | "credits/passkeys"
  | "credits/transfers"
  | "credits/transfers/accept"
  | "credits/transfers/finalize"
  | "discovery/collections/delete"
  | "discovery/collections/items"
  | "discovery/collections/upsert"
  | "discovery/feeds/configs/delete"
  | "discovery/feeds/configs/upsert"
  | "discovery/links/create"
  | "discovery/og-card/labels"
  | "discovery/og-card/self-sensitivity"
  | "discovery/safelink/check"
  | "discovery/safelink/rules"
  | "discovery/starter-packs/bulk-follow"
  | "discovery/starter-packs/delete"
  | "discovery/starter-packs/upsert"
  | "engagements/docs/create"
  | "engagements/docs/folder"
  | "engagements/docs/move"
  | "engagements/docs/preview-page"
  | "engagements/docs/preview-token"
  | "engagements/docs/reveal-trace"
  | "engagements/docs/version"
  | "engagements/docs/watermark-pdf"
  | "engagements/engagements/deadline"
  | "engagements/engagements/steps"
  | "engagements/members/authorize"
  | "engagements/members/revoke"
  | "engagements/offers/accept"
  | "engagements/offers/draft"
  | "engagements/offers/issue"
  | "engagements/seb/handoff"
  | "engagements/seb/handoff/consume"
  | "engagements/tasks"
  | "engagements/tasks/dependency"
  | "engagements/tasks/status"
  | "engagements/vacancies/headcount"
  | "engagements/vault/assets/preview"
  | "engagements/vault/assets/upload"
  | "engagements/vault/board/edges"
  | "engagements/vault/board/nodes"
  | "engagements/vault/board/nodes/delete"
  | "engagements/vault/daily-digest"
  | "engagements/vault/nsfw-incidents/decide"
  | "engagements/vault/policy"
  | "engagements/vault/policy/consent"
  | "engagements/vault/sessions/heartbeat"
  | "engagements/vault/sessions/revoke"
  | "engagements/vault/sessions/start"
  | "engagements/vault/workflow/init"
  | "engagements/vault/workflow/step"
  | "events/alerts"
  | "events/create"
  | "events/podcasts/ingest"
  | "events/podcasts/upsert"
  | "events/rsvp"
  | "events/sessions/delete"
  | "events/sessions/upsert"
  | "events/takedown"
  | "governance/budget"
  | "governance/incidents/leak"
  | "governance/incidents/resolve"
  | "governance/moderation/appeal"
  | "governance/moderation/appeal/decide"
  | "governance/moderation/hide"
  | "governance/privacy/export/complete"
  | "governance/privacy/requests"
  | "governance/privacy/retention"
  | "governance/rate-limit/check"
  | "governance/release/approve"
  | "governance/release/gate"
  | "governance/release/revoke"
  | "governance/whistleblower/lookup"
  | "governance/whistleblower/report"
  | "hiring/applications/consent"
  | "hiring/applications/decide"
  | "hiring/applications/submit"
  | "hiring/applications/withdraw"
  | "hiring/availability"
  | "hiring/delegates/grant"
  | "hiring/delegates/revoke"
  | "hiring/interviews/cancel"
  | "hiring/interviews/reschedule"
  | "hiring/interviews/schedule"
  | "hiring/messages/read"
  | "hiring/messages/send"
  | "hiring/notifications/preferences"
  | "hiring/notifications/read"
  | "hiring/plans"
  | "hiring/plans/migrate"
  | "hiring/qualifications/claim"
  | "hiring/qualifications/review"
  | "hiring/vault/create"
  | "hiring/vault/grant"
  | "hiring/vault/revoke"
  | "marketplace/disputes"
  | "marketplace/enquiries"
  | "marketplace/enquiries/respond"
  | "marketplace/holds"
  | "marketplace/listings"
  | "marketplace/listings/transition"
  | "media/delete"
  | "media/metadata/update"
  | "media/uploads/abort"
  | "media/uploads/assemble"
  | "media/uploads/chunk"
  | "media/uploads/init"
  | "moderation/classify"
  | "moderation/compliance/jobs/create"
  | "moderation/domain-blocks/delete"
  | "moderation/domain-blocks/import.csv"
  | "moderation/domain-blocks/upsert"
  | "moderation/email/unsubscribe"
  | "moderation/filters/delete"
  | "moderation/filters/upsert"
  | "moderation/flags/create"
  | "moderation/flags/decide"
  | "moderation/labelers/subscribe"
  | "moderation/labelers/unsubscribe"
  | "moderation/mod-lists/delete"
  | "moderation/mod-lists/upsert"
  | "moderation/notifications/deliver"
  | "moderation/notifications/policy"
  | "moderation/notifications/read"
  | "moderation/notifications/requests/accept"
  | "moderation/notifications/requests/dismiss"
  | "moderation/push/subscribe"
  | "moderation/push/test"
  | "moderation/push/unsubscribe"
  | "moderation/retention/upsert"
  | "moderation/thread-mutes/toggle"
  | "moderation/warnings/appeal"
  | "moderation/warnings/appeal/decide"
  | "moderation/warnings/issue"
  | "moderation/webhooks/delete"
  | "moderation/webhooks/test"
  | "moderation/webhooks/upsert"
  | "moderation/worker/dlq/discard"
  | "moderation/worker/dlq/replay"
  | "opportunities/admin/review"
  | "opportunities/assessments/appeal"
  | "opportunities/assessments/appeal/decide"
  | "opportunities/assessments/attempt"
  | "opportunities/assessments/evaluate"
  | "opportunities/assessments/room-invite"
  | "opportunities/assessments/room-open"
  | "opportunities/assessments/tasks"
  | "opportunities/assessments/watermark"
  | "opportunities/create"
  | "opportunities/drafts"
  | "opportunities/drafts/submit"
  | "opportunities/projects"
  | "opportunities/projects/episodes"
  | "opportunities/transition"
  | "pilot/cohorts"
  | "pilot/cohorts/enroll"
  | "pilot/cohorts/freeze"
  | "pilot/cohorts/reversal"
  | "pilot/cohorts/score"
  | "pilot/costs"
  | "pilot/recovery-checks"
  | "prodops/attendance"
  | "prodops/autosave"
  | "prodops/baseline"
  | "prodops/budgets"
  | "prodops/doc-approvals"
  | "prodops/doc-approvals/decide"
  | "prodops/expenses"
  | "prodops/expenses/approve"
  | "prodops/expenses/receipt"
  | "prodops/expenses/receipt/view"
  | "prodops/lookbook"
  | "profile/availability"
  | "profile/badge"
  | "profile/badge/review"
  | "profile/block"
  | "profile/crafts/details"
  | "profile/create"
  | "profile/credential"
  | "profile/handles/rename"
  | "profile/handles/reserve"
  | "profile/help/case"
  | "profile/onboarding/step"
  | "profile/portfolio"
  | "profile/portfolio/reel"
  | "profile/portfolio/review"
  | "profile/safety/report"
  | "profile/skills"
  | "profile/taxonomy/admin"
  | "realtime/ticket"
  | "sandbox/adr012/escrow/hold"
  | "sandbox/adr012/escrow/transition"
  | "sandbox/adr012/investments/create"
  | "sandbox/adr012/invoices/create"
  | "sandbox/adr012/invoices/pay"
  | "sandbox/adr012/sponsors/create"
  | "sandbox/adr012/tickets/purchase"
  | "sandbox/adr012/tickets/refund"
  | "sandbox/adr019/attendance/checkin"
  | "sandbox/adr019/attendance/issue"
  | "sandbox/adr020/videos/create"
  | "sandbox/adr020/videos/transcode"
  | "sandbox/catalog/ingest"
  | "sandbox/catalog/takedown"
  | "sandbox/federation/activity/publish"
  | "sandbox/federation/activity/withdraw"
  | "sandbox/federation/fasp/register"
  | "sandbox/pilot/config"
  | "sandbox/pilot/requests/create"
  | "sandbox/pilot/requests/decide"
  | "superset/abac/evaluate"
  | "superset/abac/policies"
  | "superset/abac/policies/assign"
  | "superset/abac/policies/delete"
  | "superset/abac/policies/simulate"
  | "superset/abac/policies/unassign"
  | "superset/age-assurance"
  | "superset/age-assurance/override"
  | "superset/age-assurance/regions"
  | "superset/articles"
  | "superset/channels"
  | "superset/channels/burn"
  | "superset/channels/posts"
  | "superset/cidr/rules"
  | "superset/cidr/rules/delete"
  | "superset/decisions/actions/search"
  | "superset/filters"
  | "superset/future-ports/probe"
  | "superset/groups"
  | "superset/groups/delete"
  | "superset/groups/members"
  | "superset/guests/grant"
  | "superset/guests/revoke"
  | "superset/guests/verify-access"
  | "superset/links/revoke"
  | "superset/links/verify"
  | "superset/oauth/pkce/authorize"
  | "superset/oauth/pkce/token"
  | "superset/passkeys/assert"
  | "superset/passkeys/challenge"
  | "superset/passkeys/login/challenge"
  | "superset/passkeys/login/verify"
  | "superset/passkeys/register"
  | "superset/passkeys/revoke"
  | "superset/pins"
  | "superset/pins/delete"
  | "superset/presence"
  | "superset/properties/fields"
  | "superset/properties/groups"
  | "superset/properties/values"
  | "superset/rbac/assign"
  | "superset/rbac/schemes"
  | "superset/realtime/ticket"
  | "superset/safelink/inspect"
  | "superset/sessions/link"
  | "superset/sessions/switch"
  | "superset/sessions/unlink";

export type OpenApiEndpoint = OpenApiGetEndpoint | OpenApiPostEndpoint;

export type ProxyApiGetEndpoint =
  | "articles/context-notes"
  | "articles/detail"
  | "articles/feed.atom"
  | "articles/feed.rss"
  | "articles/list"
  | "articles/openapi.json"
  | "articles/orgs"
  | "articles/series"
  | "auth/me"
  | "auth/openapi.json"
  | "auth/security-events"
  | "community/bookmarks"
  | "community/bots"
  | "community/categories"
  | "community/channels"
  | "community/channels/members"
  | "community/channels/posts"
  | "community/channels/posts/burn-audit"
  | "community/channels/posts/revisions"
  | "community/commands"
  | "community/drafts"
  | "community/emojis"
  | "community/feed"
  | "community/feed/bookmarks"
  | "community/feed/polls"
  | "community/feed/post"
  | "community/feed/posts/revisions"
  | "community/feed/quotes"
  | "community/feed/surveys"
  | "community/feed/timeline"
  | "community/join-requests"
  | "community/oauth/apps"
  | "community/oauth/consent/info"
  | "community/oauth/userinfo"
  | "community/openapi.json"
  | "community/reminders"
  | "community/scheduled-posts"
  | "community/spaces"
  | "community/spaces/detail"
  | "credits/credits"
  | "credits/openapi.json"
  | "credits/orgs"
  | "credits/orgs/leads/inbox"
  | "credits/orgs/showcases"
  | "credits/orgs/showcases/detail"
  | "credits/passkeys"
  | "credits/public"
  | "discovery/.well-known/apple-app-site-association"
  | "discovery/.well-known/assetlinks.json"
  | "discovery/.well-known/atproto-did"
  | "discovery/collections"
  | "discovery/collections/detail"
  | "discovery/feeds/configs"
  | "discovery/feeds/run"
  | "discovery/links/resolve"
  | "discovery/oembed"
  | "discovery/og-card"
  | "discovery/openapi.json"
  | "discovery/safelink/check"
  | "discovery/safelink/rules"
  | "discovery/search"
  | "discovery/starter-packs"
  | "discovery/starter-packs/detail"
  | "discovery/starter-packs/qr"
  | "discovery/trends"
  | "engagements/audit"
  | "engagements/capability-matrix"
  | "engagements/dashboard"
  | "engagements/docs"
  | "engagements/docs/versions"
  | "engagements/engagements"
  | "engagements/engagements/detail"
  | "engagements/members"
  | "engagements/offers"
  | "engagements/offers/detail"
  | "engagements/openapi.json"
  | "engagements/roster"
  | "engagements/seb/config"
  | "engagements/tasks/list"
  | "engagements/vacancies/detail"
  | "engagements/vault/analytics"
  | "engagements/vault/assets"
  | "engagements/vault/board"
  | "engagements/vault/hiring-advisory"
  | "engagements/vault/nsfw-incidents"
  | "engagements/vault/policy"
  | "engagements/vault/search"
  | "engagements/vault/sessions"
  | "engagements/vault/workflow"
  | "engagements/vault/workflow/templates"
  | "events/catalog-gates"
  | "events/catalog-ingest-runs"
  | "events/detail"
  | "events/ics"
  | "events/list"
  | "events/openapi.json"
  | "events/podcasts"
  | "events/podcasts/detail"
  | "governance/budget"
  | "governance/capabilities"
  | "governance/incidents"
  | "governance/moderation/cases"
  | "governance/openapi.json"
  | "governance/privacy/requests"
  | "governance/release/check"
  | "governance/transparency"
  | "governance/whistleblower/queue"
  | "hiring/applications"
  | "hiring/availability"
  | "hiring/delegates"
  | "hiring/interviews"
  | "hiring/interviews/revisions"
  | "hiring/messages"
  | "hiring/notifications"
  | "hiring/notifications/open"
  | "hiring/openapi.json"
  | "hiring/plans"
  | "hiring/plans/agreement"
  | "hiring/qualifications"
  | "hiring/vault"
  | "marketplace/enquiries"
  | "marketplace/listings"
  | "marketplace/openapi.json"
  | "marketplace/search"
  | "media/detail"
  | "media/list"
  | "media/openapi.json"
  | "media/preview"
  | "media/uploads/status"
  | "moderation/compliance/jobs"
  | "moderation/compliance/jobs/download"
  | "moderation/domain-blocks"
  | "moderation/domain-blocks/export.csv"
  | "moderation/filters"
  | "moderation/flags"
  | "moderation/labelers"
  | "moderation/metrics"
  | "moderation/mod-lists"
  | "moderation/notifications/inbox"
  | "moderation/notifications/policy"
  | "moderation/notifications/requests"
  | "moderation/openapi.json"
  | "moderation/push/subscriptions"
  | "moderation/retention"
  | "moderation/thread-mutes"
  | "moderation/warnings"
  | "moderation/webhooks"
  | "moderation/worker/dlq"
  | "moderation/worker/health"
  | "opportunities/assessments/tasks"
  | "opportunities/detail"
  | "opportunities/drafts"
  | "opportunities/list"
  | "opportunities/openapi.json"
  | "opportunities/projects"
  | "opportunities/search"
  | "pilot/kill-switch"
  | "pilot/openapi.json"
  | "pilot/overview"
  | "prodops/attendance"
  | "prodops/autosave"
  | "prodops/baseline"
  | "prodops/budgets"
  | "prodops/doc-approvals"
  | "prodops/epk"
  | "prodops/expenses"
  | "prodops/graph"
  | "prodops/lookbook"
  | "prodops/openapi.json"
  | "profile/crafts/details"
  | "profile/me"
  | "profile/onboarding/resume"
  | "profile/openapi.json"
  | "profile/public"
  | "profile/taxonomy"
  | "sandbox/openapi.json"
  | "sandbox/overview"
  | "superset/abac/policies"
  | "superset/accounts/lookup"
  | "superset/age-assurance"
  | "superset/age-assurance/regions"
  | "superset/articles"
  | "superset/channels"
  | "superset/cidr/rules"
  | "superset/federation/gates"
  | "superset/filters"
  | "superset/groups"
  | "superset/guests"
  | "superset/links"
  | "superset/metrics"
  | "superset/oauth/pkce/clients"
  | "superset/openapi.json"
  | "superset/passkeys"
  | "superset/pins"
  | "superset/podcasts"
  | "superset/presence"
  | "superset/properties"
  | "superset/rbac/schemes"
  | "superset/resources/lookup"
  | "superset/sessions/accounts";

export type ProxyApiPostEndpoint =
  | "articles/coauthors/invite"
  | "articles/coauthors/remove"
  | "articles/coauthors/respond"
  | "articles/context-notes/create"
  | "articles/context-notes/moderate"
  | "articles/create"
  | "articles/delete"
  | "articles/preview"
  | "articles/series/upsert"
  | "articles/update"
  | "auth/consent"
  | "auth/email/change"
  | "auth/email/verify"
  | "auth/otp/issue"
  | "auth/otp/verify"
  | "auth/register"
  | "auth/session/revoke"
  | "auth/session/revoke-all"
  | "auth/session/signin"
  | "community/bookmarks/delete"
  | "community/bookmarks/reorder"
  | "community/bookmarks/upsert"
  | "community/bots/create"
  | "community/bots/post"
  | "community/bots/rotate-token"
  | "community/bots/toggle"
  | "community/categories/delete"
  | "community/categories/order"
  | "community/categories/upsert"
  | "community/channels/create"
  | "community/channels/dm"
  | "community/channels/members/invite"
  | "community/channels/members/kick"
  | "community/channels/members/role"
  | "community/channels/posts/acknowledge"
  | "community/channels/posts/burn"
  | "community/channels/posts/create"
  | "community/channels/posts/edit"
  | "community/channels/posts/pin"
  | "community/channels/posts/priority"
  | "community/channels/posts/restore"
  | "community/channels/posts/reveal"
  | "community/channels/read"
  | "community/channels/typing"
  | "community/channels/update"
  | "community/commands/delete"
  | "community/commands/execute"
  | "community/commands/upsert"
  | "community/comments"
  | "community/comments/accept"
  | "community/dm/request"
  | "community/dm/respond"
  | "community/dm/send"
  | "community/drafts/delete"
  | "community/drafts/upsert"
  | "community/emojis/create"
  | "community/emojis/delete"
  | "community/feed/bookmarks/toggle"
  | "community/feed/likes/toggle"
  | "community/feed/polls/create"
  | "community/feed/polls/skip"
  | "community/feed/polls/vote"
  | "community/feed/posts/create"
  | "community/feed/posts/delete"
  | "community/feed/posts/edit"
  | "community/feed/quotes/approve"
  | "community/feed/quotes/detach"
  | "community/feed/reposts/toggle"
  | "community/feed/surveys/create"
  | "community/feed/surveys/respond"
  | "community/feed/threadgate"
  | "community/follow"
  | "community/join-requests/create"
  | "community/join-requests/decide"
  | "community/join-requests/withdraw"
  | "community/newsletter"
  | "community/oauth/apps/upsert"
  | "community/oauth/authorize"
  | "community/oauth/revoke"
  | "community/oauth/token"
  | "community/polls"
  | "community/polls/vote"
  | "community/posts"
  | "community/reactions/toggle"
  | "community/reminders/complete"
  | "community/reminders/create"
  | "community/scheduled-posts/cancel"
  | "community/scheduled-posts/create"
  | "community/spaces/join"
  | "community/spaces/leave"
  | "community/spaces/members/manage"
  | "community/spaces/upsert"
  | "credits/credits"
  | "credits/credits/corroborate"
  | "credits/credits/dispute"
  | "credits/fan-profile"
  | "credits/orgs"
  | "credits/orgs/leads/status"
  | "credits/orgs/leads/submit"
  | "credits/orgs/members/invite"
  | "credits/orgs/members/respond"
  | "credits/orgs/role-group"
  | "credits/orgs/showcases/delete"
  | "credits/orgs/showcases/upsert"
  | "credits/passkeys"
  | "credits/transfers"
  | "credits/transfers/accept"
  | "credits/transfers/finalize"
  | "discovery/collections/delete"
  | "discovery/collections/items"
  | "discovery/collections/upsert"
  | "discovery/feeds/configs/delete"
  | "discovery/feeds/configs/upsert"
  | "discovery/links/create"
  | "discovery/og-card/labels"
  | "discovery/og-card/self-sensitivity"
  | "discovery/safelink/check"
  | "discovery/safelink/rules"
  | "discovery/starter-packs/bulk-follow"
  | "discovery/starter-packs/delete"
  | "discovery/starter-packs/upsert"
  | "engagements/docs/create"
  | "engagements/docs/folder"
  | "engagements/docs/move"
  | "engagements/docs/preview-page"
  | "engagements/docs/preview-token"
  | "engagements/docs/reveal-trace"
  | "engagements/docs/version"
  | "engagements/docs/watermark-pdf"
  | "engagements/engagements/deadline"
  | "engagements/engagements/steps"
  | "engagements/members/authorize"
  | "engagements/members/revoke"
  | "engagements/offers/accept"
  | "engagements/offers/draft"
  | "engagements/offers/issue"
  | "engagements/seb/handoff"
  | "engagements/seb/handoff/consume"
  | "engagements/tasks"
  | "engagements/tasks/dependency"
  | "engagements/tasks/status"
  | "engagements/vacancies/headcount"
  | "engagements/vault/assets/preview"
  | "engagements/vault/assets/upload"
  | "engagements/vault/board/edges"
  | "engagements/vault/board/nodes"
  | "engagements/vault/board/nodes/delete"
  | "engagements/vault/daily-digest"
  | "engagements/vault/nsfw-incidents/decide"
  | "engagements/vault/policy"
  | "engagements/vault/policy/consent"
  | "engagements/vault/sessions/heartbeat"
  | "engagements/vault/sessions/revoke"
  | "engagements/vault/sessions/start"
  | "engagements/vault/workflow/init"
  | "engagements/vault/workflow/step"
  | "events/alerts"
  | "events/create"
  | "events/podcasts/ingest"
  | "events/podcasts/upsert"
  | "events/rsvp"
  | "events/sessions/delete"
  | "events/sessions/upsert"
  | "events/takedown"
  | "governance/budget"
  | "governance/incidents/leak"
  | "governance/incidents/resolve"
  | "governance/moderation/appeal"
  | "governance/moderation/appeal/decide"
  | "governance/moderation/hide"
  | "governance/privacy/export/complete"
  | "governance/privacy/requests"
  | "governance/privacy/retention"
  | "governance/rate-limit/check"
  | "governance/release/approve"
  | "governance/release/gate"
  | "governance/release/revoke"
  | "governance/whistleblower/lookup"
  | "governance/whistleblower/report"
  | "hiring/applications/consent"
  | "hiring/applications/decide"
  | "hiring/applications/submit"
  | "hiring/applications/withdraw"
  | "hiring/availability"
  | "hiring/delegates/grant"
  | "hiring/delegates/revoke"
  | "hiring/interviews/cancel"
  | "hiring/interviews/reschedule"
  | "hiring/interviews/schedule"
  | "hiring/messages/read"
  | "hiring/messages/send"
  | "hiring/notifications/preferences"
  | "hiring/notifications/read"
  | "hiring/plans"
  | "hiring/plans/migrate"
  | "hiring/qualifications/claim"
  | "hiring/qualifications/review"
  | "hiring/vault/create"
  | "hiring/vault/grant"
  | "hiring/vault/revoke"
  | "marketplace/disputes"
  | "marketplace/enquiries"
  | "marketplace/enquiries/respond"
  | "marketplace/holds"
  | "marketplace/listings"
  | "marketplace/listings/transition"
  | "media/delete"
  | "media/metadata/update"
  | "media/uploads/abort"
  | "media/uploads/assemble"
  | "media/uploads/chunk"
  | "media/uploads/init"
  | "moderation/classify"
  | "moderation/compliance/jobs/create"
  | "moderation/domain-blocks/delete"
  | "moderation/domain-blocks/import.csv"
  | "moderation/domain-blocks/upsert"
  | "moderation/email/unsubscribe"
  | "moderation/filters/delete"
  | "moderation/filters/upsert"
  | "moderation/flags/create"
  | "moderation/flags/decide"
  | "moderation/labelers/subscribe"
  | "moderation/labelers/unsubscribe"
  | "moderation/mod-lists/delete"
  | "moderation/mod-lists/upsert"
  | "moderation/notifications/deliver"
  | "moderation/notifications/policy"
  | "moderation/notifications/read"
  | "moderation/notifications/requests/accept"
  | "moderation/notifications/requests/dismiss"
  | "moderation/push/subscribe"
  | "moderation/push/test"
  | "moderation/push/unsubscribe"
  | "moderation/retention/upsert"
  | "moderation/thread-mutes/toggle"
  | "moderation/warnings/appeal"
  | "moderation/warnings/appeal/decide"
  | "moderation/warnings/issue"
  | "moderation/webhooks/delete"
  | "moderation/webhooks/test"
  | "moderation/webhooks/upsert"
  | "moderation/worker/dlq/discard"
  | "moderation/worker/dlq/replay"
  | "opportunities/admin/review"
  | "opportunities/assessments/appeal"
  | "opportunities/assessments/appeal/decide"
  | "opportunities/assessments/attempt"
  | "opportunities/assessments/evaluate"
  | "opportunities/assessments/room-invite"
  | "opportunities/assessments/room-open"
  | "opportunities/assessments/tasks"
  | "opportunities/assessments/watermark"
  | "opportunities/create"
  | "opportunities/drafts"
  | "opportunities/drafts/submit"
  | "opportunities/projects"
  | "opportunities/projects/episodes"
  | "opportunities/transition"
  | "pilot/cohorts"
  | "pilot/cohorts/enroll"
  | "pilot/cohorts/freeze"
  | "pilot/cohorts/reversal"
  | "pilot/cohorts/score"
  | "pilot/costs"
  | "pilot/recovery-checks"
  | "prodops/attendance"
  | "prodops/autosave"
  | "prodops/baseline"
  | "prodops/budgets"
  | "prodops/doc-approvals"
  | "prodops/doc-approvals/decide"
  | "prodops/expenses"
  | "prodops/expenses/approve"
  | "prodops/expenses/receipt"
  | "prodops/expenses/receipt/view"
  | "prodops/lookbook"
  | "profile/availability"
  | "profile/badge"
  | "profile/badge/review"
  | "profile/block"
  | "profile/crafts/details"
  | "profile/create"
  | "profile/credential"
  | "profile/handles/rename"
  | "profile/handles/reserve"
  | "profile/help/case"
  | "profile/onboarding/step"
  | "profile/portfolio"
  | "profile/portfolio/reel"
  | "profile/portfolio/review"
  | "profile/safety/report"
  | "profile/skills"
  | "profile/taxonomy/admin"
  | "sandbox/adr012/escrow/hold"
  | "sandbox/adr012/escrow/transition"
  | "sandbox/adr012/investments/create"
  | "sandbox/adr012/invoices/create"
  | "sandbox/adr012/invoices/pay"
  | "sandbox/adr012/sponsors/create"
  | "sandbox/adr012/tickets/purchase"
  | "sandbox/adr012/tickets/refund"
  | "sandbox/adr019/attendance/checkin"
  | "sandbox/adr019/attendance/issue"
  | "sandbox/adr020/videos/create"
  | "sandbox/adr020/videos/transcode"
  | "sandbox/catalog/ingest"
  | "sandbox/catalog/takedown"
  | "sandbox/federation/activity/publish"
  | "sandbox/federation/activity/withdraw"
  | "sandbox/federation/fasp/register"
  | "sandbox/pilot/config"
  | "sandbox/pilot/requests/create"
  | "sandbox/pilot/requests/decide"
  | "superset/abac/evaluate"
  | "superset/abac/policies"
  | "superset/abac/policies/assign"
  | "superset/abac/policies/delete"
  | "superset/abac/policies/simulate"
  | "superset/abac/policies/unassign"
  | "superset/age-assurance"
  | "superset/age-assurance/override"
  | "superset/age-assurance/regions"
  | "superset/articles"
  | "superset/channels"
  | "superset/channels/burn"
  | "superset/channels/posts"
  | "superset/cidr/rules"
  | "superset/cidr/rules/delete"
  | "superset/decisions/actions/search"
  | "superset/filters"
  | "superset/future-ports/probe"
  | "superset/groups"
  | "superset/groups/delete"
  | "superset/groups/members"
  | "superset/guests/grant"
  | "superset/guests/revoke"
  | "superset/guests/verify-access"
  | "superset/links/revoke"
  | "superset/links/verify"
  | "superset/oauth/pkce/authorize"
  | "superset/oauth/pkce/token"
  | "superset/passkeys/assert"
  | "superset/passkeys/challenge"
  | "superset/passkeys/login/challenge"
  | "superset/passkeys/login/verify"
  | "superset/passkeys/register"
  | "superset/passkeys/revoke"
  | "superset/pins"
  | "superset/pins/delete"
  | "superset/presence"
  | "superset/properties/fields"
  | "superset/properties/groups"
  | "superset/properties/values"
  | "superset/rbac/assign"
  | "superset/rbac/schemes"
  | "superset/realtime/ticket"
  | "superset/safelink/inspect"
  | "superset/sessions/link"
  | "superset/sessions/switch"
  | "superset/sessions/unlink";

export type ProxyApiEndpoint = ProxyApiGetEndpoint | ProxyApiPostEndpoint;

export type TypedRequestFn = <T = Record<string, unknown>>(
  endpoint: ProxyApiEndpoint | `${ProxyApiEndpoint}?${string}`,
  options?: TypedRequestOptions,
) => Promise<TypedApiResult<T>>;

export interface OpenApiOperationMeta {
  readonly path: OpenApiEndpoint;
  readonly domain: string;
  readonly methods: readonly HttpMethod[];
  readonly summary: string;
  readonly proxyAllowed: boolean;
}

export const OPENAPI_OPERATIONS: Record<OpenApiEndpoint, OpenApiOperationMeta> = {
  "articles/coauthors/invite": { path: "articles/coauthors/invite", domain: "articles", methods: ["POST"], summary: "Invite a co-author by handle or accountId (rejects non-members of article organization/space with 403)", proxyAllowed: true },
  "articles/coauthors/remove": { path: "articles/coauthors/remove", domain: "articles", methods: ["POST"], summary: "Remove a co-author credit (article author or co-author self-removal)", proxyAllowed: true },
  "articles/coauthors/respond": { path: "articles/coauthors/respond", domain: "articles", methods: ["POST"], summary: "Accept or decline a co-author invitation", proxyAllowed: true },
  "articles/context-notes": { path: "articles/context-notes", domain: "articles", methods: ["GET"], summary: "List visible context notes for an article", proxyAllowed: true },
  "articles/context-notes/create": { path: "articles/context-notes/create", domain: "articles", methods: ["POST"], summary: "Submit a proposed context note on an article (any authenticated non-blocked member)", proxyAllowed: true },
  "articles/context-notes/moderate": { path: "articles/context-notes/moderate", domain: "articles", methods: ["POST"], summary: "Publish or dismiss a proposed context note (article author only)", proxyAllowed: true },
  "articles/create": { path: "articles/create", domain: "articles", methods: ["POST"], summary: "Create a draft, unlisted, or published long-form article", proxyAllowed: true },
  "articles/delete": { path: "articles/delete", domain: "articles", methods: ["POST"], summary: "Archive or delete an owned article", proxyAllowed: true },
  "articles/detail": { path: "articles/detail", domain: "articles", methods: ["GET"], summary: "Get single article detail with AST-rendered HTML, TOC, reading time, co-authors, series navigation, and context notes", proxyAllowed: true },
  "articles/feed.atom": { path: "articles/feed.atom", domain: "articles", methods: ["GET"], summary: "Public Atom 1.0 XML feed of published articles", proxyAllowed: true },
  "articles/feed.rss": { path: "articles/feed.rss", domain: "articles", methods: ["GET"], summary: "Public RSS 2.0 XML feed of published articles", proxyAllowed: true },
  "articles/list": { path: "articles/list", domain: "articles", methods: ["GET"], summary: "List published articles (with tag, seriesSlug, authorHandle, organizationId, subcommunityId, q filters) or caller drafts/articles (?mine=1)", proxyAllowed: true },
  "articles/openapi.json": { path: "articles/openapi.json", domain: "articles", methods: ["GET"], summary: "Articles OpenAPI 3.1 specification", proxyAllowed: true },
  "articles/orgs": { path: "articles/orgs", domain: "articles", methods: ["GET"], summary: "Lookup caller organizations, spaces, and active members with @handle for zero-UUID pickers", proxyAllowed: true },
  "articles/preview": { path: "articles/preview", domain: "articles", methods: ["POST"], summary: "Render AST-sanitized HTML, TOC, word count, reading time, and BIDI-strip telemetry", proxyAllowed: true },
  "articles/series": { path: "articles/series", domain: "articles", methods: ["GET"], summary: "List article series and ordered member articles", proxyAllowed: true },
  "articles/series/upsert": { path: "articles/series/upsert", domain: "articles", methods: ["POST"], summary: "Create or update an article series and reorder owned articles", proxyAllowed: true },
  "articles/update": { path: "articles/update", domain: "articles", methods: ["POST"], summary: "Update an owned article with optimistic revision check and AST HTML/TOC regeneration", proxyAllowed: true },
  "auth/cases/claim": { path: "auth/cases/claim", domain: "auth", methods: ["POST"], summary: "Claim with elevated officer session and matching timed grant. No staff provisioned by default.", proxyAllowed: false },
  "auth/consent": { path: "auth/consent", domain: "auth", methods: ["POST"], summary: "Record adult-only age gate and versioned per-purpose consent choices (MF-010)", proxyAllowed: true },
  "auth/email/change": { path: "auth/email/change", domain: "auth", methods: ["POST"], summary: "Change email address and revoke pending email challenges (MF-001)", proxyAllowed: true },
  "auth/email/verify": { path: "auth/email/verify", domain: "auth", methods: ["POST"], summary: "Consume single-use email verification challenge (MF-001)", proxyAllowed: true },
  "auth/me": { path: "auth/me", domain: "auth", methods: ["GET"], summary: "Read authenticated account verification state, age eligibility, and active device sessions (no token hashes exposed)", proxyAllowed: true },
  "auth/openapi.json": { path: "auth/openapi.json", domain: "auth", methods: ["GET"], summary: "Download this OpenAPI document (import into Postman or Swagger Editor)", proxyAllowed: true },
  "auth/otp/issue": { path: "auth/otp/issue", domain: "auth", methods: ["POST"], summary: "Simulate OTP for +91000000 followed by four digits only", proxyAllowed: true },
  "auth/otp/verify": { path: "auth/otp/verify", domain: "auth", methods: ["POST"], summary: "Verify simulated mobile OTP without disclosing phone number (MF-003)", proxyAllowed: true },
  "auth/register": { path: "auth/register", domain: "auth", methods: ["POST"], summary: "Register synthetic account bound to (issuer, subject, audience) and issue single-use email challenge (MF-001)", proxyAllowed: true },
  "auth/security-events": { path: "auth/security-events", domain: "auth", methods: ["GET"], summary: "List self-scoped redacted account security events (MF-009)", proxyAllowed: true },
  "auth/session/revoke": { path: "auth/session/revoke", domain: "auth", methods: ["POST"], summary: "Revoke one device session without affecting other authorized devices (MF-006)", proxyAllowed: true },
  "auth/session/revoke-all": { path: "auth/session/revoke-all", domain: "auth", methods: ["POST"], summary: "Revoke all of the caller's application sessions and MFA assertions", proxyAllowed: true },
  "auth/session/signin": { path: "auth/session/signin", domain: "auth", methods: ["POST"], summary: "Rotate session after email, registration OTP and adult consent checks. Replace old bearer with returned token.", proxyAllowed: true },
  "community/bookmarks": { path: "community/bookmarks", domain: "community", methods: ["GET"], summary: "List bookmarks for a channel ordered by sortOrder", proxyAllowed: true },
  "community/bookmarks/delete": { path: "community/bookmarks/delete", domain: "community", methods: ["POST"], summary: "Delete a channel bookmark (non-guest members)", proxyAllowed: true },
  "community/bookmarks/reorder": { path: "community/bookmarks/reorder", domain: "community", methods: ["POST"], summary: "Reorder channel bookmarks", proxyAllowed: true },
  "community/bookmarks/upsert": { path: "community/bookmarks/upsert", domain: "community", methods: ["POST"], summary: "Create or update an HTTPS channel bookmark (non-guest members)", proxyAllowed: true },
  "community/bots": { path: "community/bots", domain: "community", methods: ["GET"], summary: "List bot accounts owned by the authenticated caller", proxyAllowed: true },
  "community/bots/create": { path: "community/bots/create", domain: "community", methods: ["POST"], summary: "Create a bot account (non-bot creators only; returns one-time botToken)", proxyAllowed: true },
  "community/bots/post": { path: "community/bots/post", domain: "community", methods: ["POST"], summary: "Create a channel or feed post authenticated strictly via Authorization: Bot <token> or X-Bot-Token", proxyAllowed: true },
  "community/bots/rotate-token": { path: "community/bots/rotate-token", domain: "community", methods: ["POST"], summary: "Rotate bot token for an owned bot account", proxyAllowed: true },
  "community/bots/toggle": { path: "community/bots/toggle", domain: "community", methods: ["POST"], summary: "Enable or disable an owned bot account", proxyAllowed: true },
  "community/categories": { path: "community/categories", domain: "community", methods: ["GET"], summary: "List caller sidebar categories ordered by sortOrder", proxyAllowed: true },
  "community/categories/delete": { path: "community/categories/delete", domain: "community", methods: ["POST"], summary: "Delete an owner-scoped sidebar category", proxyAllowed: true },
  "community/categories/order": { path: "community/categories/order", domain: "community", methods: ["POST"], summary: "Reorder caller sidebar categories", proxyAllowed: true },
  "community/categories/upsert": { path: "community/categories/upsert", domain: "community", methods: ["POST"], summary: "Create or update an owner-scoped sidebar category", proxyAllowed: true },
  "community/channels": { path: "community/channels", domain: "community", methods: ["GET"], summary: "List accessible public, joined private/DM/group-DM, and discoverable private channels", proxyAllowed: true },
  "community/channels/create": { path: "community/channels/create", domain: "community", methods: ["POST"], summary: "Create a public or private workspace channel", proxyAllowed: true },
  "community/channels/dm": { path: "community/channels/dm", domain: "community", methods: ["POST"], summary: "Find or create a 1:1 DM or group DM (2-8 participants)", proxyAllowed: true },
  "community/channels/members": { path: "community/channels/members", domain: "community", methods: ["GET"], summary: "List members and presence for a channel", proxyAllowed: true },
  "community/channels/members/invite": { path: "community/channels/members/invite", domain: "community", methods: ["POST"], summary: "Invite account(s) by accountId or handle to public, private, or group DM channel", proxyAllowed: true },
  "community/channels/members/kick": { path: "community/channels/members/kick", domain: "community", methods: ["POST"], summary: "Remove a member or leave a channel (forbidden on 1:1 DM; last owner protected)", proxyAllowed: true },
  "community/channels/members/role": { path: "community/channels/members/role", domain: "community", methods: ["POST"], summary: "Update a channel member role (owner/admin/member/guest)", proxyAllowed: true },
  "community/channels/posts": { path: "community/channels/posts", domain: "community", methods: ["GET"], summary: "List channel or thread posts in chronological seq order (redacts unrevealed burn-on-read bodies and sweeps expired burns)", proxyAllowed: true },
  "community/channels/posts/acknowledge": { path: "community/channels/posts/acknowledge", domain: "community", methods: ["POST"], summary: "Record or toggle acknowledgement on a channel post", proxyAllowed: true },
  "community/channels/posts/burn": { path: "community/channels/posts/burn", domain: "community", methods: ["POST"], summary: "Immediately burn an ephemeral or burn-on-read post with immutable audit", proxyAllowed: true },
  "community/channels/posts/burn-audit": { path: "community/channels/posts/burn-audit", domain: "community", methods: ["GET"], summary: "List immutable burn audit events for a post (never returns post body)", proxyAllowed: true },
  "community/channels/posts/create": { path: "community/channels/posts/create", domain: "community", methods: ["POST"], summary: "Create a channel post, threaded reply, or burn-on-read secret", proxyAllowed: true },
  "community/channels/posts/edit": { path: "community/channels/posts/edit", domain: "community", methods: ["POST"], summary: "Edit a non-burn post and record previous revision", proxyAllowed: true },
  "community/channels/posts/pin": { path: "community/channels/posts/pin", domain: "community", methods: ["POST"], summary: "Pin or unpin a channel post", proxyAllowed: true },
  "community/channels/posts/priority": { path: "community/channels/posts/priority", domain: "community", methods: ["POST"], summary: "Update priority of a channel post", proxyAllowed: true },
  "community/channels/posts/restore": { path: "community/channels/posts/restore", domain: "community", methods: ["POST"], summary: "Restore a non-burn post to a prior revision", proxyAllowed: true },
  "community/channels/posts/reveal": { path: "community/channels/posts/reveal", domain: "community", methods: ["POST"], summary: "Reveal a burn-on-read post, start server wipe countdown, and emit REVEALED audit event", proxyAllowed: true },
  "community/channels/posts/revisions": { path: "community/channels/posts/revisions", domain: "community", methods: ["GET"], summary: "List revision history for a non-burn channel post", proxyAllowed: true },
  "community/channels/read": { path: "community/channels/read", domain: "community", methods: ["POST"], summary: "Mark channel messages read up to lastReadSeq or latest channel seq", proxyAllowed: true },
  "community/channels/typing": { path: "community/channels/typing", domain: "community", methods: ["POST"], summary: "Broadcast live typing indicator to channel members", proxyAllowed: true },
  "community/channels/update": { path: "community/channels/update", domain: "community", methods: ["POST"], summary: "Update channel displayName, purpose, discoverable flag, or archive state (admin/owner)", proxyAllowed: true },
  "community/commands": { path: "community/commands", domain: "community", methods: ["GET"], summary: "List owned and autocomplete-visible slash commands plus recent executions", proxyAllowed: true },
  "community/commands/delete": { path: "community/commands/delete", domain: "community", methods: ["POST"], summary: "Delete an owned slash command", proxyAllowed: true },
  "community/commands/execute": { path: "community/commands/execute", domain: "community", methods: ["POST"], summary: "Execute an enabled slash command with HMAC-SHA256 signing and SSRF/DNS-rebinding protection", proxyAllowed: true },
  "community/commands/upsert": { path: "community/commands/upsert", domain: "community", methods: ["POST"], summary: "Create or update a slash command with SSRF-validated targetUrl and encrypted HMAC-SHA256 secret", proxyAllowed: true },
  "community/comments": { path: "community/comments", domain: "community", methods: ["POST"], summary: "Post comment or Q&A answer (MF-045/046)", proxyAllowed: true },
  "community/comments/accept": { path: "community/comments/accept", domain: "community", methods: ["POST"], summary: "Author accepts Q&A answer (MF-047)", proxyAllowed: true },
  "community/dm/request": { path: "community/dm/request", domain: "community", methods: ["POST"], summary: "Request consent-gated DM thread (MF-050)", proxyAllowed: true },
  "community/dm/respond": { path: "community/dm/respond", domain: "community", methods: ["POST"], summary: "Accept/decline DM request (MF-050)", proxyAllowed: true },
  "community/dm/send": { path: "community/dm/send", domain: "community", methods: ["POST"], summary: "Send DM in accepted thread only (MF-051)", proxyAllowed: true },
  "community/drafts": { path: "community/drafts", domain: "community", methods: ["GET"], summary: "List caller server drafts", proxyAllowed: true },
  "community/drafts/delete": { path: "community/drafts/delete", domain: "community", methods: ["POST"], summary: "Delete a caller server draft propagating connectionId for echo suppression", proxyAllowed: true },
  "community/drafts/upsert": { path: "community/drafts/upsert", domain: "community", methods: ["POST"], summary: "Upsert a server draft with optimistic concurrency and connectionId echo suppression", proxyAllowed: true },
  "community/emojis": { path: "community/emojis", domain: "community", methods: ["GET"], summary: "List custom workspace emojis", proxyAllowed: true },
  "community/emojis/create": { path: "community/emojis/create", domain: "community", methods: ["POST"], summary: "Create a custom emoji with glyph or verified PNG data URL", proxyAllowed: true },
  "community/emojis/delete": { path: "community/emojis/delete", domain: "community", methods: ["POST"], summary: "Delete a custom emoji created by the caller", proxyAllowed: true },
  "community/feed": { path: "community/feed", domain: "community", methods: ["GET"], summary: "Non-manipulative chronological public feed (MF-060)", proxyAllowed: true },
  "community/feed/bookmarks": { path: "community/feed/bookmarks", domain: "community", methods: ["GET"], summary: "List caller saved posts with soft-deleted post tombstones", proxyAllowed: true },
  "community/feed/bookmarks/toggle": { path: "community/feed/bookmarks/toggle", domain: "community", methods: ["POST"], summary: "Save or remove a feed post bookmark", proxyAllowed: true },
  "community/feed/likes/toggle": { path: "community/feed/likes/toggle", domain: "community", methods: ["POST"], summary: "Toggle like on a visible feed post", proxyAllowed: true },
  "community/feed/polls": { path: "community/feed/polls", domain: "community", methods: ["GET"], summary: "Fetch multi-format poll summary via get_poll_summary", proxyAllowed: true },
  "community/feed/polls/create": { path: "community/feed/polls/create", domain: "community", methods: ["POST"], summary: "Create a non-financial multi-format creative poll (single/multi/scale<=20/text; ADR-012 enforced)", proxyAllowed: true },
  "community/feed/polls/skip": { path: "community/feed/polls/skip", domain: "community", methods: ["POST"], summary: "Record deduplicated skip on a creative poll", proxyAllowed: true },
  "community/feed/polls/vote": { path: "community/feed/polls/vote", domain: "community", methods: ["POST"], summary: "Submit or update vote in a multi-format poll", proxyAllowed: true },
  "community/feed/post": { path: "community/feed/post", domain: "community", methods: ["GET"], summary: "Fetch hydrated post thread with parent chain, replies, threadgate, poll summary, and canReply flag", proxyAllowed: true },
  "community/feed/posts/create": { path: "community/feed/posts/create", domain: "community", methods: ["POST"], summary: "Create a Social Feed v2 post or atomic multi-post thread with >4 gallery attachments, polls, quotes, and threadgates", proxyAllowed: true },
  "community/feed/posts/delete": { path: "community/feed/posts/delete", domain: "community", methods: ["POST"], summary: "Soft-delete an authored feed post while preserving /bookmarks tombstones", proxyAllowed: true },
  "community/feed/posts/edit": { path: "community/feed/posts/edit", domain: "community", methods: ["POST"], summary: "Edit an authored feed post and append an immutable revision snapshot", proxyAllowed: true },
  "community/feed/posts/revisions": { path: "community/feed/posts/revisions", domain: "community", methods: ["GET"], summary: "List immutable revision history for a feed post ordered by revision DESC", proxyAllowed: true },
  "community/feed/quotes": { path: "community/feed/quotes", domain: "community", methods: ["GET"], summary: "List quotes for a post or caller's pending received quote requests", proxyAllowed: true },
  "community/feed/quotes/approve": { path: "community/feed/quotes/approve", domain: "community", methods: ["POST"], summary: "Approve a pending quote post as the quoted post author", proxyAllowed: true },
  "community/feed/quotes/detach": { path: "community/feed/quotes/detach", domain: "community", methods: ["POST"], summary: "FEP-044f quoted-post author detach (hides quoted embed live)", proxyAllowed: true },
  "community/feed/reposts/toggle": { path: "community/feed/reposts/toggle", domain: "community", methods: ["POST"], summary: "Toggle repost on a visible feed post", proxyAllowed: true },
  "community/feed/surveys": { path: "community/feed/surveys", domain: "community", methods: ["GET"], summary: "List non-financial multi-question survey templates", proxyAllowed: true },
  "community/feed/surveys/create": { path: "community/feed/surveys/create", domain: "community", methods: ["POST"], summary: "Create a non-financial multi-question survey template (ADR-012 enforced)", proxyAllowed: true },
  "community/feed/surveys/respond": { path: "community/feed/surveys/respond", domain: "community", methods: ["POST"], summary: "Submit a one-per-respondent survey response", proxyAllowed: true },
  "community/feed/threadgate": { path: "community/feed/threadgate", domain: "community", methods: ["POST"], summary: "Create or update reply/quote threadgate policy on an authored feed post", proxyAllowed: true },
  "community/feed/timeline": { path: "community/feed/timeline", domain: "community", methods: ["GET"], summary: "Non-manipulative chronological Social Feed v2 timeline with tab, tag, handle, and CustomFilter evaluation", proxyAllowed: true },
  "community/follow": { path: "community/follow", domain: "community", methods: ["POST"], summary: "Follow or unfollow creator (MF-041)", proxyAllowed: true },
  "community/join-requests": { path: "community/join-requests", domain: "community", methods: ["GET"], summary: "List join requests visible to caller (admin for channel or own requests)", proxyAllowed: true },
  "community/join-requests/create": { path: "community/join-requests/create", domain: "community", methods: ["POST"], summary: "Request access to a discoverable private channel", proxyAllowed: true },
  "community/join-requests/decide": { path: "community/join-requests/decide", domain: "community", methods: ["POST"], summary: "Approve or decline a channel join request (admin/owner only)", proxyAllowed: true },
  "community/join-requests/withdraw": { path: "community/join-requests/withdraw", domain: "community", methods: ["POST"], summary: "Withdraw a pending join request owned by caller", proxyAllowed: true },
  "community/newsletter": { path: "community/newsletter", domain: "community", methods: ["POST"], summary: "Update opt-in newsletter digest preference (MF-059)", proxyAllowed: true },
  "community/oauth/apps": { path: "community/oauth/apps", domain: "community", methods: ["GET"], summary: "List caller-owned OAuth2 PKCE apps and active/revoked user consent grants", proxyAllowed: true },
  "community/oauth/apps/upsert": { path: "community/oauth/apps/upsert", domain: "community", methods: ["POST"], summary: "Register or update a public OAuth2 PKCE (S256) client app (isTrusted=true strictly forbidden)", proxyAllowed: true },
  "community/oauth/authorize": { path: "community/oauth/authorize", domain: "community", methods: ["POST"], summary: "Record user consent grant and issue single-use S256 PKCE authorization code", proxyAllowed: true },
  "community/oauth/consent/info": { path: "community/oauth/consent/info", domain: "community", methods: ["GET"], summary: "Get safe public OAuth2 app metadata and caller's existing consent grant", proxyAllowed: true },
  "community/oauth/revoke": { path: "community/oauth/revoke", domain: "community", methods: ["POST"], summary: "Revoke caller's OAuth2 consent grant and all active access tokens for a client app", proxyAllowed: true },
  "community/oauth/token": { path: "community/oauth/token", domain: "community", methods: ["POST"], summary: "Exchange single-use PKCE S256 authorization code for OAuth2 Bearer access token", proxyAllowed: true },
  "community/oauth/userinfo": { path: "community/oauth/userinfo", domain: "community", methods: ["GET"], summary: "Protected resource endpoint authenticated strictly via OAuth2 Bearer access token", proxyAllowed: true },
  "community/openapi.json": { path: "community/openapi.json", domain: "community", methods: ["GET"], summary: "Community OpenAPI 3.1 specification", proxyAllowed: true },
  "community/polls": { path: "community/polls", domain: "community", methods: ["POST"], summary: "Create non-financial creative poll (MF-053)", proxyAllowed: true },
  "community/polls/vote": { path: "community/polls/vote", domain: "community", methods: ["POST"], summary: "Vote in creative poll (MF-053)", proxyAllowed: true },
  "community/posts": { path: "community/posts", domain: "community", methods: ["POST"], summary: "Create update, question, review, or news submission (MF-043/046/057/058)", proxyAllowed: true },
  "community/reactions/toggle": { path: "community/reactions/toggle", domain: "community", methods: ["POST"], summary: "Add or remove an emoji reaction on a channel post", proxyAllowed: true },
  "community/reminders": { path: "community/reminders", domain: "community", methods: ["GET"], summary: "List caller post reminders", proxyAllowed: true },
  "community/reminders/complete": { path: "community/reminders/complete", domain: "community", methods: ["POST"], summary: "Mark a post reminder completed", proxyAllowed: true },
  "community/reminders/create": { path: "community/reminders/create", domain: "community", methods: ["POST"], summary: "Create a reminder for a channel post", proxyAllowed: true },
  "community/scheduled-posts": { path: "community/scheduled-posts", domain: "community", methods: ["GET"], summary: "List caller scheduled posts", proxyAllowed: true },
  "community/scheduled-posts/cancel": { path: "community/scheduled-posts/cancel", domain: "community", methods: ["POST"], summary: "Cancel a pending scheduled post owned by caller", proxyAllowed: true },
  "community/scheduled-posts/create": { path: "community/scheduled-posts/create", domain: "community", methods: ["POST"], summary: "Schedule a channel or DM post for future delivery", proxyAllowed: true },
  "community/spaces": { path: "community/spaces", domain: "community", methods: ["GET"], summary: "List discoverable subcommunity spaces, caller private spaces, and global cache sentinel", proxyAllowed: true },
  "community/spaces/detail": { path: "community/spaces/detail", domain: "community", methods: ["GET"], summary: "Get subcommunity space detail by id, slug, or domain (404 if non-discoverable and non-member)", proxyAllowed: true },
  "community/spaces/join": { path: "community/spaces/join", domain: "community", methods: ["POST"], summary: "Join a discoverable subcommunity space (403 on private space without invite)", proxyAllowed: true },
  "community/spaces/leave": { path: "community/spaces/leave", domain: "community", methods: ["POST"], summary: "Leave a subcommunity space (owner cannot orphan)", proxyAllowed: true },
  "community/spaces/members/manage": { path: "community/spaces/members/manage", domain: "community", methods: ["POST"], summary: "Owner manages subcommunity space members by @handle or accountId", proxyAllowed: true },
  "community/spaces/upsert": { path: "community/spaces/upsert", domain: "community", methods: ["POST"], summary: "Create or update a subcommunity space (owner-only update; bumps cacheVersion and global sentinel)", proxyAllowed: true },
  "credits/credits": { path: "credits/credits", domain: "credits", methods: ["GET", "POST"], summary: "List screen credits", proxyAllowed: true },
  "credits/credits/corroborate": { path: "credits/credits/corroborate", domain: "credits", methods: ["POST"], summary: "Project owner corroborates screen credit (MF-095/143)", proxyAllowed: true },
  "credits/credits/dispute": { path: "credits/credits/dispute", domain: "credits", methods: ["POST"], summary: "Open dispute on a screen credit", proxyAllowed: true },
  "credits/fan-profile": { path: "credits/fan-profile", domain: "credits", methods: ["POST"], summary: "Upsert limited fan/critic profile (MF-033)", proxyAllowed: true },
  "credits/openapi.json": { path: "credits/openapi.json", domain: "credits", methods: ["GET"], summary: "Credits & Orgs OpenAPI 3.1 specification", proxyAllowed: true },
  "credits/orgs": { path: "credits/orgs", domain: "credits", methods: ["GET", "POST"], summary: "List org profiles, members & role groups", proxyAllowed: true },
  "credits/orgs/leads/inbox": { path: "credits/orgs/leads/inbox", domain: "credits", methods: ["GET"], summary: "Strictly owner-only org lead submission inbox", proxyAllowed: true },
  "credits/orgs/leads/status": { path: "credits/orgs/leads/status", domain: "credits", methods: ["POST"], summary: "Org owner updates lead submission status (NEW/REVIEWED/ARCHIVED)", proxyAllowed: true },
  "credits/orgs/leads/submit": { path: "credits/orgs/leads/submit", domain: "credits", methods: ["POST"], summary: "Submit consent-gated lead enquiry on a published org showcase", proxyAllowed: true },
  "credits/orgs/members/invite": { path: "credits/orgs/members/invite", domain: "credits", methods: ["POST"], summary: "Invite member to org (MF-035)", proxyAllowed: true },
  "credits/orgs/members/respond": { path: "credits/orgs/members/respond", domain: "credits", methods: ["POST"], summary: "Accept, decline, or revoke org membership (MF-035)", proxyAllowed: true },
  "credits/orgs/role-group": { path: "credits/orgs/role-group", domain: "credits", methods: ["POST"], summary: "Bulk update role-group permissions (MF-036)", proxyAllowed: true },
  "credits/orgs/showcases": { path: "credits/orgs/showcases", domain: "credits", methods: ["GET"], summary: "List published org showcase pages (plus caller-owned drafts)", proxyAllowed: true },
  "credits/orgs/showcases/delete": { path: "credits/orgs/showcases/delete", domain: "credits", methods: ["POST"], summary: "Org owner deletes a showcase page", proxyAllowed: true },
  "credits/orgs/showcases/detail": { path: "credits/orgs/showcases/detail", domain: "credits", methods: ["GET"], summary: "Get org showcase page detail by id or orgId+slug", proxyAllowed: true },
  "credits/orgs/showcases/upsert": { path: "credits/orgs/showcases/upsert", domain: "credits", methods: ["POST"], summary: "Org owner creates or updates a showcase page", proxyAllowed: true },
  "credits/passkeys": { path: "credits/passkeys", domain: "credits", methods: ["GET", "POST"], summary: "List passkey metadata (MF-005)", proxyAllowed: true },
  "credits/public": { path: "credits/public", domain: "credits", methods: ["GET"], summary: "Verified screen credits bridge (MF-140)", proxyAllowed: true },
  "credits/transfers": { path: "credits/transfers", domain: "credits", methods: ["POST"], summary: "Initiate dual-approval project owner transfer (MF-153)", proxyAllowed: true },
  "credits/transfers/accept": { path: "credits/transfers/accept", domain: "credits", methods: ["POST"], summary: "Incoming owner accepts transfer (MF-153)", proxyAllowed: true },
  "credits/transfers/finalize": { path: "credits/transfers/finalize", domain: "credits", methods: ["POST"], summary: "Independent governance operator finalizes transfer (MF-153)", proxyAllowed: true },
  "discovery/.well-known/apple-app-site-association": { path: "discovery/.well-known/apple-app-site-association", domain: "discovery", methods: ["GET"], summary: "Apple Universal Links association JSON", proxyAllowed: true },
  "discovery/.well-known/assetlinks.json": { path: "discovery/.well-known/assetlinks.json", domain: "discovery", methods: ["GET"], summary: "Android Digital Asset Links JSON", proxyAllowed: true },
  "discovery/.well-known/atproto-did": { path: "discovery/.well-known/atproto-did", domain: "discovery", methods: ["GET"], summary: "ATProto DID text/plain document", proxyAllowed: true },
  "discovery/collections": { path: "discovery/collections", domain: "discovery", methods: ["GET"], summary: "List public curated collections or caller collections (?mine=1)", proxyAllowed: true },
  "discovery/collections/delete": { path: "discovery/collections/delete", domain: "discovery", methods: ["POST"], summary: "Delete an owned curated collection", proxyAllowed: true },
  "discovery/collections/detail": { path: "discovery/collections/detail", domain: "discovery", methods: ["GET"], summary: "Get curated collection detail with live visibility/block-filtered items (404 for private non-owners)", proxyAllowed: true },
  "discovery/collections/items": { path: "discovery/collections/items", domain: "discovery", methods: ["POST"], summary: "Add, remove, or reorder items in an owned curated collection", proxyAllowed: true },
  "discovery/collections/upsert": { path: "discovery/collections/upsert", domain: "discovery", methods: ["POST"], summary: "Create or update an owned curated collection", proxyAllowed: true },
  "discovery/feeds/configs": { path: "discovery/feeds/configs", domain: "discovery", methods: ["GET"], summary: "List accessible custom feed configs (caller configs + public non-archived configs)", proxyAllowed: true },
  "discovery/feeds/configs/delete": { path: "discovery/feeds/configs/delete", domain: "discovery", methods: ["POST"], summary: "Delete an owned custom feed configuration", proxyAllowed: true },
  "discovery/feeds/configs/upsert": { path: "discovery/feeds/configs/upsert", domain: "discovery", methods: ["POST"], summary: "Create or update an owned ADR-009 FTS-first custom feed configuration", proxyAllowed: true },
  "discovery/feeds/run": { path: "discovery/feeds/run", domain: "discovery", methods: ["GET"], summary: "Execute an ADR-009 FTS-first custom feed ranking over visible posts and published articles", proxyAllowed: true },
  "discovery/links/create": { path: "discovery/links/create", domain: "discovery", methods: ["POST"], summary: "Create an SSRF-validated short link for /l/[slug] interstitial", proxyAllowed: true },
  "discovery/links/resolve": { path: "discovery/links/resolve", domain: "discovery", methods: ["GET"], summary: "Resolve short link slug with SafeLink rule evaluation (no auto-redirect)", proxyAllowed: true },
  "discovery/oembed": { path: "discovery/oembed", domain: "discovery", methods: ["GET"], summary: "oEmbed 1.0 JSON endpoint (strictly PUBLIC / PUBLISHED-only, ignores session cookies)", proxyAllowed: true },
  "discovery/og-card": { path: "discovery/og-card", domain: "discovery", methods: ["GET"], summary: "Render dynamic 1200x630 OpenGraph PNG card hiding sensitive/muted/blocked/labeled avatars", proxyAllowed: true },
  "discovery/og-card/labels": { path: "discovery/og-card/labels", domain: "discovery", methods: ["POST"], summary: "Issue or revoke a governance account label (governance operator + fresh MFA required)", proxyAllowed: true },
  "discovery/og-card/self-sensitivity": { path: "discovery/og-card/self-sensitivity", domain: "discovery", methods: ["POST"], summary: "Toggle caller self-marked sensitive avatar label for OG card rendering", proxyAllowed: true },
  "discovery/openapi.json": { path: "discovery/openapi.json", domain: "discovery", methods: ["GET"], summary: "Discovery OpenAPI 3.1 specification", proxyAllowed: true },
  "discovery/safelink/check": { path: "discovery/safelink/check", domain: "discovery", methods: ["GET", "POST"], summary: "Inspect URL safety against SSRF guards and DB-backed SafeLink rules", proxyAllowed: true },
  "discovery/safelink/rules": { path: "discovery/safelink/rules", domain: "discovery", methods: ["GET", "POST"], summary: "List SafeLink rules and cursor (governance operator + fresh MFA required)", proxyAllowed: true },
  "discovery/search": { path: "discovery/search", domain: "discovery", methods: ["GET"], summary: "Search posts, articles, starter packs, profiles, and opportunities with operators (from:, tag:, has:media, lang:, since:, until:) and HMAC-bound cursor", proxyAllowed: true },
  "discovery/starter-packs": { path: "discovery/starter-packs", domain: "discovery", methods: ["GET"], summary: "List starter packs (excluding blocked creators) or caller starter packs (?mine=1)", proxyAllowed: true },
  "discovery/starter-packs/bulk-follow": { path: "discovery/starter-packs/bulk-follow", domain: "discovery", methods: ["POST"], summary: "Atomically follow all eligible members of a starter pack in one database transaction", proxyAllowed: true },
  "discovery/starter-packs/delete": { path: "discovery/starter-packs/delete", domain: "discovery", methods: ["POST"], summary: "Delete an owned starter pack", proxyAllowed: true },
  "discovery/starter-packs/detail": { path: "discovery/starter-packs/detail", domain: "discovery", methods: ["GET"], summary: "Get starter pack detail with hydrated non-blocked members, visible feed configs, and deterministic QR SVG", proxyAllowed: true },
  "discovery/starter-packs/qr": { path: "discovery/starter-packs/qr", domain: "discovery", methods: ["GET"], summary: "Render deterministic offline QR SVG for a starter pack", proxyAllowed: true },
  "discovery/starter-packs/upsert": { path: "discovery/starter-packs/upsert", domain: "discovery", methods: ["POST"], summary: "Create or update an owned starter pack (resolves @handles server-side and validates feedIds visibility)", proxyAllowed: true },
  "discovery/trends": { path: "discovery/trends", domain: "discovery", methods: ["GET"], summary: "Get trending hashtags ranked by distinct non-blocked authors", proxyAllowed: true },
  "docs": { path: "docs", domain: "docs", methods: ["GET"], summary: "Offline local API explorer HTML", proxyAllowed: false },
  "engagements/audit": { path: "engagements/audit", domain: "engagements", methods: ["GET"], summary: "Project-scoped hash-chained audit events (MF-133)", proxyAllowed: true },
  "engagements/capability-matrix": { path: "engagements/capability-matrix", domain: "engagements", methods: ["GET"], summary: "8-step metadata and DLP operation-by-device capability matrix (MF-148)", proxyAllowed: true },
  "engagements/dashboard": { path: "engagements/dashboard", domain: "engagements", methods: ["GET"], summary: "Role-scoped dashboard (MF-155)", proxyAllowed: true },
  "engagements/docs": { path: "engagements/docs", domain: "engagements", methods: ["GET"], summary: "List accessible project folders and documents (MF-125)", proxyAllowed: true },
  "engagements/docs/create": { path: "engagements/docs/create", domain: "engagements", methods: ["POST"], summary: "Create Vault document with immutable version 1 (MF-125)", proxyAllowed: true },
  "engagements/docs/folder": { path: "engagements/docs/folder", domain: "engagements", methods: ["POST"], summary: "Create Vault folder with visibility and lockdown policy (MF-125)", proxyAllowed: true },
  "engagements/docs/move": { path: "engagements/docs/move", domain: "engagements", methods: ["POST"], summary: "Move document between folders so live policy applies immediately (MF-125)", proxyAllowed: true },
  "engagements/docs/preview-page": { path: "engagements/docs/preview-page", domain: "engagements", methods: ["POST"], summary: "Serve viewer-specific watermarked PNG page rechecking live membership (MF-128 / MF-129)", proxyAllowed: true },
  "engagements/docs/preview-token": { path: "engagements/docs/preview-token", domain: "engagements", methods: ["POST"], summary: "Issue short-lived preview token for authorized viewer (MF-129)", proxyAllowed: true },
  "engagements/docs/reveal-trace": { path: "engagements/docs/reveal-trace", domain: "engagements", methods: ["POST"], summary: "Owner-only fresh-MFA audited watermark trace attribution reveal for leak response (MF-133)", proxyAllowed: true },
  "engagements/docs/version": { path: "engagements/docs/version", domain: "engagements", methods: ["POST"], summary: "Owner appends an immutable document revision and advances the current version (MF-125)", proxyAllowed: true },
  "engagements/docs/versions": { path: "engagements/docs/versions", domain: "engagements", methods: ["GET"], summary: "Read document revision metadata after checking current access (MF-125)", proxyAllowed: true },
  "engagements/docs/watermark-pdf": { path: "engagements/docs/watermark-pdf", domain: "engagements", methods: ["POST"], summary: "Stream viewer-specific watermarked PDF with HTTP Range support and live authz recheck (MF-125 / MF-128 / MF-129)", proxyAllowed: true },
  "engagements/engagements": { path: "engagements/engagements", domain: "engagements", methods: ["GET"], summary: "List onboarding engagements for authenticated owner or candidate", proxyAllowed: true },
  "engagements/engagements/deadline": { path: "engagements/engagements/deadline", domain: "engagements", methods: ["POST"], summary: "Owner deadline decision: EXTEND_DEADLINE, CLOSE_ONBOARDING, or ESCALATE", proxyAllowed: true },
  "engagements/engagements/detail": { path: "engagements/engagements/detail", domain: "engagements", methods: ["GET"], summary: "Get engagement detail, receipts, events, deadline decisions, and role grant", proxyAllowed: true },
  "engagements/engagements/steps": { path: "engagements/engagements/steps", domain: "engagements", methods: ["POST"], summary: "Advance onboarding steps 1-8 with deadline race check (MF-094)", proxyAllowed: true },
  "engagements/members": { path: "engagements/members", domain: "engagements", methods: ["GET"], summary: "Owner reads project members and their current scoped roles (MF-100)", proxyAllowed: true },
  "engagements/members/authorize": { path: "engagements/members/authorize", domain: "engagements", methods: ["POST"], summary: "Owner authorizes department role grant (MF-100)", proxyAllowed: true },
  "engagements/members/revoke": { path: "engagements/members/revoke", domain: "engagements", methods: ["POST"], summary: "Owner revokes role grant and all active preview tokens (MF-129)", proxyAllowed: true },
  "engagements/offers": { path: "engagements/offers", domain: "engagements", methods: ["GET"], summary: "List offers for authenticated owner or candidate", proxyAllowed: true },
  "engagements/offers/accept": { path: "engagements/offers/accept", domain: "engagements", methods: ["POST"], summary: "Accept exact offer termsHash with If-Match and Idempotency-Key (MF-093 / MF-015)", proxyAllowed: true },
  "engagements/offers/detail": { path: "engagements/offers/detail", domain: "engagements", methods: ["GET"], summary: "Get offer detail, advertised vs negotiated comparison, and revisions", proxyAllowed: true },
  "engagements/offers/draft": { path: "engagements/offers/draft", domain: "engagements", methods: ["POST"], summary: "Draft or revise offer outside Studio Vault (MF-092)", proxyAllowed: true },
  "engagements/offers/issue": { path: "engagements/offers/issue", domain: "engagements", methods: ["POST"], summary: "Issue offer after verified ID, ready Vault, and deadline checks (MF-092)", proxyAllowed: true },
  "engagements/openapi.json": { path: "engagements/openapi.json", domain: "engagements", methods: ["GET"], summary: "Engagements OpenAPI 3.1 specification", proxyAllowed: true },
  "engagements/roster": { path: "engagements/roster", domain: "engagements", methods: ["GET"], summary: "Minimal crew roster scoped to owner or active member department (MF-137)", proxyAllowed: true },
  "engagements/seb/config": { path: "engagements/seb/config", domain: "engagements", methods: ["GET"], summary: "Download per-project Safe Exam Browser .seb plist XML configuration (R33 / MF-148)", proxyAllowed: true },
  "engagements/seb/handoff": { path: "engagements/seb/handoff", domain: "engagements", methods: ["POST"], summary: "Issue single-use Safe Exam Browser handoff token bound to session and project (R33 / MF-147)", proxyAllowed: true },
  "engagements/seb/handoff/consume": { path: "engagements/seb/handoff/consume", domain: "engagements", methods: ["POST"], summary: "Atomically consume single-use Safe Exam Browser handoff token with replay protection (R33 / MF-147)", proxyAllowed: true },
  "engagements/tasks": { path: "engagements/tasks", domain: "engagements", methods: ["POST"], summary: "Create project task or Step 8 first responsibility (MF-136)", proxyAllowed: true },
  "engagements/tasks/dependency": { path: "engagements/tasks/dependency", domain: "engagements", methods: ["POST"], summary: "Add same-project DAG-checked task dependency (MF-136)", proxyAllowed: true },
  "engagements/tasks/list": { path: "engagements/tasks/list", domain: "engagements", methods: ["GET"], summary: "List tasks and dependency edges visible to the owner or active assignee (MF-136)", proxyAllowed: true },
  "engagements/tasks/status": { path: "engagements/tasks/status", domain: "engagements", methods: ["POST"], summary: "Owner or currently active assignee updates task status (MF-136)", proxyAllowed: true },
  "engagements/vacancies/detail": { path: "engagements/vacancies/detail", domain: "engagements", methods: ["GET"], summary: "Read opportunity vacancy headcount and remaining slots (MF-092)", proxyAllowed: true },
  "engagements/vacancies/headcount": { path: "engagements/vacancies/headcount", domain: "engagements", methods: ["POST"], summary: "Set opportunity vacancy headcount (MF-092)", proxyAllowed: true },
  "engagements/vault/analytics": { path: "engagements/vault/analytics", domain: "engagements", methods: ["GET"], summary: "Owner dashboard analytics (task/workflow progress, budget burn vs plan, approvals, grants, freezes)", proxyAllowed: true },
  "engagements/vault/assets": { path: "engagements/vault/assets", domain: "engagements", methods: ["GET"], summary: "List accessible encrypted Studio Vault assets (quarantined hidden from non-owners)", proxyAllowed: true },
  "engagements/vault/assets/preview": { path: "engagements/vault/assets/preview", domain: "engagements", methods: ["POST"], summary: "Serve live-rechecked watermarked derivative (centered MAN-FUND logo + alias + @handle) for PNG/PDF/MP4", proxyAllowed: true },
  "engagements/vault/assets/upload": { path: "engagements/vault/assets/upload", domain: "engagements", methods: ["POST"], summary: "Upload PNG/JPEG/WebP/PDF/MP4 asset with SHA-256, EXIF strip, malware check, NSFW gate, and AES-256-GCM encryption", proxyAllowed: true },
  "engagements/vault/board": { path: "engagements/vault/board", domain: "engagements", methods: ["GET"], summary: "Read structured entity graph or freeform storyboard board nodes and edges", proxyAllowed: true },
  "engagements/vault/board/edges": { path: "engagements/vault/board/edges", domain: "engagements", methods: ["POST"], summary: "Create or update connection edge between same-project board nodes", proxyAllowed: true },
  "engagements/vault/board/nodes": { path: "engagements/vault/board/nodes", domain: "engagements", methods: ["POST"], summary: "Create or update visual board node coordinates and details", proxyAllowed: true },
  "engagements/vault/board/nodes/delete": { path: "engagements/vault/board/nodes/delete", domain: "engagements", methods: ["POST"], summary: "Owner deletes visual board node", proxyAllowed: true },
  "engagements/vault/daily-digest": { path: "engagements/vault/daily-digest", domain: "engagements", methods: ["POST"], summary: "Enqueue deduplicated daily progress email digest excluding revoked members and private notes", proxyAllowed: true },
  "engagements/vault/hiring-advisory": { path: "engagements/vault/hiring-advisory", domain: "engagements", methods: ["GET"], summary: "MF-098 human-reviewed advisory hiring/assessment summary (never auto-rejects)", proxyAllowed: true },
  "engagements/vault/nsfw-incidents": { path: "engagements/vault/nsfw-incidents", domain: "engagements", methods: ["GET"], summary: "Owner-only list of quarantined NSFW/explicit content incidents", proxyAllowed: true },
  "engagements/vault/nsfw-incidents/decide": { path: "engagements/vault/nsfw-incidents/decide", domain: "engagements", methods: ["POST"], summary: "Owner human review decision for quarantined NSFW incident (ADR-018, never permanent auto-ban)", proxyAllowed: true },
  "engagements/vault/policy": { path: "engagements/vault/policy", domain: "engagements", methods: ["GET", "POST"], summary: "Read Studio Vault DLP policy, consent status, and two-mode lockdown gate state", proxyAllowed: true },
  "engagements/vault/policy/consent": { path: "engagements/vault/policy/consent", domain: "engagements", methods: ["POST"], summary: "Record pre-entry Do's & Don'ts, watermark notice, and no-capture pledge consent", proxyAllowed: true },
  "engagements/vault/search": { path: "engagements/vault/search", domain: "engagements", methods: ["GET"], summary: "Universal project-scoped Studio Vault search respecting folder visibility and quarantine", proxyAllowed: true },
  "engagements/vault/sessions": { path: "engagements/vault/sessions", domain: "engagements", methods: ["GET"], summary: "List active and revoked Studio Vault lockdown sessions for project", proxyAllowed: true },
  "engagements/vault/sessions/heartbeat": { path: "engagements/vault/sessions/heartbeat", domain: "engagements", methods: ["POST"], summary: "Heartbeat active Studio Vault lockdown session", proxyAllowed: true },
  "engagements/vault/sessions/revoke": { path: "engagements/vault/sessions/revoke", domain: "engagements", methods: ["POST"], summary: "Revoke active Studio Vault lockdown session immediately", proxyAllowed: true },
  "engagements/vault/sessions/start": { path: "engagements/vault/sessions/start", domain: "engagements", methods: ["POST"], summary: "Start tracked Studio Vault lockdown/preview session", proxyAllowed: true },
  "engagements/vault/workflow": { path: "engagements/vault/workflow", domain: "engagements", methods: ["GET"], summary: "Read initialized project workflow flowchart and checklist steps", proxyAllowed: true },
  "engagements/vault/workflow/init": { path: "engagements/vault/workflow/init", domain: "engagements", methods: ["POST"], summary: "Owner initializes project workflow from template", proxyAllowed: true },
  "engagements/vault/workflow/step": { path: "engagements/vault/workflow/step", domain: "engagements", methods: ["POST"], summary: "Advance, complete, or reject/loop-back workflow checklist step", proxyAllowed: true },
  "engagements/vault/workflow/templates": { path: "engagements/vault/workflow/templates", domain: "engagements", methods: ["GET"], summary: "List project-type workflow templates (Feature Film, Short Film, Music/Score, Reels)", proxyAllowed: true },
  "events/alerts": { path: "events/alerts", domain: "events", methods: ["POST"], summary: "Save search alert (MF-159)", proxyAllowed: true },
  "events/catalog-gates": { path: "events/catalog-gates", domain: "events", methods: ["GET"], summary: "External license-gate statuses (all default DISABLED, MF-069..077)", proxyAllowed: true },
  "events/catalog-ingest-runs": { path: "events/catalog-ingest-runs", domain: "events", methods: ["GET"], summary: "Recent MF-076 catalog ingest runs and licensed_source_gate statuses", proxyAllowed: true },
  "events/create": { path: "events/create", domain: "events", methods: ["POST"], summary: "Create free event (MF-061/068)", proxyAllowed: true },
  "events/detail": { path: "events/detail", domain: "events", methods: ["GET"], summary: "Event detail with hierarchical sessions tree, liveState, and MF-065 streamUrl redaction", proxyAllowed: true },
  "events/ics": { path: "events/ics", domain: "events", methods: ["GET"], summary: "Generate RFC 5545 .ics calendar invite with parent event and child session VEVENTs (MF-064/065)", proxyAllowed: true },
  "events/list": { path: "events/list", domain: "events", methods: ["GET"], summary: "Privacy-safe public free events list with liveState (MF-061/065)", proxyAllowed: true },
  "events/openapi.json": { path: "events/openapi.json", domain: "events", methods: ["GET"], summary: "Events OpenAPI 3.1 specification", proxyAllowed: true },
  "events/podcasts": { path: "events/podcasts", domain: "events", methods: ["GET"], summary: "List published podcast shows (and caller-owned unpublished shows if authenticated)", proxyAllowed: true },
  "events/podcasts/detail": { path: "events/podcasts/detail", domain: "events", methods: ["GET"], summary: "Get podcast show metadata and ordered episodes", proxyAllowed: true },
  "events/podcasts/ingest": { path: "events/podcasts/ingest", domain: "events", methods: ["POST"], summary: "Owner queues or runs bounded SSRF-safe RSS ingest for a podcast show", proxyAllowed: true },
  "events/podcasts/upsert": { path: "events/podcasts/upsert", domain: "events", methods: ["POST"], summary: "Create or update a non-monetized podcast show (SSRF-validated feedUrl, ADR-012 enforced)", proxyAllowed: true },
  "events/rsvp": { path: "events/rsvp", domain: "events", methods: ["POST"], summary: "Capacity-safe RSVP or automatic WAITLIST (MF-062)", proxyAllowed: true },
  "events/sessions/delete": { path: "events/sessions/delete", domain: "events", methods: ["POST"], summary: "Delete an event_session (organizer-only)", proxyAllowed: true },
  "events/sessions/upsert": { path: "events/sessions/upsert", domain: "events", methods: ["POST"], summary: "Create or update a child event_session (organizer-only, ADR-012 free, cycle-checked)", proxyAllowed: true },
  "events/takedown": { path: "events/takedown", domain: "events", methods: ["POST"], summary: "File attribution correction/takedown request (MF-077)", proxyAllowed: true },
  "governance/budget": { path: "governance/budget", domain: "governance", methods: ["GET", "POST"], summary: "Read cohort budget watermark status (MF-178)", proxyAllowed: true },
  "governance/capabilities": { path: "governance/capabilities", domain: "governance", methods: ["GET"], summary: "Read caller's active DB-backed admin_capability grants and fresh MFA status (MF-123)", proxyAllowed: true },
  "governance/incidents": { path: "governance/incidents", domain: "governance", methods: ["GET"], summary: "List security/leak incidents (MF-149/174)", proxyAllowed: true },
  "governance/incidents/leak": { path: "governance/incidents/leak", domain: "governance", methods: ["POST"], summary: "Open leak incident and revoke affected preview tokens without auto-ban (MF-149/174)", proxyAllowed: true },
  "governance/incidents/resolve": { path: "governance/incidents/resolve", domain: "governance", methods: ["POST"], summary: "Resolve incident after human attribution review (MF-149/174)", proxyAllowed: true },
  "governance/moderation/appeal": { path: "governance/moderation/appeal", domain: "governance", methods: ["POST"], summary: "User appeal against moderation decision (MF-056)", proxyAllowed: true },
  "governance/moderation/appeal/decide": { path: "governance/moderation/appeal/decide", domain: "governance", methods: ["POST"], summary: "Independent appeal decision restoring authorized revision only (MF-056)", proxyAllowed: true },
  "governance/moderation/cases": { path: "governance/moderation/cases", domain: "governance", methods: ["GET"], summary: "List moderation hide actions and appeals (MF-056)", proxyAllowed: true },
  "governance/moderation/hide": { path: "governance/moderation/hide", domain: "governance", methods: ["POST"], summary: "Privileged temporary hide with reason and classifier separation (MF-056)", proxyAllowed: true },
  "governance/openapi.json": { path: "governance/openapi.json", domain: "governance", methods: ["GET"], summary: "Governance OpenAPI 3.1 specification", proxyAllowed: true },
  "governance/privacy/export/complete": { path: "governance/privacy/export/complete", domain: "governance", methods: ["POST"], summary: "Regenerate queued export against current sharing rights (MF-013)", proxyAllowed: true },
  "governance/privacy/requests": { path: "governance/privacy/requests", domain: "governance", methods: ["GET", "POST"], summary: "List own privacy requests & retention matrix", proxyAllowed: true },
  "governance/privacy/retention": { path: "governance/privacy/retention", domain: "governance", methods: ["POST"], summary: "7-day appeal hold or purge resolution (MF-176)", proxyAllowed: true },
  "governance/rate-limit/check": { path: "governance/rate-limit/check", domain: "governance", methods: ["POST"], summary: "Rolling-window API rate limit check returning 429 + Retry-After (MF-016)", proxyAllowed: true },
  "governance/release/approve": { path: "governance/release/approve", domain: "governance", methods: ["POST"], summary: "Record named release approval for exact build SHA (MF-182)", proxyAllowed: true },
  "governance/release/check": { path: "governance/release/check", domain: "governance", methods: ["GET"], summary: "Check if beta enrollment is open for exact build SHA (MF-182)", proxyAllowed: true },
  "governance/release/gate": { path: "governance/release/gate", domain: "governance", methods: ["POST"], summary: "Configure default-closed beta release gate (MF-182)", proxyAllowed: true },
  "governance/release/revoke": { path: "governance/release/revoke", domain: "governance", methods: ["POST"], summary: "Revoke release approval, closing gate immediately (MF-182)", proxyAllowed: true },
  "governance/transparency": { path: "governance/transparency", domain: "governance", methods: ["GET"], summary: "Public versioned transparency policies (MF-183)", proxyAllowed: true },
  "governance/whistleblower/lookup": { path: "governance/whistleblower/lookup", domain: "governance", methods: ["POST"], summary: "Anonymous receipt status check (MF-055)", proxyAllowed: true },
  "governance/whistleblower/queue": { path: "governance/whistleblower/queue", domain: "governance", methods: ["GET"], summary: "Conflict-filtered privileged whistleblower queue (MF-055/151)", proxyAllowed: true },
  "governance/whistleblower/report": { path: "governance/whistleblower/report", domain: "governance", methods: ["POST"], summary: "File independent confidential report with 16-digit receipt (MF-055/151/183)", proxyAllowed: true },
  "health/live": { path: "health/live", domain: "health", methods: ["GET"], summary: "Check whether the process is responding", proxyAllowed: false },
  "health/ready": { path: "health/ready", domain: "health", methods: ["GET"], summary: "Check whether the service is ready", proxyAllowed: false },
  "hiring/applications": { path: "hiring/applications", domain: "hiring", methods: ["GET"], summary: "List caller applications (owner or applicant; notes/contacts filtered)", proxyAllowed: true },
  "hiring/applications/consent": { path: "hiring/applications/consent", domain: "hiring", methods: ["POST"], summary: "Update or revoke per-application contact-sharing consent", proxyAllowed: true },
  "hiring/applications/decide": { path: "hiring/applications/decide", domain: "hiring", methods: ["POST"], summary: "Owner human decision with expectedVersion (MF-086/098)", proxyAllowed: true },
  "hiring/applications/submit": { path: "hiring/applications/submit", domain: "hiring", methods: ["POST"], summary: "Submit application with explicit contact consent (MF-083/096)", proxyAllowed: true },
  "hiring/applications/withdraw": { path: "hiring/applications/withdraw", domain: "hiring", methods: ["POST"], summary: "Applicant withdraws application (MF-085)", proxyAllowed: true },
  "hiring/availability": { path: "hiring/availability", domain: "hiring", methods: ["GET", "POST"], summary: "Read declared weekly interviewer availability windows", proxyAllowed: true },
  "hiring/delegates": { path: "hiring/delegates", domain: "hiring", methods: ["GET"], summary: "List project-scoped delegated hiring roles (REC-08/09)", proxyAllowed: true },
  "hiring/delegates/grant": { path: "hiring/delegates/grant", domain: "hiring", methods: ["POST"], summary: "Grant temporary COORDINATOR or INBOX_RESPONDER delegate access", proxyAllowed: true },
  "hiring/delegates/revoke": { path: "hiring/delegates/revoke", domain: "hiring", methods: ["POST"], summary: "Immediately revoke project delegate access", proxyAllowed: true },
  "hiring/interviews": { path: "hiring/interviews", domain: "hiring", methods: ["GET"], summary: "List interview rounds (MF-087)", proxyAllowed: true },
  "hiring/interviews/cancel": { path: "hiring/interviews/cancel", domain: "hiring", methods: ["POST"], summary: "Cancel scheduled interview round with immutable revision audit (MF-087/088)", proxyAllowed: true },
  "hiring/interviews/reschedule": { path: "hiring/interviews/reschedule", domain: "hiring", methods: ["POST"], summary: "Reschedule interview round with slot conflict check and revision audit (MF-087/088)", proxyAllowed: true },
  "hiring/interviews/revisions": { path: "hiring/interviews/revisions", domain: "hiring", methods: ["GET"], summary: "List immutable interview plan revisions (MF-087)", proxyAllowed: true },
  "hiring/interviews/schedule": { path: "hiring/interviews/schedule", domain: "hiring", methods: ["POST"], summary: "Schedule interview round with approved HTTPS meeting link (MF-088)", proxyAllowed: true },
  "hiring/messages": { path: "hiring/messages", domain: "hiring", methods: ["GET"], summary: "Keyset-paginated scoped inquiry messages with sent/delivered/read states (MF-097/REC-14)", proxyAllowed: true },
  "hiring/messages/read": { path: "hiring/messages/read", domain: "hiring", methods: ["POST"], summary: "Mark counterparty messages read in an authorized conversation", proxyAllowed: true },
  "hiring/messages/send": { path: "hiring/messages/send", domain: "hiring", methods: ["POST"], summary: "Send scoped inquiry message (MF-097)", proxyAllowed: true },
  "hiring/notifications": { path: "hiring/notifications", domain: "hiring", methods: ["GET"], summary: "Read notification preferences and inbox (MF-052/166)", proxyAllowed: true },
  "hiring/notifications/open": { path: "hiring/notifications/open", domain: "hiring", methods: ["GET"], summary: "Open and validate notification target link for authorized recipient (MF-052/166)", proxyAllowed: true },
  "hiring/notifications/preferences": { path: "hiring/notifications/preferences", domain: "hiring", methods: ["POST"], summary: "Update event notification preference (mandatory events locked)", proxyAllowed: true },
  "hiring/notifications/read": { path: "hiring/notifications/read", domain: "hiring", methods: ["POST"], summary: "Mark inbox notification read", proxyAllowed: true },
  "hiring/openapi.json": { path: "hiring/openapi.json", domain: "hiring", methods: ["GET"], summary: "Hiring OpenAPI specification", proxyAllowed: true },
  "hiring/plans": { path: "hiring/plans", domain: "hiring", methods: ["GET", "POST"], summary: "Read the current visible opening plan", proxyAllowed: true },
  "hiring/plans/agreement": { path: "hiring/plans/agreement", domain: "hiring", methods: ["GET"], summary: "Read the caller's application agreement and immutable history", proxyAllowed: true },
  "hiring/plans/migrate": { path: "hiring/plans/migrate", domain: "hiring", methods: ["POST"], summary: "Owner explicitly migrates an application plan with expectedRevision and notice", proxyAllowed: true },
  "hiring/qualifications": { path: "hiring/qualifications", domain: "hiring", methods: ["GET"], summary: "Own qualifications or assigned-case claims with fresh MFA", proxyAllowed: true },
  "hiring/qualifications/claim": { path: "hiring/qualifications/claim", domain: "hiring", methods: ["POST"], summary: "Create a self-reported identity, training or craft-assessment claim", proxyAllowed: true },
  "hiring/qualifications/review": { path: "hiring/qualifications/review", domain: "hiring", methods: ["POST"], summary: "Assigned independent officer verifies with source and expiry or revokes", proxyAllowed: true },
  "hiring/vault": { path: "hiring/vault", domain: "hiring", methods: ["GET"], summary: "List owner or granted Studio Vaults (zero candidate membership)", proxyAllowed: true },
  "hiring/vault/create": { path: "hiring/vault/create", domain: "hiring", methods: ["POST"], summary: "Idempotent owner-only MFA-gated Vault creation (MF-119/122)", proxyAllowed: true },
  "hiring/vault/grant": { path: "hiring/vault/grant", domain: "hiring", methods: ["POST"], summary: "Issue temporary non-candidate Vault grant (MF-037/121)", proxyAllowed: true },
  "hiring/vault/revoke": { path: "hiring/vault/revoke", domain: "hiring", methods: ["POST"], summary: "Immediately revoke temporary Vault grant (MF-037)", proxyAllowed: true },
  "marketplace/disputes": { path: "marketplace/disputes", domain: "marketplace", methods: ["POST"], summary: "File listing dispute (MF-112)", proxyAllowed: true },
  "marketplace/enquiries": { path: "marketplace/enquiries", domain: "marketplace", methods: ["GET", "POST"], summary: "List enquiries", proxyAllowed: true },
  "marketplace/enquiries/respond": { path: "marketplace/enquiries/respond", domain: "marketplace", methods: ["POST"], summary: "Owner accepts/rejects/closes enquiry (MF-109)", proxyAllowed: true },
  "marketplace/holds": { path: "marketplace/holds", domain: "marketplace", methods: ["POST"], summary: "Place concurrency-safe tentative hold (MF-106/107)", proxyAllowed: true },
  "marketplace/listings": { path: "marketplace/listings", domain: "marketplace", methods: ["GET", "POST"], summary: "List own or published listings", proxyAllowed: true },
  "marketplace/listings/transition": { path: "marketplace/listings/transition", domain: "marketplace", methods: ["POST"], summary: "Transition listing status / inventory state (MF-103/117)", proxyAllowed: true },
  "marketplace/openapi.json": { path: "marketplace/openapi.json", domain: "marketplace", methods: ["GET"], summary: "Marketplace OpenAPI 3.1 specification", proxyAllowed: true },
  "marketplace/search": { path: "marketplace/search", domain: "marketplace", methods: ["GET"], summary: "Privacy-safe public resource search (MF-104/113)", proxyAllowed: true },
  "media/delete": { path: "media/delete", domain: "media", methods: ["POST"], summary: "Delete an owned media item and reclaim upload quota", proxyAllowed: true },
  "media/detail": { path: "media/detail", domain: "media", methods: ["GET"], summary: "Get media metadata detail (owner or cleared media attached to a visible feed post or article)", proxyAllowed: true },
  "media/list": { path: "media/list", domain: "media", methods: ["GET"], summary: "List caller rich media library items (owner-only)", proxyAllowed: true },
  "media/metadata/update": { path: "media/metadata/update", domain: "media", methods: ["POST"], summary: "Update ALT text and focal point coordinates [-1, 1] on owned media", proxyAllowed: true },
  "media/openapi.json": { path: "media/openapi.json", domain: "media", methods: ["GET"], summary: "Media OpenAPI 3.1 specification", proxyAllowed: true },
  "media/preview": { path: "media/preview", domain: "media", methods: ["GET"], summary: "Fetch metadata-stripped PNG preview exclusively when CLEARED (quarantine boundary)", proxyAllowed: true },
  "media/uploads/abort": { path: "media/uploads/abort", domain: "media", methods: ["POST"], summary: "Abort an open upload session and discard buffered chunks", proxyAllowed: true },
  "media/uploads/assemble": { path: "media/uploads/assemble", domain: "media", methods: ["POST"], summary: "Assemble verified chunks into quarantine and queue rich media processing", proxyAllowed: true },
  "media/uploads/chunk": { path: "media/uploads/chunk", domain: "media", methods: ["POST"], summary: "Upload a single chunk with SHA-256 verification (supports JSON base64 up to 6 MiB or binary application/octet-stream up to 4.5 MiB)", proxyAllowed: true },
  "media/uploads/init": { path: "media/uploads/init", domain: "media", methods: ["POST"], summary: "Initialize a resumable chunked upload session (rejects HEIC/HEIF/AVIF per ADR-020)", proxyAllowed: true },
  "media/uploads/status": { path: "media/uploads/status", domain: "media", methods: ["GET"], summary: "Inspect resumable upload session state, uploaded chunks, and missing chunk indices (owner-only)", proxyAllowed: true },
  "moderation/classify": { path: "moderation/classify", domain: "moderation", methods: ["POST"], summary: "Run deterministic local moderation classifier heuristics (zero external AI calls)", proxyAllowed: true },
  "moderation/compliance/jobs": { path: "moderation/compliance/jobs", domain: "moderation", methods: ["GET"], summary: "List caller or governance compliance export jobs", proxyAllowed: true },
  "moderation/compliance/jobs/create": { path: "moderation/compliance/jobs/create", domain: "moderation", methods: ["POST"], summary: "Queue a compliance export job (audit_csv/moderation_report require Gov+MFA)", proxyAllowed: true },
  "moderation/compliance/jobs/download": { path: "moderation/compliance/jobs/download", domain: "moderation", methods: ["GET"], summary: "Download a READY compliance export artifact with sanitized Content-Disposition", proxyAllowed: true },
  "moderation/domain-blocks": { path: "moderation/domain-blocks", domain: "moderation", methods: ["GET"], summary: "List domain blocks (obfuscated without private_comment unless Gov+MFA)", proxyAllowed: true },
  "moderation/domain-blocks/delete": { path: "moderation/domain-blocks/delete", domain: "moderation", methods: ["POST"], summary: "Delete a domain block (Gov+MFA required)", proxyAllowed: true },
  "moderation/domain-blocks/export.csv": { path: "moderation/domain-blocks/export.csv", domain: "moderation", methods: ["GET"], summary: "Export domain blocks as formula-injection-safe RFC 4180 CSV (Gov+MFA required)", proxyAllowed: true },
  "moderation/domain-blocks/import.csv": { path: "moderation/domain-blocks/import.csv", domain: "moderation", methods: ["POST"], summary: "Import domain blocks from RFC 4180 CSV (Gov+MFA required)", proxyAllowed: true },
  "moderation/domain-blocks/upsert": { path: "moderation/domain-blocks/upsert", domain: "moderation", methods: ["POST"], summary: "Create or update a domain block (Gov+MFA required)", proxyAllowed: true },
  "moderation/email/unsubscribe": { path: "moderation/email/unsubscribe", domain: "moderation", methods: ["POST"], summary: "RFC 8058 one-click email unsubscribe (application/x-www-form-urlencoded List-Unsubscribe=One-Click or JSON)", proxyAllowed: true },
  "moderation/filters": { path: "moderation/filters", domain: "moderation", methods: ["GET"], summary: "List caller CustomFilter v2 rules with keywords and statusIds", proxyAllowed: true },
  "moderation/filters/delete": { path: "moderation/filters/delete", domain: "moderation", methods: ["POST"], summary: "Delete an owned CustomFilter v2 rule", proxyAllowed: true },
  "moderation/filters/upsert": { path: "moderation/filters/upsert", domain: "moderation", methods: ["POST"], summary: "Create or update a CustomFilter v2 rule (warn/blur/hide, 5 contexts, keywords + wholeWord, statusIds, expiry)", proxyAllowed: true },
  "moderation/flags": { path: "moderation/flags", domain: "moderation", methods: ["GET"], summary: "List caller content flags or full flagging queue for Gov+MFA operators", proxyAllowed: true },
  "moderation/flags/create": { path: "moderation/flags/create", domain: "moderation", methods: ["POST"], summary: "Submit a content or profile flag with local classifier pre-label", proxyAllowed: true },
  "moderation/flags/decide": { path: "moderation/flags/decide", domain: "moderation", methods: ["POST"], summary: "Decide a content flag (Gov+MFA required)", proxyAllowed: true },
  "moderation/labelers": { path: "moderation/labelers", domain: "moderation", methods: ["GET"], summary: "List available local labeler catalog and caller subscriptions (max 20)", proxyAllowed: true },
  "moderation/labelers/subscribe": { path: "moderation/labelers/subscribe", domain: "moderation", methods: ["POST"], summary: "Subscribe to a labeler by slug or labelerId (enforces max 20 limit)", proxyAllowed: true },
  "moderation/labelers/unsubscribe": { path: "moderation/labelers/unsubscribe", domain: "moderation", methods: ["POST"], summary: "Unsubscribe from a labeler by slug or labelerId", proxyAllowed: true },
  "moderation/metrics": { path: "moderation/metrics", domain: "moderation", methods: ["GET"], summary: "Public Prometheus text exposition metrics (text/plain; version=0.0.4; charset=utf-8)", proxyAllowed: true },
  "moderation/mod-lists": { path: "moderation/mod-lists", domain: "moderation", methods: ["GET"], summary: "List caller moderation lists (mute, block, curate) with resolved member handles", proxyAllowed: true },
  "moderation/mod-lists/delete": { path: "moderation/mod-lists/delete", domain: "moderation", methods: ["POST"], summary: "Delete an owned moderation list", proxyAllowed: true },
  "moderation/mod-lists/upsert": { path: "moderation/mod-lists/upsert", domain: "moderation", methods: ["POST"], summary: "Create or update an owned moderation list accepting @handle or UUID members", proxyAllowed: true },
  "moderation/notifications/deliver": { path: "moderation/notifications/deliver", domain: "moderation", methods: ["POST"], summary: "Deliver a policy-evaluated notification (enforces safety_block, mod_list, and 6-axis policy)", proxyAllowed: true },
  "moderation/notifications/inbox": { path: "moderation/notifications/inbox", domain: "moderation", methods: ["GET"], summary: "List caller notifications inbox across hiring, social, moderation, and system events", proxyAllowed: true },
  "moderation/notifications/policy": { path: "moderation/notifications/policy", domain: "moderation", methods: ["GET", "POST"], summary: "Read caller NotificationPolicy v2 (6 axes)", proxyAllowed: true },
  "moderation/notifications/read": { path: "moderation/notifications/read", domain: "moderation", methods: ["POST"], summary: "Mark one or all inbox notifications as read", proxyAllowed: true },
  "moderation/notifications/requests": { path: "moderation/notifications/requests", domain: "moderation", methods: ["GET"], summary: "List filtered notification requests buffered by NotificationPolicy v2", proxyAllowed: true },
  "moderation/notifications/requests/accept": { path: "moderation/notifications/requests/accept", domain: "moderation", methods: ["POST"], summary: "Accept a buffered notification request and flush items into notification_inbox", proxyAllowed: true },
  "moderation/notifications/requests/dismiss": { path: "moderation/notifications/requests/dismiss", domain: "moderation", methods: ["POST"], summary: "Dismiss a buffered notification request", proxyAllowed: true },
  "moderation/openapi.json": { path: "moderation/openapi.json", domain: "moderation", methods: ["GET"], summary: "Moderation OpenAPI 3.1 specification", proxyAllowed: true },
  "moderation/push/subscribe": { path: "moderation/push/subscribe", domain: "moderation", methods: ["POST"], summary: "Register an SSRF-checked Web Push subscription and issue an RFC 8058 unsubscribe token", proxyAllowed: true },
  "moderation/push/subscriptions": { path: "moderation/push/subscriptions", domain: "moderation", methods: ["GET"], summary: "List caller Web Push subscriptions and runtime VAPID public key", proxyAllowed: true },
  "moderation/push/test": { path: "moderation/push/test", domain: "moderation", methods: ["POST"], summary: "Queue a test Web Push delivery for an enabled owned subscription", proxyAllowed: true },
  "moderation/push/unsubscribe": { path: "moderation/push/unsubscribe", domain: "moderation", methods: ["POST"], summary: "Unsubscribe Web Push via RFC 8058 List-Unsubscribe=One-Click token or authenticated subscriptionId", proxyAllowed: true },
  "moderation/retention": { path: "moderation/retention", domain: "moderation", methods: ["GET"], summary: "List data retention policies (Gov+MFA required)", proxyAllowed: true },
  "moderation/retention/upsert": { path: "moderation/retention/upsert", domain: "moderation", methods: ["POST"], summary: "Create or update a data retention policy (Gov+MFA required)", proxyAllowed: true },
  "moderation/thread-mutes": { path: "moderation/thread-mutes", domain: "moderation", methods: ["GET"], summary: "List caller muted thread roots", proxyAllowed: true },
  "moderation/thread-mutes/toggle": { path: "moderation/thread-mutes/toggle", domain: "moderation", methods: ["POST"], summary: "Mute or unmute a conversation thread root", proxyAllowed: true },
  "moderation/warnings": { path: "moderation/warnings", domain: "moderation", methods: ["GET"], summary: "List reversible account warnings (own warnings or all for Gov+MFA)", proxyAllowed: true },
  "moderation/warnings/appeal": { path: "moderation/warnings/appeal", domain: "moderation", methods: ["POST"], summary: "Subject appeals an active account warning", proxyAllowed: true },
  "moderation/warnings/appeal/decide": { path: "moderation/warnings/appeal/decide", domain: "moderation", methods: ["POST"], summary: "Decide an account warning appeal (independent Gov+MFA reviewer required)", proxyAllowed: true },
  "moderation/warnings/issue": { path: "moderation/warnings/issue", domain: "moderation", methods: ["POST"], summary: "Issue a reversible ADR-018 account warning by @handle or UUID (Gov+MFA required)", proxyAllowed: true },
  "moderation/webhooks": { path: "moderation/webhooks", domain: "moderation", methods: ["GET"], summary: "List caller outbound webhooks and recent deliveries", proxyAllowed: true },
  "moderation/webhooks/delete": { path: "moderation/webhooks/delete", domain: "moderation", methods: ["POST"], summary: "Delete an owned outbound webhook", proxyAllowed: true },
  "moderation/webhooks/test": { path: "moderation/webhooks/test", domain: "moderation", methods: ["POST"], summary: "Queue a signed test delivery for an owned outbound webhook (SSRF-enforced)", proxyAllowed: true },
  "moderation/webhooks/upsert": { path: "moderation/webhooks/upsert", domain: "moderation", methods: ["POST"], summary: "Create or update an SSRF-checked HMAC outbound webhook", proxyAllowed: true },
  "moderation/worker/dlq": { path: "moderation/worker/dlq", domain: "moderation", methods: ["GET"], summary: "List unified worker dead-letter queue entries across lanes and source tables (Gov+MFA required)", proxyAllowed: true },
  "moderation/worker/dlq/discard": { path: "moderation/worker/dlq/discard", domain: "moderation", methods: ["POST"], summary: "Discard a DEAD worker DLQ entry with operator audit reason (Gov+MFA required)", proxyAllowed: true },
  "moderation/worker/dlq/replay": { path: "moderation/worker/dlq/replay", domain: "moderation", methods: ["POST"], summary: "Replay a DEAD worker DLQ entry back to its claimable source table or worker queue (Gov+MFA required)", proxyAllowed: true },
  "moderation/worker/health": { path: "moderation/worker/health", domain: "moderation", methods: ["GET"], summary: "Read unified worker heartbeat, queue, outbox, and DLQ health summary (Gov+MFA required)", proxyAllowed: true },
  "opportunities/admin/review": { path: "opportunities/admin/review", domain: "opportunities", methods: ["POST"], summary: "Scoped reviewer verifies or returns project/task review item (MF-034/DEF-004)", proxyAllowed: true },
  "opportunities/assessments/appeal": { path: "opportunities/assessments/appeal", domain: "opportunities", methods: ["POST"], summary: "Submit assessment evaluation appeal (MF-089/DEF-013)", proxyAllowed: true },
  "opportunities/assessments/appeal/decide": { path: "opportunities/assessments/appeal/decide", domain: "opportunities", methods: ["POST"], summary: "Independent reviewer decides an assessment evaluation appeal (MF-089 / B-12)", proxyAllowed: true },
  "opportunities/assessments/attempt": { path: "opportunities/assessments/attempt", domain: "opportunities", methods: ["POST"], summary: "Submit candidate assessment attempt into immutable ledger (MF-089)", proxyAllowed: true },
  "opportunities/assessments/evaluate": { path: "opportunities/assessments/evaluate", domain: "opportunities", methods: ["POST"], summary: "Evaluate assessment attempt with rubric bounds (MF-089)", proxyAllowed: true },
  "opportunities/assessments/room-invite": { path: "opportunities/assessments/room-invite", domain: "opportunities", methods: ["POST"], summary: "Issue time-bound separate assessment room invite (MF-150)", proxyAllowed: true },
  "opportunities/assessments/room-open": { path: "opportunities/assessments/room-open", domain: "opportunities", methods: ["POST"], summary: "Open separate assessment room session using invite token (MF-150)", proxyAllowed: true },
  "opportunities/assessments/tasks": { path: "opportunities/assessments/tasks", domain: "opportunities", methods: ["GET", "POST"], summary: "List owner assessment tasks & room invites (MF-089/150)", proxyAllowed: true },
  "opportunities/assessments/watermark": { path: "opportunities/assessments/watermark", domain: "opportunities", methods: ["POST"], summary: "Render distinct sharp PNG watermark preview per evaluator (MF-090)", proxyAllowed: true },
  "opportunities/create": { path: "opportunities/create", domain: "opportunities", methods: ["POST"], summary: "Create draft role call with structured pay/unpaid bounds (MF-081/082)", proxyAllowed: true },
  "opportunities/detail": { path: "opportunities/detail", domain: "opportunities", methods: ["GET"], summary: "Read published or authorized opportunity detail (MF-080)", proxyAllowed: true },
  "opportunities/drafts": { path: "opportunities/drafts", domain: "opportunities", methods: ["GET", "POST"], summary: "List the caller's persisted application drafts with version", proxyAllowed: true },
  "opportunities/drafts/submit": { path: "opportunities/drafts/submit", domain: "opportunities", methods: ["POST"], summary: "Submit a persisted application draft with version check (MF-083)", proxyAllowed: true },
  "opportunities/list": { path: "opportunities/list", domain: "opportunities", methods: ["GET"], summary: "List owner role calls (MF-080)", proxyAllowed: true },
  "opportunities/openapi.json": { path: "opportunities/openapi.json", domain: "opportunities", methods: ["GET"], summary: "Download B05 OpenAPI 3.1 JSON", proxyAllowed: true },
  "opportunities/projects": { path: "opportunities/projects", domain: "opportunities", methods: ["GET", "POST"], summary: "List owner projects and series episodes (MF-079/120)", proxyAllowed: true },
  "opportunities/projects/episodes": { path: "opportunities/projects/episodes", domain: "opportunities", methods: ["POST"], summary: "Add episode strictly to series projects (MF-120)", proxyAllowed: true },
  "opportunities/search": { path: "opportunities/search", domain: "opportunities", methods: ["GET"], summary: "Permission-filtered multilingual FTS search with HMAC keyset cursor (MF-156/157/158)", proxyAllowed: true },
  "opportunities/transition": { path: "opportunities/transition", domain: "opportunities", methods: ["POST"], summary: "Transition DRAFT/REVIEW/PUBLISHED/PAUSED/CLOSED with version guard (MF-079/080)", proxyAllowed: true },
  "pilot/cohorts": { path: "pilot/cohorts", domain: "pilot", methods: ["POST"], summary: "Create a pilot cohort with observation window", proxyAllowed: true },
  "pilot/cohorts/enroll": { path: "pilot/cohorts/enroll", domain: "pilot", methods: ["POST"], summary: "Enroll only after the cohort build passes the current release/leak/recovery/budget checks; stopped enrollment returns 403 without changing the cohort. Synthetic rows remain excluded from live counts.", proxyAllowed: true },
  "pilot/cohorts/freeze": { path: "pilot/cohorts/freeze", domain: "pilot", methods: ["POST"], summary: "Freeze participating production list before measurement", proxyAllowed: true },
  "pilot/cohorts/reversal": { path: "pilot/cohorts/reversal", domain: "pilot", methods: ["POST"], summary: "Record append-only adjudication reversal without deleting unsuccessful teams", proxyAllowed: true },
  "pilot/cohorts/score": { path: "pilot/cohorts/score", domain: "pilot", methods: ["POST"], summary: "Compute versioned T14 distinct-production 60% KPI snapshot", proxyAllowed: true },
  "pilot/costs": { path: "pilot/costs", domain: "pilot", methods: ["POST"], summary: "Record actual monthly cost entry vs ₹0 target", proxyAllowed: true },
  "pilot/kill-switch": { path: "pilot/kill-switch", domain: "pilot", methods: ["GET"], summary: "Evaluate auto-stop kill-switch (leakage, proof, recovery, budget)", proxyAllowed: true },
  "pilot/openapi.json": { path: "pilot/openapi.json", domain: "pilot", methods: ["GET"], summary: "Pilot OpenAPI 3.1 specification", proxyAllowed: true },
  "pilot/overview": { path: "pilot/overview", domain: "pilot", methods: ["GET"], summary: "Read pilot cohorts, T14 snapshots, cost ledger, and recovery receipts", proxyAllowed: true },
  "pilot/recovery-checks": { path: "pilot/recovery-checks", domain: "pilot", methods: ["POST"], summary: "Record verified backup/restore drill receipt", proxyAllowed: true },
  "prodops/attendance": { path: "prodops/attendance", domain: "prodops", methods: ["GET", "POST"], summary: "List consent-first attendance check-ins, zero biometrics (MF-146)", proxyAllowed: true },
  "prodops/autosave": { path: "prodops/autosave", domain: "prodops", methods: ["GET", "POST"], summary: "Load autosave draft content and version together (MF-138 / R05)", proxyAllowed: true },
  "prodops/baseline": { path: "prodops/baseline", domain: "prodops", methods: ["GET", "POST"], summary: "List production lock baselines for project (MF-135)", proxyAllowed: true },
  "prodops/budgets": { path: "prodops/budgets", domain: "prodops", methods: ["GET", "POST"], summary: "List non-transactional budget lines for project (MF-141)", proxyAllowed: true },
  "prodops/doc-approvals": { path: "prodops/doc-approvals", domain: "prodops", methods: ["GET", "POST"], summary: "List document change approval requests for project (MF-134)", proxyAllowed: true },
  "prodops/doc-approvals/decide": { path: "prodops/doc-approvals/decide", domain: "prodops", methods: ["POST"], summary: "Approve or reject document version change request, zero self-approval (MF-134)", proxyAllowed: true },
  "prodops/epk": { path: "prodops/epk", domain: "prodops", methods: ["GET"], summary: "Export EPK evidence pack (MF-144)", proxyAllowed: true },
  "prodops/expenses": { path: "prodops/expenses", domain: "prodops", methods: ["GET", "POST"], summary: "List expense claims for project, zero payout (MF-141/142/154)", proxyAllowed: true },
  "prodops/expenses/approve": { path: "prodops/expenses/approve", domain: "prodops", methods: ["POST"], summary: "Two-person expense approval, zero payout (MF-142)", proxyAllowed: true },
  "prodops/expenses/receipt": { path: "prodops/expenses/receipt", domain: "prodops", methods: ["POST"], summary: "Upload real PNG/JPEG/WebP/PDF receipt bill into encrypted Vault storage with SHA-256", proxyAllowed: true },
  "prodops/expenses/receipt/view": { path: "prodops/expenses/receipt/view", domain: "prodops", methods: ["POST"], summary: "Admin/owner-only watermarked receipt viewer stamped with claimant @handle + timestamp + NO PAYOUT", proxyAllowed: true },
  "prodops/graph": { path: "prodops/graph", domain: "prodops", methods: ["GET"], summary: "Read activity timeline & graph payload (MF-139/145)", proxyAllowed: true },
  "prodops/lookbook": { path: "prodops/lookbook", domain: "prodops", methods: ["GET", "POST"], summary: "List visual lookbook embeds for project (MF-152)", proxyAllowed: true },
  "prodops/openapi.json": { path: "prodops/openapi.json", domain: "prodops", methods: ["GET"], summary: "Prodops OpenAPI 3.1 specification", proxyAllowed: true },
  "profile/availability": { path: "profile/availability", domain: "profile", methods: ["POST"], summary: "Save city, work mode and timezone availability (MF-024)", proxyAllowed: true },
  "profile/badge": { path: "profile/badge", domain: "profile", methods: ["POST"], summary: "Badge issuance requires privileged review (MF-028)", proxyAllowed: true },
  "profile/badge/review": { path: "profile/badge/review", domain: "profile", methods: ["POST"], summary: "Assigned reviewer issues or withdraws a scoped claim", proxyAllowed: true },
  "profile/block": { path: "profile/block", domain: "profile", methods: ["POST"], summary: "Block discovery and contact reveals (MF-038)", proxyAllowed: true },
  "profile/crafts/details": { path: "profile/crafts/details", domain: "profile", methods: ["GET", "POST"], summary: "Read owner-only per-craft structured details across all personas (MF-019/022)", proxyAllowed: true },
  "profile/create": { path: "profile/create", domain: "profile", methods: ["POST"], summary: "Save a profile. Only HTTP(S) links without embedded credentials are supported.", proxyAllowed: true },
  "profile/credential": { path: "profile/credential", domain: "profile", methods: ["POST"], summary: "Record a self-reported credential (MF-025)", proxyAllowed: true },
  "profile/handles/rename": { path: "profile/handles/rename", domain: "profile", methods: ["POST"], summary: "Rename canonical handle after cooldown period and retire previous alias (MF-008)", proxyAllowed: true },
  "profile/handles/reserve": { path: "profile/handles/reserve", domain: "profile", methods: ["POST"], summary: "Reserve unique canonical handle (MF-008)", proxyAllowed: true },
  "profile/help/case": { path: "profile/help/case", domain: "profile", methods: ["POST"], summary: "Open sanitized contextual help support case (MF-012)", proxyAllowed: true },
  "profile/me": { path: "profile/me", domain: "profile", methods: ["GET"], summary: "Read owner-only profile and portfolio.", proxyAllowed: true },
  "profile/onboarding/resume": { path: "profile/onboarding/resume", domain: "profile", methods: ["GET"], summary: "Resume saved onboarding choices.", proxyAllowed: true },
  "profile/onboarding/step": { path: "profile/onboarding/step", domain: "profile", methods: ["POST"], summary: "Save onboarding wizard step without granting staff capabilities (MF-011)", proxyAllowed: true },
  "profile/openapi.json": { path: "profile/openapi.json", domain: "profile", methods: ["GET"], summary: "Download B04 OpenAPI 3.1 JSON (import into Postman or Swagger Editor)", proxyAllowed: true },
  "profile/portfolio": { path: "profile/portfolio", domain: "profile", methods: ["POST"], summary: "Submit portfolio metadata and optional png (base64, 40 KiB maximum, rights required). Private until independent scan and presentation approval.", proxyAllowed: true },
  "profile/portfolio/reel": { path: "profile/portfolio/reel", domain: "profile", methods: ["POST"], summary: "B04 portfolio/reel", proxyAllowed: true },
  "profile/portfolio/review": { path: "profile/portfolio/review", domain: "profile", methods: ["POST"], summary: "B04 portfolio/review", proxyAllowed: true },
  "profile/public": { path: "profile/public", domain: "profile", methods: ["GET"], summary: "Fetch public profile projection (private/legal fields omitted, MF-020/021)", proxyAllowed: true },
  "profile/safety/report": { path: "profile/safety/report", domain: "profile", methods: ["POST"], summary: "File safety report even when blocked (MF-038)", proxyAllowed: true },
  "profile/skills": { path: "profile/skills", domain: "profile", methods: ["POST"], summary: "Save stable craft IDs and normalized languages (MF-022)", proxyAllowed: true },
  "profile/taxonomy": { path: "profile/taxonomy", domain: "profile", methods: ["GET"], summary: "List all 11 film departments, 55 roles, localized labels (en/te/hi), aliases, and per-department attribute schemas (MF-022/040)", proxyAllowed: true },
  "profile/taxonomy/admin": { path: "profile/taxonomy/admin", domain: "profile", methods: ["POST"], summary: "B04 taxonomy/admin", proxyAllowed: true },
  "realtime/health": { path: "realtime/health", domain: "realtime", methods: ["GET"], summary: "Realtime gateway liveness, sequence watermark, active connections, and PG LISTEN status", proxyAllowed: false },
  "realtime/stream": { path: "realtime/stream", domain: "realtime", methods: ["GET"], summary: "Server-Sent Events (SSE) realtime stream with Last-Event-ID / deadQueue resume and CSWSH Origin guard", proxyAllowed: false },
  "realtime/ticket": { path: "realtime/ticket", domain: "realtime", methods: ["POST"], summary: "Issue a single-use 30s connection ticket bound to request Origin and active session", proxyAllowed: false },
  "realtime/ws": { path: "realtime/ws", domain: "realtime", methods: ["GET"], summary: "RFC 6455 WebSocket upgrade endpoint with single-use ticket/cookie auth, CSWSH Origin guard, and deadQueue resume", proxyAllowed: false },
  "sandbox/adr012/escrow/hold": { path: "sandbox/adr012/escrow/hold", domain: "sandbox", methods: ["POST"], summary: "Create mock ADR-012 escrow hold", proxyAllowed: true },
  "sandbox/adr012/escrow/transition": { path: "sandbox/adr012/escrow/transition", domain: "sandbox", methods: ["POST"], summary: "Release or refund mock ADR-012 escrow hold", proxyAllowed: true },
  "sandbox/adr012/investments/create": { path: "sandbox/adr012/investments/create", domain: "sandbox", methods: ["POST"], summary: "Create mock ADR-012 recoupment waterfall", proxyAllowed: true },
  "sandbox/adr012/invoices/create": { path: "sandbox/adr012/invoices/create", domain: "sandbox", methods: ["POST"], summary: "Create mock ADR-012 GST invoice", proxyAllowed: true },
  "sandbox/adr012/invoices/pay": { path: "sandbox/adr012/invoices/pay", domain: "sandbox", methods: ["POST"], summary: "Mark mock ADR-012 invoice paid", proxyAllowed: true },
  "sandbox/adr012/sponsors/create": { path: "sandbox/adr012/sponsors/create", domain: "sandbox", methods: ["POST"], summary: "Create mock ADR-012 sponsor campaign", proxyAllowed: true },
  "sandbox/adr012/tickets/purchase": { path: "sandbox/adr012/tickets/purchase", domain: "sandbox", methods: ["POST"], summary: "Create mock ADR-012 ticket order", proxyAllowed: true },
  "sandbox/adr012/tickets/refund": { path: "sandbox/adr012/tickets/refund", domain: "sandbox", methods: ["POST"], summary: "Refund mock ADR-012 ticket order", proxyAllowed: true },
  "sandbox/adr019/attendance/checkin": { path: "sandbox/adr019/attendance/checkin", domain: "sandbox", methods: ["POST"], summary: "Record mock ADR-019 check-in or check-out", proxyAllowed: true },
  "sandbox/adr019/attendance/issue": { path: "sandbox/adr019/attendance/issue", domain: "sandbox", methods: ["POST"], summary: "Issue mock ADR-019 QR or opt-in mock biometric check-in", proxyAllowed: true },
  "sandbox/adr020/videos/create": { path: "sandbox/adr020/videos/create", domain: "sandbox", methods: ["POST"], summary: "Queue mock ADR-020 bounded video preview", proxyAllowed: true },
  "sandbox/adr020/videos/transcode": { path: "sandbox/adr020/videos/transcode", domain: "sandbox", methods: ["POST"], summary: "Advance mock ADR-020 HLS transcode job", proxyAllowed: true },
  "sandbox/catalog/ingest": { path: "sandbox/catalog/ingest", domain: "sandbox", methods: ["POST"], summary: "Ingest mock licensed catalog item", proxyAllowed: true },
  "sandbox/catalog/takedown": { path: "sandbox/catalog/takedown", domain: "sandbox", methods: ["POST"], summary: "Mark mock catalog item taken down", proxyAllowed: true },
  "sandbox/federation/activity/publish": { path: "sandbox/federation/activity/publish", domain: "sandbox", methods: ["POST"], summary: "Publish simulated ActivityPub object", proxyAllowed: true },
  "sandbox/federation/activity/withdraw": { path: "sandbox/federation/activity/withdraw", domain: "sandbox", methods: ["POST"], summary: "Withdraw simulated ActivityPub object as R06 Tombstone", proxyAllowed: true },
  "sandbox/federation/fasp/register": { path: "sandbox/federation/fasp/register", domain: "sandbox", methods: ["POST"], summary: "Register simulated FASP provider", proxyAllowed: true },
  "sandbox/openapi.json": { path: "sandbox/openapi.json", domain: "sandbox", methods: ["GET"], summary: "Sandbox OpenAPI 3.1 contract", proxyAllowed: true },
  "sandbox/overview": { path: "sandbox/overview", domain: "sandbox", methods: ["GET"], summary: "List all sandbox gated-feature state for the signed-in account", proxyAllowed: true },
  "sandbox/pilot/config": { path: "sandbox/pilot/config", domain: "sandbox", methods: ["POST"], summary: "Update sandbox B09 pilot enrollment toggle", proxyAllowed: true },
  "sandbox/pilot/requests/create": { path: "sandbox/pilot/requests/create", domain: "sandbox", methods: ["POST"], summary: "Create synthetic B09 pilot request", proxyAllowed: true },
  "sandbox/pilot/requests/decide": { path: "sandbox/pilot/requests/decide", domain: "sandbox", methods: ["POST"], summary: "Decide synthetic B09 pilot request", proxyAllowed: true },
  "superset/abac/evaluate": { path: "superset/abac/evaluate", domain: "superset", methods: ["POST"], summary: "Evaluate clean-room ABAC JSONB policies (MF-036)", proxyAllowed: true },
  "superset/abac/policies": { path: "superset/abac/policies", domain: "superset", methods: ["GET", "POST"], summary: "List ABAC policies and resource assignments (attribute-masked for non-system callers)", proxyAllowed: true },
  "superset/abac/policies/assign": { path: "superset/abac/policies/assign", domain: "superset", methods: ["POST"], summary: "Assign an ABAC policy to a scoped resource or set parent imports", proxyAllowed: true },
  "superset/abac/policies/delete": { path: "superset/abac/policies/delete", domain: "superset", methods: ["POST"], summary: "Delete an unassigned ABAC policy", proxyAllowed: true },
  "superset/abac/policies/simulate": { path: "superset/abac/policies/simulate", domain: "superset", methods: ["POST"], summary: "Simulate ABAC policy evaluation with bounded imports and attribute masking", proxyAllowed: true },
  "superset/abac/policies/unassign": { path: "superset/abac/policies/unassign", domain: "superset", methods: ["POST"], summary: "Unassign an ABAC policy from a scoped resource", proxyAllowed: true },
  "superset/accounts/lookup": { path: "superset/accounts/lookup", domain: "superset", methods: ["GET"], summary: "Look up active non-blocked creator handles for UI pickers", proxyAllowed: true },
  "superset/age-assurance": { path: "superset/age-assurance", domain: "superset", methods: ["GET", "POST"], summary: "Get server-authoritative age assurance state and region policy", proxyAllowed: true },
  "superset/age-assurance/override": { path: "superset/age-assurance/override", domain: "superset", methods: ["POST"], summary: "Record reviewer age assurance override (governance + MFA, no biometrics)", proxyAllowed: true },
  "superset/age-assurance/regions": { path: "superset/age-assurance/regions", domain: "superset", methods: ["GET", "POST"], summary: "List age assurance region policy configurations", proxyAllowed: true },
  "superset/articles": { path: "superset/articles", domain: "superset", methods: ["GET", "POST"], summary: "List published articles with safe Markdown HTML", proxyAllowed: true },
  "superset/channels": { path: "superset/channels", domain: "superset", methods: ["GET", "POST"], summary: "List accessible workspace channels", proxyAllowed: true },
  "superset/channels/burn": { path: "superset/channels/burn", domain: "superset", methods: ["POST"], summary: "Burn ephemeral post with immutable audit", proxyAllowed: true },
  "superset/channels/posts": { path: "superset/channels/posts", domain: "superset", methods: ["POST"], summary: "Post message or burn-on-read ephemeral post", proxyAllowed: true },
  "superset/cidr/rules": { path: "superset/cidr/rules", domain: "superset", methods: ["GET", "POST"], summary: "List CIDR IP access rules (governance)", proxyAllowed: true },
  "superset/cidr/rules/delete": { path: "superset/cidr/rules/delete", domain: "superset", methods: ["POST"], summary: "Delete a CIDR IP access rule (governance + MFA)", proxyAllowed: true },
  "superset/decisions/actions/search": { path: "superset/decisions/actions/search", domain: "superset", methods: ["POST"], summary: "Non-authoritative render-time ABAC decision query (DENY-wins)", proxyAllowed: true },
  "superset/federation/gates": { path: "superset/federation/gates", domain: "superset", methods: ["GET"], summary: "Read federation/FASP gates (locked OFF)", proxyAllowed: true },
  "superset/filters": { path: "superset/filters", domain: "superset", methods: ["GET", "POST"], summary: "List caller CustomFilters", proxyAllowed: true },
  "superset/future-ports/probe": { path: "superset/future-ports/probe", domain: "superset", methods: ["POST"], summary: "Verify non-executable ADR-012 placeholder throws 403", proxyAllowed: true },
  "superset/groups": { path: "superset/groups", domain: "superset", methods: ["GET", "POST"], summary: "List user groups and memberships", proxyAllowed: true },
  "superset/groups/delete": { path: "superset/groups/delete", domain: "superset", methods: ["POST"], summary: "Delete an owner-scoped user group", proxyAllowed: true },
  "superset/groups/members": { path: "superset/groups/members", domain: "superset", methods: ["POST"], summary: "Add or remove a user group member", proxyAllowed: true },
  "superset/guests": { path: "superset/guests", domain: "superset", methods: ["GET"], summary: "List scoped guest grants issued or received by caller", proxyAllowed: true },
  "superset/guests/grant": { path: "superset/guests/grant", domain: "superset", methods: ["POST"], summary: "Issue a time-bounded (1-30 days) scoped guest grant", proxyAllowed: true },
  "superset/guests/revoke": { path: "superset/guests/revoke", domain: "superset", methods: ["POST"], summary: "Revoke a scoped guest grant", proxyAllowed: true },
  "superset/guests/verify-access": { path: "superset/guests/verify-access", domain: "superset", methods: ["POST"], summary: "Verify active scoped guest access (403 on expired/revoked)", proxyAllowed: true },
  "superset/links": { path: "superset/links", domain: "superset", methods: ["GET"], summary: "List caller rel=me verified links and verification status", proxyAllowed: true },
  "superset/links/revoke": { path: "superset/links/revoke", domain: "superset", methods: ["POST"], summary: "Revoke a rel=me verified link", proxyAllowed: true },
  "superset/links/verify": { path: "superset/links/verify", domain: "superset", methods: ["POST"], summary: "Queue SSRF-safe rel=me verified link", proxyAllowed: true },
  "superset/metrics": { path: "superset/metrics", domain: "superset", methods: ["GET"], summary: "Prometheus text exposition metrics", proxyAllowed: true },
  "superset/oauth/pkce/authorize": { path: "superset/oauth/pkce/authorize", domain: "superset", methods: ["POST"], summary: "Issue single-use PKCE S256 authorization code (MF-006)", proxyAllowed: true },
  "superset/oauth/pkce/clients": { path: "superset/oauth/pkce/clients", domain: "superset", methods: ["GET"], summary: "List caller recent PKCE S256 authorizations", proxyAllowed: true },
  "superset/oauth/pkce/token": { path: "superset/oauth/pkce/token", domain: "superset", methods: ["POST"], summary: "Exchange PKCE S256 authorization code and verifier for session", proxyAllowed: true },
  "superset/openapi.json": { path: "superset/openapi.json", domain: "superset", methods: ["GET"], summary: "Superset OpenAPI 3.1 specification", proxyAllowed: true },
  "superset/passkeys": { path: "superset/passkeys", domain: "superset", methods: ["GET"], summary: "List caller WebAuthn passkeys (MF-005)", proxyAllowed: true },
  "superset/passkeys/assert": { path: "superset/passkeys/assert", domain: "superset", methods: ["POST"], summary: "Verify webauthn.get assertion and enforce signCount monotonicity (MF-005)", proxyAllowed: true },
  "superset/passkeys/challenge": { path: "superset/passkeys/challenge", domain: "superset", methods: ["POST"], summary: "Issue single-use authenticated WebAuthn challenge (MF-005)", proxyAllowed: true },
  "superset/passkeys/login/challenge": { path: "superset/passkeys/login/challenge", domain: "superset", methods: ["POST"], summary: "Issue public unauthenticated WebAuthn login challenge", proxyAllowed: true },
  "superset/passkeys/login/verify": { path: "superset/passkeys/login/verify", domain: "superset", methods: ["POST"], summary: "Verify passkey login assertion and issue a new session", proxyAllowed: true },
  "superset/passkeys/register": { path: "superset/passkeys/register", domain: "superset", methods: ["POST"], summary: "Verify webauthn.create attestation and register passkey (MF-005)", proxyAllowed: true },
  "superset/passkeys/revoke": { path: "superset/passkeys/revoke", domain: "superset", methods: ["POST"], summary: "Revoke an existing WebAuthn passkey owned by the caller", proxyAllowed: true },
  "superset/pins": { path: "superset/pins", domain: "superset", methods: ["GET", "POST"], summary: "List caller pinned profile items", proxyAllowed: true },
  "superset/pins/delete": { path: "superset/pins/delete", domain: "superset", methods: ["POST"], summary: "Unpin a pinned profile item", proxyAllowed: true },
  "superset/podcasts": { path: "superset/podcasts", domain: "superset", methods: ["GET"], summary: "List non-monetized podcasts", proxyAllowed: true },
  "superset/presence": { path: "superset/presence", domain: "superset", methods: ["GET", "POST"], summary: "List visible account presence statuses", proxyAllowed: true },
  "superset/properties": { path: "superset/properties", domain: "superset", methods: ["GET"], summary: "List profile property groups, fields, and caller values", proxyAllowed: true },
  "superset/properties/fields": { path: "superset/properties/fields", domain: "superset", methods: ["POST"], summary: "Create, update, or delete a typed property field", proxyAllowed: true },
  "superset/properties/groups": { path: "superset/properties/groups", domain: "superset", methods: ["POST"], summary: "Create, update, or delete a custom property group", proxyAllowed: true },
  "superset/properties/values": { path: "superset/properties/values", domain: "superset", methods: ["POST"], summary: "Upsert or delete a typed custom property value", proxyAllowed: true },
  "superset/rbac/assign": { path: "superset/rbac/assign", domain: "superset", methods: ["POST"], summary: "Assign or revoke an RBAC scheme for an account or user group", proxyAllowed: true },
  "superset/rbac/schemes": { path: "superset/rbac/schemes", domain: "superset", methods: ["GET", "POST"], summary: "List RBAC schemes, 23-bit permission flags, and assignments", proxyAllowed: true },
  "superset/realtime/ticket": { path: "superset/realtime/ticket", domain: "superset", methods: ["POST"], summary: "Issue single-use 30s WebSocket/SSE realtime connection ticket", proxyAllowed: true },
  "superset/resources/lookup": { path: "superset/resources/lookup", domain: "superset", methods: ["GET"], summary: "Look up accessible projects, channels, events, and opportunities for UI pickers", proxyAllowed: true },
  "superset/safelink/inspect": { path: "superset/safelink/inspect", domain: "superset", methods: ["POST"], summary: "Inspect external URL for phishing/SSRF risk", proxyAllowed: true },
  "superset/sessions/accounts": { path: "superset/sessions/accounts", domain: "superset", methods: ["GET"], summary: "List active switchable accounts linked to the device group", proxyAllowed: true },
  "superset/sessions/link": { path: "superset/sessions/link", domain: "superset", methods: ["POST"], summary: "Link current authenticated session to a device group", proxyAllowed: true },
  "superset/sessions/switch": { path: "superset/sessions/switch", domain: "superset", methods: ["POST"], summary: "Switch active account within the linked device group", proxyAllowed: true },
  "superset/sessions/unlink": { path: "superset/sessions/unlink", domain: "superset", methods: ["POST"], summary: "Unlink an account from the device group", proxyAllowed: true },
} as const;

export interface ProxyGetResponseMap {
  "articles/context-notes": Record<string, unknown>;
  "articles/detail": Record<string, unknown>;
  "articles/feed.atom": Record<string, unknown>;
  "articles/feed.rss": Record<string, unknown>;
  "articles/list": Record<string, unknown>;
  "articles/openapi.json": Record<string, unknown>;
  "articles/orgs": Record<string, unknown>;
  "articles/series": Record<string, unknown>;
  "auth/me": SessionAccountResponse;
  "auth/openapi.json": Record<string, unknown>;
  "auth/security-events": Record<string, unknown>;
  "community/bookmarks": Record<string, unknown>;
  "community/bots": Record<string, unknown>;
  "community/categories": Record<string, unknown>;
  "community/channels": Record<string, unknown>;
  "community/channels/members": Record<string, unknown>;
  "community/channels/posts": Record<string, unknown>;
  "community/channels/posts/burn-audit": Record<string, unknown>;
  "community/channels/posts/revisions": Record<string, unknown>;
  "community/commands": Record<string, unknown>;
  "community/drafts": Record<string, unknown>;
  "community/emojis": Record<string, unknown>;
  "community/feed": Record<string, unknown>;
  "community/feed/bookmarks": Record<string, unknown>;
  "community/feed/polls": Record<string, unknown>;
  "community/feed/post": Record<string, unknown>;
  "community/feed/posts/revisions": Record<string, unknown>;
  "community/feed/quotes": Record<string, unknown>;
  "community/feed/surveys": Record<string, unknown>;
  "community/feed/timeline": Record<string, unknown>;
  "community/join-requests": Record<string, unknown>;
  "community/oauth/apps": Record<string, unknown>;
  "community/oauth/consent/info": Record<string, unknown>;
  "community/oauth/userinfo": Record<string, unknown>;
  "community/openapi.json": Record<string, unknown>;
  "community/reminders": Record<string, unknown>;
  "community/scheduled-posts": Record<string, unknown>;
  "community/spaces": Record<string, unknown>;
  "community/spaces/detail": Record<string, unknown>;
  "credits/credits": Record<string, unknown>;
  "credits/openapi.json": Record<string, unknown>;
  "credits/orgs": Record<string, unknown>;
  "credits/orgs/leads/inbox": Record<string, unknown>;
  "credits/orgs/showcases": Record<string, unknown>;
  "credits/orgs/showcases/detail": Record<string, unknown>;
  "credits/passkeys": Record<string, unknown>;
  "credits/public": Record<string, unknown>;
  "discovery/.well-known/apple-app-site-association": Record<string, unknown>;
  "discovery/.well-known/assetlinks.json": Record<string, unknown>;
  "discovery/.well-known/atproto-did": Record<string, unknown>;
  "discovery/collections": Record<string, unknown>;
  "discovery/collections/detail": Record<string, unknown>;
  "discovery/feeds/configs": Record<string, unknown>;
  "discovery/feeds/run": Record<string, unknown>;
  "discovery/links/resolve": Record<string, unknown>;
  "discovery/oembed": Record<string, unknown>;
  "discovery/og-card": Record<string, unknown>;
  "discovery/openapi.json": Record<string, unknown>;
  "discovery/safelink/check": Record<string, unknown>;
  "discovery/safelink/rules": Record<string, unknown>;
  "discovery/search": Record<string, unknown>;
  "discovery/starter-packs": Record<string, unknown>;
  "discovery/starter-packs/detail": Record<string, unknown>;
  "discovery/starter-packs/qr": Record<string, unknown>;
  "discovery/trends": Record<string, unknown>;
  "engagements/audit": Record<string, unknown>;
  "engagements/capability-matrix": Record<string, unknown>;
  "engagements/dashboard": Record<string, unknown>;
  "engagements/docs": Record<string, unknown>;
  "engagements/docs/versions": Record<string, unknown>;
  "engagements/engagements": Record<string, unknown>;
  "engagements/engagements/detail": Record<string, unknown>;
  "engagements/members": Record<string, unknown>;
  "engagements/offers": Record<string, unknown>;
  "engagements/offers/detail": OfferDetailResponse;
  "engagements/openapi.json": Record<string, unknown>;
  "engagements/roster": Record<string, unknown>;
  "engagements/seb/config": Record<string, unknown>;
  "engagements/tasks/list": Record<string, unknown>;
  "engagements/vacancies/detail": Record<string, unknown>;
  "engagements/vault/analytics": Record<string, unknown>;
  "engagements/vault/assets": Record<string, unknown>;
  "engagements/vault/board": Record<string, unknown>;
  "engagements/vault/hiring-advisory": Record<string, unknown>;
  "engagements/vault/nsfw-incidents": Record<string, unknown>;
  "engagements/vault/policy": Record<string, unknown>;
  "engagements/vault/search": Record<string, unknown>;
  "engagements/vault/sessions": Record<string, unknown>;
  "engagements/vault/workflow": Record<string, unknown>;
  "engagements/vault/workflow/templates": Record<string, unknown>;
  "events/catalog-gates": Record<string, unknown>;
  "events/catalog-ingest-runs": Record<string, unknown>;
  "events/detail": Record<string, unknown>;
  "events/ics": Record<string, unknown>;
  "events/list": Record<string, unknown>;
  "events/openapi.json": Record<string, unknown>;
  "events/podcasts": Record<string, unknown>;
  "events/podcasts/detail": Record<string, unknown>;
  "governance/budget": Record<string, unknown>;
  "governance/capabilities": Record<string, unknown>;
  "governance/incidents": Record<string, unknown>;
  "governance/moderation/cases": Record<string, unknown>;
  "governance/openapi.json": Record<string, unknown>;
  "governance/privacy/requests": Record<string, unknown>;
  "governance/release/check": Record<string, unknown>;
  "governance/transparency": Record<string, unknown>;
  "governance/whistleblower/queue": Record<string, unknown>;
  "hiring/applications": Record<string, unknown>;
  "hiring/availability": Record<string, unknown>;
  "hiring/delegates": Record<string, unknown>;
  "hiring/interviews": Record<string, unknown>;
  "hiring/interviews/revisions": Record<string, unknown>;
  "hiring/messages": {
    messages: InquiryMessage[];
    nextCursor?: string;
  };
  "hiring/notifications": Record<string, unknown>;
  "hiring/notifications/open": Record<string, unknown>;
  "hiring/openapi.json": Record<string, unknown>;
  "hiring/plans": Record<string, unknown>;
  "hiring/plans/agreement": Record<string, unknown>;
  "hiring/qualifications": Record<string, unknown>;
  "hiring/vault": Record<string, unknown>;
  "marketplace/enquiries": Record<string, unknown>;
  "marketplace/listings": Record<string, unknown>;
  "marketplace/openapi.json": Record<string, unknown>;
  "marketplace/search": Record<string, unknown>;
  "media/detail": {
    media: MediaItem;
  };
  "media/list": {
    items: MediaItem[];
    nextCursor: string | null;
  };
  "media/openapi.json": Record<string, unknown>;
  "media/preview": Record<string, unknown>;
  "media/uploads/status": UploadSessionStatus;
  "moderation/compliance/jobs": Record<string, unknown>;
  "moderation/compliance/jobs/download": Record<string, unknown>;
  "moderation/domain-blocks": Record<string, unknown>;
  "moderation/domain-blocks/export.csv": Record<string, unknown>;
  "moderation/filters": Record<string, unknown>;
  "moderation/flags": Record<string, unknown>;
  "moderation/labelers": Record<string, unknown>;
  "moderation/metrics": Record<string, unknown>;
  "moderation/mod-lists": Record<string, unknown>;
  "moderation/notifications/inbox": Record<string, unknown>;
  "moderation/notifications/policy": Record<string, unknown>;
  "moderation/notifications/requests": Record<string, unknown>;
  "moderation/openapi.json": Record<string, unknown>;
  "moderation/push/subscriptions": Record<string, unknown>;
  "moderation/retention": Record<string, unknown>;
  "moderation/thread-mutes": Record<string, unknown>;
  "moderation/warnings": Record<string, unknown>;
  "moderation/webhooks": Record<string, unknown>;
  "moderation/worker/dlq": {
    actorId?: string;
    count?: number;
    items?: Record<string, unknown>[];
  };
  "moderation/worker/health": {
    actorId?: string;
    collectedAt?: string;
    dlqCounts?: {
      dead?: number;
      discarded?: number;
      replayed?: number;
    };
    outboxCounts?: Record<string, unknown>;
    queueCounts?: Record<string, unknown>;
    workers?: Record<string, unknown>[];
  };
  "opportunities/assessments/tasks": Record<string, unknown>;
  "opportunities/detail": Record<string, unknown>;
  "opportunities/drafts": Record<string, unknown>;
  "opportunities/list": Record<string, unknown>;
  "opportunities/openapi.json": Record<string, unknown>;
  "opportunities/projects": Record<string, unknown>;
  "opportunities/search": Record<string, unknown>;
  "pilot/kill-switch": Record<string, unknown>;
  "pilot/openapi.json": Record<string, unknown>;
  "pilot/overview": Record<string, unknown>;
  "prodops/attendance": Record<string, unknown>;
  "prodops/autosave": AutosaveGetResponse;
  "prodops/baseline": Record<string, unknown>;
  "prodops/budgets": Record<string, unknown>;
  "prodops/doc-approvals": Record<string, unknown>;
  "prodops/epk": Record<string, unknown>;
  "prodops/expenses": Record<string, unknown>;
  "prodops/graph": Record<string, unknown>;
  "prodops/lookbook": Record<string, unknown>;
  "prodops/openapi.json": Record<string, unknown>;
  "profile/crafts/details": Record<string, unknown>;
  "profile/me": Record<string, unknown>;
  "profile/onboarding/resume": OnboardingResumeResponse;
  "profile/openapi.json": Record<string, unknown>;
  "profile/public": Record<string, unknown>;
  "profile/taxonomy": Record<string, unknown>;
  "sandbox/openapi.json": Record<string, unknown>;
  "sandbox/overview": Record<string, unknown>;
  "superset/abac/policies": Record<string, unknown>;
  "superset/accounts/lookup": Record<string, unknown>;
  "superset/age-assurance": Record<string, unknown>;
  "superset/age-assurance/regions": Record<string, unknown>;
  "superset/articles": Record<string, unknown>;
  "superset/channels": Record<string, unknown>;
  "superset/cidr/rules": Record<string, unknown>;
  "superset/federation/gates": Record<string, unknown>;
  "superset/filters": Record<string, unknown>;
  "superset/groups": Record<string, unknown>;
  "superset/guests": Record<string, unknown>;
  "superset/links": Record<string, unknown>;
  "superset/metrics": Record<string, unknown>;
  "superset/oauth/pkce/clients": Record<string, unknown>;
  "superset/openapi.json": Record<string, unknown>;
  "superset/passkeys": Record<string, unknown>;
  "superset/pins": Record<string, unknown>;
  "superset/podcasts": Record<string, unknown>;
  "superset/presence": Record<string, unknown>;
  "superset/properties": Record<string, unknown>;
  "superset/rbac/schemes": Record<string, unknown>;
  "superset/resources/lookup": Record<string, unknown>;
  "superset/sessions/accounts": Record<string, unknown>;
}

export interface ProxyPostRequestMap {
  "articles/coauthors/invite": {
    articleId: string;
    coauthorHandle?: string;
    coauthorId?: string;
  };
  "articles/coauthors/remove": {
    articleId: string;
    coauthorHandle?: string;
    coauthorId?: string;
  };
  "articles/coauthors/respond": {
    articleId: string;
    decision?: "ACCEPTED" | "DECLINED";
    status?: "ACCEPTED" | "DECLINED";
  };
  "articles/context-notes/create": {
    articleId?: string;
    authorHandle?: string;
    noteKind?: "CONTEXT" | "CORRECTION" | "SOURCE";
    noteText: string;
    slug?: string;
  };
  "articles/context-notes/moderate": {
    decision?: "PUBLISHED" | "DISMISSED" | "PROPOSED";
    noteId: string;
    status?: "PUBLISHED" | "DISMISSED" | "PROPOSED";
  };
  "articles/create": {
    aiDisclosureLevel?: "NONE" | "ASSISTED_EDITING" | "CO_GENERATED" | "FULL_GENERATED";
    bodyMarkdown: string;
    canonicalUrl?: string | null;
    coauthorHandles?: string[];
    coauthorIds?: string[];
    coverImageUrl?: string | null;
    coverMediaId?: string | null;
    organizationId?: string | null;
    seriesId?: string | null;
    seriesPosition?: number | null;
    slug?: string;
    status?: "DRAFT" | "PUBLISHED" | "UNLISTED" | "ARCHIVED";
    subcommunityId?: string | null;
    summary?: string;
    tags?: string[];
    title: string;
  };
  "articles/delete": {
    articleId: string;
    hardDelete?: boolean;
  };
  "articles/preview": {
    bodyMarkdown: string;
  };
  "articles/series/upsert": {
    description?: string;
    orderedArticleIds?: string[];
    organizationId?: string | null;
    seriesId?: string;
    slug?: string;
    subcommunityId?: string | null;
    title: string;
  };
  "articles/update": {
    aiDisclosureLevel?: "NONE" | "ASSISTED_EDITING" | "CO_GENERATED" | "FULL_GENERATED";
    articleId: string;
    bodyMarkdown?: string;
    canonicalUrl?: string | null;
    coauthorHandles?: string[];
    coauthorIds?: string[];
    coverImageUrl?: string | null;
    coverMediaId?: string | null;
    expectedRevision?: number;
    organizationId?: string | null;
    seriesId?: string | null;
    seriesPosition?: number | null;
    slug?: string;
    status?: "DRAFT" | "PUBLISHED" | "UNLISTED" | "ARCHIVED";
    subcommunityId?: string | null;
    summary?: string;
    tags?: string[];
    title?: string;
  };
  "auth/consent": Record<string, unknown>;
  "auth/email/change": Record<string, unknown>;
  "auth/email/verify": Record<string, unknown>;
  "auth/otp/issue": Record<string, unknown>;
  "auth/otp/verify": Record<string, unknown>;
  "auth/register": Record<string, unknown>;
  "auth/session/revoke": Record<string, unknown>;
  "auth/session/revoke-all": Record<string, unknown>;
  "auth/session/signin": Record<string, unknown>;
  "community/bookmarks/delete": {
    bookmarkId: string;
    channelId?: string;
  };
  "community/bookmarks/reorder": {
    bookmarkIds: string[];
    channelId: string;
  };
  "community/bookmarks/upsert": {
    bookmarkType?: "link" | "post";
    channelId: string;
    displayName: string;
    emoji?: string;
    id?: string;
    sortOrder?: number;
    url: string;
  };
  "community/bots/create": {
    botHandle: string;
    description?: string;
    displayName: string;
    scopes?: string[];
  };
  "community/bots/post": {
    body: string;
    channelId?: string;
    priority?: "standard" | "important" | "urgent";
    rootPostId?: string;
    subcommunityId?: string;
    subcommunitySlug?: string;
    title?: string;
    visibility?: "PUBLIC" | "UNLISTED" | "FOLLOWERS" | "PRIVATE";
  };
  "community/bots/rotate-token": {
    botId: string;
  };
  "community/bots/toggle": {
    botId: string;
    disabled?: boolean;
    enabled?: boolean;
  };
  "community/categories/delete": {
    categoryId: string;
  };
  "community/categories/order": {
    categoryIds: string[];
  };
  "community/categories/upsert": {
    channelIds?: string[];
    displayName: string;
    id?: string;
    sortOrder?: number;
  };
  "community/channels/create": {
    channelType: "public" | "private";
    discoverable?: boolean;
    displayName: string;
    projectId?: string;
    purpose?: string;
    slug: string;
  };
  "community/channels/dm": {
    displayName?: string;
    peerAccountIds?: string[];
    peerHandles?: string[];
  };
  "community/channels/members/invite": {
    accountId?: string;
    accountIds?: string[];
    channelId: string;
    handle?: string;
    handles?: string[];
    role?: "admin" | "member" | "guest";
  };
  "community/channels/members/kick": {
    accountId?: string;
    channelId: string;
  };
  "community/channels/members/role": {
    accountId: string;
    channelId: string;
    role: "owner" | "admin" | "member" | "guest";
  };
  "community/channels/posts/acknowledge": {
    acknowledged?: boolean;
    postId: string;
  };
  "community/channels/posts/burn": {
    postId: string;
  };
  "community/channels/posts/create": {
    body: string;
    burnOnRead?: boolean;
    burnTtlSeconds?: number;
    channelId: string;
    priority?: "standard" | "important" | "urgent";
    replyToPostId?: string;
    rootPostId?: string;
  };
  "community/channels/posts/edit": {
    body: string;
    postId: string;
  };
  "community/channels/posts/pin": {
    pinned: boolean;
    postId: string;
  };
  "community/channels/posts/priority": {
    postId: string;
    priority: "standard" | "important" | "urgent";
  };
  "community/channels/posts/restore": {
    postId: string;
    revision: number;
  };
  "community/channels/posts/reveal": {
    postId: string;
  };
  "community/channels/read": {
    channelId: string;
    lastReadSeq?: number;
  };
  "community/channels/typing": {
    channelId: string;
    isTyping?: boolean;
    rootPostId?: string | null;
  };
  "community/channels/update": {
    archived?: boolean;
    channelId: string;
    discoverable?: boolean;
    displayName?: string;
    purpose?: string;
  };
  "community/commands/delete": {
    commandId: string;
  };
  "community/commands/execute": {
    channelId?: string;
    commandId?: string;
    commandText?: string;
    text?: string;
    triggerWord?: string;
  };
  "community/commands/upsert": {
    autoComplete?: boolean;
    autoCompleteHint?: string;
    channelId?: string | null;
    description?: string;
    displayName?: string;
    enabled?: boolean;
    hmacSecret?: string;
    id?: string;
    rotateSecret?: boolean;
    subcommunityId?: string | null;
    targetUrl: string;
    triggerWord: string;
  };
  "community/comments": Record<string, unknown>;
  "community/comments/accept": Record<string, unknown>;
  "community/dm/request": Record<string, unknown>;
  "community/dm/respond": Record<string, unknown>;
  "community/dm/send": Record<string, unknown>;
  "community/drafts/delete": {
    connectionId?: string | null;
    rootPostId?: string | null;
    scope: "channel" | "dm" | "feed" | "article";
    targetId?: string | null;
  };
  "community/drafts/upsert": {
    connectionId?: string | null;
    expectedVersion?: number;
    payload: Record<string, unknown>;
    rootPostId?: string | null;
    scope: "channel" | "dm" | "feed" | "article";
    targetId?: string | null;
  };
  "community/emojis/create": {
    glyph?: string;
    imageDataUrl?: string;
    mediaSha256?: string;
    name: string;
  };
  "community/emojis/delete": {
    emojiId: string;
  };
  "community/feed/bookmarks/toggle": {
    postId: string;
    saved?: boolean;
  };
  "community/feed/likes/toggle": {
    postId: string;
  };
  "community/feed/polls/create": {
    allowSkip?: boolean;
    closesAt?: string;
    isFinancialOffering?: boolean;
    maxChoices?: number;
    options?: string[];
    pollType: "single" | "multi" | "scale" | "text";
    postId?: string;
    question: string;
    scaleMax?: number;
    scaleMin?: number;
  };
  "community/feed/polls/skip": {
    pollId: string;
  };
  "community/feed/polls/vote": {
    optionIndex?: number;
    optionIndices?: number[];
    pollId: string;
    scaleValue?: number;
    textAnswer?: string;
  };
  "community/feed/posts/create": {
    attachments?: Record<string, unknown>[];
    body?: string;
    contentWarning?: string;
    language?: string;
    poll?: Record<string, unknown>;
    postKind?: "UPDATE" | "QUESTION" | "REVIEW" | "NEWS_SUBMISSION" | "THREAD";
    posts?: Record<string, unknown>[];
    quotedPostId?: string;
    replyToPostId?: string;
    subcommunityId?: string;
    subcommunitySlug?: string;
    tags?: string[];
    threadgate?: Record<string, unknown>;
    title?: string;
    visibility?: "PUBLIC" | "UNLISTED" | "FOLLOWERS" | "PRIVATE" | "DIRECT" | "DRAFT";
  };
  "community/feed/posts/delete": {
    postId: string;
  };
  "community/feed/posts/edit": {
    altTexts?: Record<string, unknown>[];
    body: string;
    contentWarning?: string;
    language?: string;
    postId: string;
    title?: string;
  };
  "community/feed/quotes/approve": {
    quoteId: string;
  };
  "community/feed/quotes/detach": {
    quotedPostId?: string;
    quoteId?: string;
    quotingPostId?: string;
  };
  "community/feed/reposts/toggle": {
    postId: string;
  };
  "community/feed/surveys/create": {
    closesAt?: string;
    isFinancialOffering?: boolean;
    questions: Record<string, unknown>[];
    title: string;
  };
  "community/feed/surveys/respond": {
    answers: unknown[] | Record<string, unknown>;
    surveyId: string;
  };
  "community/feed/threadgate": {
    allowQuotes?: boolean;
    hiddenReplyIds?: string[];
    postId: string;
    quoteApprovalMode?: "AUTO" | "MANUAL" | "NONE";
    replyScope: "EVERYONE" | "FOLLOWERS" | "MENTIONED" | "NONE";
  };
  "community/follow": Record<string, unknown>;
  "community/join-requests/create": {
    channelId: string;
    note?: string;
  };
  "community/join-requests/decide": {
    decision?: "APPROVED" | "DECLINED";
    requestId: string;
    status?: "APPROVED" | "DECLINED";
  };
  "community/join-requests/withdraw": {
    requestId: string;
  };
  "community/newsletter": Record<string, unknown>;
  "community/oauth/apps/upsert": {
    clientId?: string;
    description?: string;
    displayName: string;
    enabled?: boolean;
    homepageUrl?: string | null;
    id?: string;
    isTrusted?: boolean;
    redirectUris: string[];
    requirePkce?: boolean;
    scopes?: string[];
  };
  "community/oauth/authorize": {
    clientId: string;
    codeChallenge: string;
    codeChallengeMethod?: "S256";
    redirectUri: string;
    scopes?: string[];
    state?: string;
  };
  "community/oauth/revoke": {
    clientAppId?: string;
    clientId?: string;
  };
  "community/oauth/token": {
    clientId: string;
    code: string;
    codeVerifier: string;
    grantType?: "authorization_code";
    redirectUri: string;
  };
  "community/polls": Record<string, unknown>;
  "community/polls/vote": Record<string, unknown>;
  "community/posts": Record<string, unknown>;
  "community/reactions/toggle": {
    emojiName: string;
    postId: string;
  };
  "community/reminders/complete": {
    reminderId: string;
  };
  "community/reminders/create": {
    note?: string;
    postId: string;
    remindAt: string;
  };
  "community/scheduled-posts/cancel": {
    scheduledPostId: string;
  };
  "community/scheduled-posts/create": {
    body: string;
    channelId: string;
    priority?: "standard" | "important" | "urgent";
    recurrenceRule?: "daily" | "weekly" | "monthly" | null;
    rootPostId?: string;
    scheduledAt: string;
  };
  "community/spaces/join": {
    slug?: string;
    subcommunityId?: string;
  };
  "community/spaces/leave": {
    slug?: string;
    subcommunityId?: string;
  };
  "community/spaces/members/manage": {
    accountId?: string;
    action?: "invite" | "upsert" | "update" | "remove" | "revoke";
    handle?: string;
    role?: "MODERATOR" | "MEMBER";
    slug?: string;
    status?: "PENDING" | "ACTIVE" | "REVOKED";
    subcommunityId?: string;
  };
  "community/spaces/upsert": {
    defaultLocale?: string;
    description?: string;
    discoverable?: boolean;
    displayName: string;
    domain?: string | null;
    id?: string;
    isRoot?: boolean;
    rulesMarkdown?: string;
    slug: string;
  };
  "credits/credits": Record<string, unknown>;
  "credits/credits/corroborate": Record<string, unknown>;
  "credits/credits/dispute": Record<string, unknown>;
  "credits/fan-profile": Record<string, unknown>;
  "credits/orgs": Record<string, unknown>;
  "credits/orgs/leads/status": Record<string, unknown>;
  "credits/orgs/leads/submit": Record<string, unknown>;
  "credits/orgs/members/invite": Record<string, unknown>;
  "credits/orgs/members/respond": Record<string, unknown>;
  "credits/orgs/role-group": Record<string, unknown>;
  "credits/orgs/showcases/delete": Record<string, unknown>;
  "credits/orgs/showcases/upsert": Record<string, unknown>;
  "credits/passkeys": Record<string, unknown>;
  "credits/transfers": Record<string, unknown>;
  "credits/transfers/accept": Record<string, unknown>;
  "credits/transfers/finalize": Record<string, unknown>;
  "discovery/collections/delete": {
    collectionId: string;
  };
  "discovery/collections/items": {
    collectionId: string;
    item?: Record<string, unknown>;
    itemId?: string;
    itemIds?: string[];
    items?: Record<string, unknown>[];
    op: "add" | "remove" | "reorder";
    orderedItemIds?: string[];
  };
  "discovery/collections/upsert": {
    collectionId?: string;
    description?: string;
    itemIds?: string[];
    itemKind?: "mixed" | "post" | "article" | "opportunity" | "profile";
    items?: Record<string, unknown>[];
    slug?: string;
    title: string;
    visibility?: "public" | "unlisted" | "private";
  };
  "discovery/feeds/configs/delete": {
    configId: string;
  };
  "discovery/feeds/configs/upsert": {
    archived?: boolean;
    chronologicalOnly?: boolean;
    configId?: string;
    description?: string;
    diversityWeight?: number;
    excludeTags?: string[];
    followWeight?: number;
    ftsWeight?: number;
    includeTags?: string[];
    isDefault?: boolean;
    isPublic?: boolean;
    languages?: string[];
    lookbackHours?: number;
    name: string;
    recencyWeight?: number;
    semanticSearchEnabled?: false;
    slug?: string;
    tagWeight?: number;
    targetingBucket?: "all" | "feed_new_user" | "feed_casual_user" | "feed_active_user" | "feed_power_user" | "digest";
  };
  "discovery/links/create": {
    expiresAt?: string | null;
    slug?: string;
    targetRefId?: string | null;
    targetType?: "external" | "starter_pack" | "collection" | "post" | "article";
    targetUrl: string;
  };
  "discovery/og-card/labels": {
    accountId: string;
    labelVal: "!hide" | "!warn" | "porn" | "sexual" | "nudity" | "graphic-media" | "gore" | "sensitive" | "impersonation" | "scam" | "spam";
    op: "issue" | "revoke";
    reason?: string;
  };
  "discovery/og-card/self-sensitivity": {
    sensitive: boolean;
  };
  "discovery/safelink/check": {
    url: string;
  };
  "discovery/safelink/rules": {
    action: "allow" | "warn" | "block" | "whitelist";
    eventType?: "addRule" | "removeRule";
    pattern: "domain" | "url" | "subdomain";
    reason?: string;
    url: string;
  };
  "discovery/starter-packs/bulk-follow": {
    packId?: string;
    slug?: string;
  };
  "discovery/starter-packs/delete": {
    packId?: string;
    slug?: string;
  };
  "discovery/starter-packs/upsert": {
    description?: string;
    feedIds?: string[];
    memberAccountIds?: string[];
    memberHandles?: string[];
    packId?: string;
    slug?: string;
    title: string;
  };
  "engagements/docs/create": Record<string, unknown>;
  "engagements/docs/folder": Record<string, unknown>;
  "engagements/docs/move": Record<string, unknown>;
  "engagements/docs/preview-page": Record<string, unknown>;
  "engagements/docs/preview-token": Record<string, unknown>;
  "engagements/docs/reveal-trace": Record<string, unknown>;
  "engagements/docs/version": Record<string, unknown>;
  "engagements/docs/watermark-pdf": Record<string, unknown>;
  "engagements/engagements/deadline": Record<string, unknown>;
  "engagements/engagements/steps": Record<string, unknown>;
  "engagements/members/authorize": Record<string, unknown>;
  "engagements/members/revoke": Record<string, unknown>;
  "engagements/offers/accept": Record<string, unknown>;
  "engagements/offers/draft": {
    amount?: number;
    applicationId: string;
    currency?: string;
    dutiesSummary?: string;
    expectedVersion?: number;
    offerId?: string;
    termsText?: string;
  };
  "engagements/offers/issue": Record<string, unknown>;
  "engagements/seb/handoff": Record<string, unknown>;
  "engagements/seb/handoff/consume": Record<string, unknown>;
  "engagements/tasks": Record<string, unknown>;
  "engagements/tasks/dependency": Record<string, unknown>;
  "engagements/tasks/status": Record<string, unknown>;
  "engagements/vacancies/headcount": Record<string, unknown>;
  "engagements/vault/assets/preview": Record<string, unknown>;
  "engagements/vault/assets/upload": Record<string, unknown>;
  "engagements/vault/board/edges": Record<string, unknown>;
  "engagements/vault/board/nodes": Record<string, unknown>;
  "engagements/vault/board/nodes/delete": Record<string, unknown>;
  "engagements/vault/daily-digest": Record<string, unknown>;
  "engagements/vault/nsfw-incidents/decide": Record<string, unknown>;
  "engagements/vault/policy": Record<string, unknown>;
  "engagements/vault/policy/consent": Record<string, unknown>;
  "engagements/vault/sessions/heartbeat": Record<string, unknown>;
  "engagements/vault/sessions/revoke": Record<string, unknown>;
  "engagements/vault/sessions/start": Record<string, unknown>;
  "engagements/vault/workflow/init": Record<string, unknown>;
  "engagements/vault/workflow/step": Record<string, unknown>;
  "events/alerts": Record<string, unknown>;
  "events/create": Record<string, unknown>;
  "events/podcasts/ingest": Record<string, unknown>;
  "events/podcasts/upsert": Record<string, unknown>;
  "events/rsvp": Record<string, unknown>;
  "events/sessions/delete": Record<string, unknown>;
  "events/sessions/upsert": Record<string, unknown>;
  "events/takedown": Record<string, unknown>;
  "governance/budget": Record<string, unknown>;
  "governance/incidents/leak": Record<string, unknown>;
  "governance/incidents/resolve": Record<string, unknown>;
  "governance/moderation/appeal": Record<string, unknown>;
  "governance/moderation/appeal/decide": Record<string, unknown>;
  "governance/moderation/hide": Record<string, unknown>;
  "governance/privacy/export/complete": Record<string, unknown>;
  "governance/privacy/requests": Record<string, unknown>;
  "governance/privacy/retention": Record<string, unknown>;
  "governance/rate-limit/check": Record<string, unknown>;
  "governance/release/approve": Record<string, unknown>;
  "governance/release/gate": Record<string, unknown>;
  "governance/release/revoke": Record<string, unknown>;
  "governance/whistleblower/lookup": Record<string, unknown>;
  "governance/whistleblower/report": Record<string, unknown>;
  "hiring/applications/consent": Record<string, unknown>;
  "hiring/applications/decide": Record<string, unknown>;
  "hiring/applications/submit": Record<string, unknown>;
  "hiring/applications/withdraw": Record<string, unknown>;
  "hiring/availability": Record<string, unknown>;
  "hiring/delegates/grant": Record<string, unknown>;
  "hiring/delegates/revoke": Record<string, unknown>;
  "hiring/interviews/cancel": Record<string, unknown>;
  "hiring/interviews/reschedule": Record<string, unknown>;
  "hiring/interviews/schedule": Record<string, unknown>;
  "hiring/messages/read": Record<string, unknown>;
  "hiring/messages/send": {
    applicationId: string;
    body: string;
    requestId?: string;
  };
  "hiring/notifications/preferences": Record<string, unknown>;
  "hiring/notifications/read": Record<string, unknown>;
  "hiring/plans": Record<string, unknown>;
  "hiring/plans/migrate": Record<string, unknown>;
  "hiring/qualifications/claim": Record<string, unknown>;
  "hiring/qualifications/review": Record<string, unknown>;
  "hiring/vault/create": Record<string, unknown>;
  "hiring/vault/grant": Record<string, unknown>;
  "hiring/vault/revoke": Record<string, unknown>;
  "marketplace/disputes": Record<string, unknown>;
  "marketplace/enquiries": Record<string, unknown>;
  "marketplace/enquiries/respond": Record<string, unknown>;
  "marketplace/holds": Record<string, unknown>;
  "marketplace/listings": Record<string, unknown>;
  "marketplace/listings/transition": Record<string, unknown>;
  "media/delete": {
    mediaId: string;
  };
  "media/metadata/update": {
    altText?: string | null;
    focalX?: number | null;
    focalY?: number | null;
    mediaId: string;
  };
  "media/uploads/abort": {
    sessionId: string;
  };
  "media/uploads/assemble": {
    sessionId: string;
  };
  "media/uploads/chunk": {
    chunkBase64: string;
    chunkIndex: number;
    chunkSha256: string;
    sessionId: string;
  };
  "media/uploads/init": {
    altText?: string;
    chunkSize?: number;
    expectedSha256?: string | null;
    filename: string;
    focalX?: number;
    focalY?: number;
    mediaKind?: "image" | "document" | "video_preview";
    mimeType: string;
    targetScope?: "media_library" | "feed" | "article" | "portfolio";
    totalBytes: number;
  };
  "moderation/classify": {
    body?: string;
    name?: string;
    summary?: string;
    tags?: string[];
    targetType?: "POST" | "ARTICLE" | "COMMENT" | "PROFILE" | "CHANNEL_POST";
    title?: string;
    username?: string;
  };
  "moderation/compliance/jobs/create": {
    dateFrom?: string | null;
    dateTo?: string | null;
    format?: "csv" | "json";
    keywords?: string;
    scope: "account_archive" | "audit_csv" | "moderation_report";
  };
  "moderation/domain-blocks/delete": {
    domain: string;
  };
  "moderation/domain-blocks/import.csv": Record<string, unknown>;
  "moderation/domain-blocks/upsert": {
    domain: string;
    obfuscate?: boolean;
    privateComment?: string;
    publicComment?: string;
    reason: string;
    rejectMedia?: boolean;
    rejectReports?: boolean;
    severity: "silence" | "suspend" | "noop";
  };
  "moderation/email/unsubscribe": Record<string, unknown>;
  "moderation/filters/delete": {
    filterId: string;
  };
  "moderation/filters/upsert": {
    action?: "warn" | "blur" | "hide";
    contexts?: Array<"home" | "notifications" | "public" | "thread" | "account" | "feed" | "search">;
    expiresAt?: string | null;
    expiresInSeconds?: number | null;
    id?: string;
    keywords?: {
        keyword: string;
        wholeWord?: boolean;
      }[];
    phrase?: string;
    statusIds?: string[];
    title?: string;
  };
  "moderation/flags/create": {
    comment?: string;
    reason: "SPAM" | "HARASSMENT" | "IMPERSONATION" | "SENSITIVE_MEDIA" | "OFF_TOPIC" | "MISINFORMATION" | "SAFETY_CONCERN" | "OTHER";
    targetHandle?: string;
    targetId?: string;
    targetType: "POST" | "ARTICLE" | "COMMENT" | "PROFILE" | "CHANNEL_POST";
  };
  "moderation/flags/decide": {
    decision: "ASSIGNED" | "REMOVED" | "RETAINED" | "DISMISSED";
    flagId: string;
    note?: string;
  };
  "moderation/labelers/subscribe": {
    enabled?: boolean;
    labelerId?: string;
    labelerName?: string;
    slug?: string;
  };
  "moderation/labelers/unsubscribe": {
    labelerId?: string;
    slug?: string;
  };
  "moderation/mod-lists/delete": {
    listId: string;
  };
  "moderation/mod-lists/upsert": {
    id?: string;
    memberAccountIds?: string[];
    memberHandles?: string[];
    purpose: "mute" | "block" | "curate";
    title: string;
  };
  "moderation/notifications/deliver": {
    eventType?: string;
    idempotencyKey?: string;
    isBot?: boolean;
    isPrivateMention?: boolean;
    recipientHandle?: string;
    recipientId?: string;
    resourceRef?: string;
    sourceKind?: "HIRING" | "SOCIAL" | "MODERATION" | "SYSTEM";
    summary?: string;
    title: string;
  };
  "moderation/notifications/policy": {
    forBots?: "accept" | "filter" | "drop";
    forLimitedAccounts?: "accept" | "filter" | "drop";
    forNewAccounts?: "accept" | "filter" | "drop";
    forNotFollowers?: "accept" | "filter" | "drop";
    forNotFollowing?: "accept" | "filter" | "drop";
    forPrivateMentions?: "accept" | "filter" | "drop";
  };
  "moderation/notifications/read": {
    all?: boolean;
    notificationId?: string;
  };
  "moderation/notifications/requests/accept": {
    requestId: string;
  };
  "moderation/notifications/requests/dismiss": {
    requestId: string;
  };
  "moderation/push/subscribe": {
    authSecret?: string;
    endpoint: string;
    p256dh?: string;
    userAgent?: string;
  };
  "moderation/push/test": Record<string, unknown>;
  "moderation/push/unsubscribe": Record<string, unknown>;
  "moderation/retention/upsert": {
    displayName?: string;
    enabled?: boolean;
    retentionDays: number;
    scopeId?: string | null;
    scopeType: "global" | "channel" | "moderation";
  };
  "moderation/thread-mutes/toggle": {
    muted?: boolean;
    postId?: string;
    rootPostId?: string;
  };
  "moderation/warnings/appeal": {
    reason: string;
    warningId: string;
  };
  "moderation/warnings/appeal/decide": {
    decision: "UPHELD" | "REVERSED";
    note?: string;
    warningId: string;
  };
  "moderation/warnings/issue": {
    accountId?: string;
    expiresInHours?: number;
    flagId?: string;
    handle?: string;
    reason: string;
    severity: "NONE" | "FREEZE" | "LIMITED" | "TEMPORARY_HOLD";
  };
  "moderation/webhooks/delete": {
    webhookId: string;
  };
  "moderation/webhooks/test": {
    eventType?: string;
    payload?: Record<string, unknown>;
    webhookId: string;
  };
  "moderation/webhooks/upsert": {
    enabled?: boolean;
    eventTypes: string[];
    id?: string;
    name?: string;
    secret?: string;
    targetUrl: string;
  };
  "moderation/worker/dlq/discard": {
    dlqId: string;
    reason?: string;
  };
  "moderation/worker/dlq/replay": {
    dlqId: string;
  };
  "opportunities/admin/review": Record<string, unknown>;
  "opportunities/assessments/appeal": Record<string, unknown>;
  "opportunities/assessments/appeal/decide": Record<string, unknown>;
  "opportunities/assessments/attempt": Record<string, unknown>;
  "opportunities/assessments/evaluate": Record<string, unknown>;
  "opportunities/assessments/room-invite": Record<string, unknown>;
  "opportunities/assessments/room-open": Record<string, unknown>;
  "opportunities/assessments/tasks": Record<string, unknown>;
  "opportunities/assessments/watermark": Record<string, unknown>;
  "opportunities/create": Record<string, unknown>;
  "opportunities/drafts": {
    coverNote: string;
    expectedVersion?: number;
    opportunityId: string;
  };
  "opportunities/drafts/submit": Record<string, unknown>;
  "opportunities/projects": Record<string, unknown>;
  "opportunities/projects/episodes": Record<string, unknown>;
  "opportunities/transition": Record<string, unknown>;
  "pilot/cohorts": Record<string, unknown>;
  "pilot/cohorts/enroll": Record<string, unknown>;
  "pilot/cohorts/freeze": Record<string, unknown>;
  "pilot/cohorts/reversal": Record<string, unknown>;
  "pilot/cohorts/score": Record<string, unknown>;
  "pilot/costs": Record<string, unknown>;
  "pilot/recovery-checks": Record<string, unknown>;
  "prodops/attendance": Record<string, unknown>;
  "prodops/autosave": AutosaveRequest;
  "prodops/baseline": Record<string, unknown>;
  "prodops/budgets": Record<string, unknown>;
  "prodops/doc-approvals": Record<string, unknown>;
  "prodops/doc-approvals/decide": Record<string, unknown>;
  "prodops/expenses": Record<string, unknown>;
  "prodops/expenses/approve": Record<string, unknown>;
  "prodops/expenses/receipt": Record<string, unknown>;
  "prodops/expenses/receipt/view": Record<string, unknown>;
  "prodops/lookbook": Record<string, unknown>;
  "profile/availability": Record<string, unknown>;
  "profile/badge": Record<string, unknown>;
  "profile/badge/review": Record<string, unknown>;
  "profile/block": Record<string, unknown>;
  "profile/crafts/details": Record<string, unknown>;
  "profile/create": Record<string, unknown>;
  "profile/credential": Record<string, unknown>;
  "profile/handles/rename": Record<string, unknown>;
  "profile/handles/reserve": Record<string, unknown>;
  "profile/help/case": Record<string, unknown>;
  "profile/onboarding/step": Record<string, unknown>;
  "profile/portfolio": Record<string, unknown>;
  "profile/portfolio/reel": Record<string, unknown>;
  "profile/portfolio/review": Record<string, unknown>;
  "profile/safety/report": Record<string, unknown>;
  "profile/skills": Record<string, unknown>;
  "profile/taxonomy/admin": Record<string, unknown>;
  "sandbox/adr012/escrow/hold": Record<string, unknown>;
  "sandbox/adr012/escrow/transition": Record<string, unknown>;
  "sandbox/adr012/investments/create": Record<string, unknown>;
  "sandbox/adr012/invoices/create": Record<string, unknown>;
  "sandbox/adr012/invoices/pay": Record<string, unknown>;
  "sandbox/adr012/sponsors/create": Record<string, unknown>;
  "sandbox/adr012/tickets/purchase": Record<string, unknown>;
  "sandbox/adr012/tickets/refund": Record<string, unknown>;
  "sandbox/adr019/attendance/checkin": Record<string, unknown>;
  "sandbox/adr019/attendance/issue": Record<string, unknown>;
  "sandbox/adr020/videos/create": Record<string, unknown>;
  "sandbox/adr020/videos/transcode": Record<string, unknown>;
  "sandbox/catalog/ingest": Record<string, unknown>;
  "sandbox/catalog/takedown": Record<string, unknown>;
  "sandbox/federation/activity/publish": Record<string, unknown>;
  "sandbox/federation/activity/withdraw": Record<string, unknown>;
  "sandbox/federation/fasp/register": Record<string, unknown>;
  "sandbox/pilot/config": Record<string, unknown>;
  "sandbox/pilot/requests/create": Record<string, unknown>;
  "sandbox/pilot/requests/decide": Record<string, unknown>;
  "superset/abac/evaluate": Record<string, unknown>;
  "superset/abac/policies": Record<string, unknown>;
  "superset/abac/policies/assign": Record<string, unknown>;
  "superset/abac/policies/delete": Record<string, unknown>;
  "superset/abac/policies/simulate": Record<string, unknown>;
  "superset/abac/policies/unassign": Record<string, unknown>;
  "superset/age-assurance": Record<string, unknown>;
  "superset/age-assurance/override": Record<string, unknown>;
  "superset/age-assurance/regions": Record<string, unknown>;
  "superset/articles": Record<string, unknown>;
  "superset/channels": Record<string, unknown>;
  "superset/channels/burn": Record<string, unknown>;
  "superset/channels/posts": Record<string, unknown>;
  "superset/cidr/rules": Record<string, unknown>;
  "superset/cidr/rules/delete": Record<string, unknown>;
  "superset/decisions/actions/search": Record<string, unknown>;
  "superset/filters": Record<string, unknown>;
  "superset/future-ports/probe": Record<string, unknown>;
  "superset/groups": Record<string, unknown>;
  "superset/groups/delete": Record<string, unknown>;
  "superset/groups/members": Record<string, unknown>;
  "superset/guests/grant": Record<string, unknown>;
  "superset/guests/revoke": Record<string, unknown>;
  "superset/guests/verify-access": Record<string, unknown>;
  "superset/links/revoke": Record<string, unknown>;
  "superset/links/verify": Record<string, unknown>;
  "superset/oauth/pkce/authorize": Record<string, unknown>;
  "superset/oauth/pkce/token": Record<string, unknown>;
  "superset/passkeys/assert": Record<string, unknown>;
  "superset/passkeys/challenge": Record<string, unknown>;
  "superset/passkeys/login/challenge": Record<string, unknown>;
  "superset/passkeys/login/verify": Record<string, unknown>;
  "superset/passkeys/register": Record<string, unknown>;
  "superset/passkeys/revoke": Record<string, unknown>;
  "superset/pins": Record<string, unknown>;
  "superset/pins/delete": Record<string, unknown>;
  "superset/presence": Record<string, unknown>;
  "superset/properties/fields": Record<string, unknown>;
  "superset/properties/groups": Record<string, unknown>;
  "superset/properties/values": Record<string, unknown>;
  "superset/rbac/assign": Record<string, unknown>;
  "superset/rbac/schemes": Record<string, unknown>;
  "superset/realtime/ticket": Record<string, unknown>;
  "superset/safelink/inspect": Record<string, unknown>;
  "superset/sessions/link": Record<string, unknown>;
  "superset/sessions/switch": Record<string, unknown>;
  "superset/sessions/unlink": Record<string, unknown>;
}

export interface ProxyPostResponseMap {
  "articles/coauthors/invite": Record<string, unknown>;
  "articles/coauthors/remove": Record<string, unknown>;
  "articles/coauthors/respond": Record<string, unknown>;
  "articles/context-notes/create": Record<string, unknown>;
  "articles/context-notes/moderate": Record<string, unknown>;
  "articles/create": Record<string, unknown>;
  "articles/delete": Record<string, unknown>;
  "articles/preview": Record<string, unknown>;
  "articles/series/upsert": Record<string, unknown>;
  "articles/update": Record<string, unknown>;
  "auth/consent": Record<string, unknown>;
  "auth/email/change": Record<string, unknown>;
  "auth/email/verify": Record<string, unknown>;
  "auth/otp/issue": Record<string, unknown>;
  "auth/otp/verify": Record<string, unknown>;
  "auth/register": Record<string, unknown>;
  "auth/session/revoke": RevokeResponse;
  "auth/session/revoke-all": RevokeResponse;
  "auth/session/signin": Record<string, unknown>;
  "community/bookmarks/delete": Record<string, unknown>;
  "community/bookmarks/reorder": Record<string, unknown>;
  "community/bookmarks/upsert": Record<string, unknown>;
  "community/bots/create": Record<string, unknown>;
  "community/bots/post": Record<string, unknown>;
  "community/bots/rotate-token": Record<string, unknown>;
  "community/bots/toggle": Record<string, unknown>;
  "community/categories/delete": Record<string, unknown>;
  "community/categories/order": Record<string, unknown>;
  "community/categories/upsert": Record<string, unknown>;
  "community/channels/create": Record<string, unknown>;
  "community/channels/dm": Record<string, unknown>;
  "community/channels/members/invite": Record<string, unknown>;
  "community/channels/members/kick": Record<string, unknown>;
  "community/channels/members/role": Record<string, unknown>;
  "community/channels/posts/acknowledge": Record<string, unknown>;
  "community/channels/posts/burn": Record<string, unknown>;
  "community/channels/posts/create": Record<string, unknown>;
  "community/channels/posts/edit": Record<string, unknown>;
  "community/channels/posts/pin": Record<string, unknown>;
  "community/channels/posts/priority": Record<string, unknown>;
  "community/channels/posts/restore": Record<string, unknown>;
  "community/channels/posts/reveal": Record<string, unknown>;
  "community/channels/read": Record<string, unknown>;
  "community/channels/typing": Record<string, unknown>;
  "community/channels/update": Record<string, unknown>;
  "community/commands/delete": Record<string, unknown>;
  "community/commands/execute": Record<string, unknown>;
  "community/commands/upsert": Record<string, unknown>;
  "community/comments": Record<string, unknown>;
  "community/comments/accept": Record<string, unknown>;
  "community/dm/request": Record<string, unknown>;
  "community/dm/respond": Record<string, unknown>;
  "community/dm/send": Record<string, unknown>;
  "community/drafts/delete": Record<string, unknown>;
  "community/drafts/upsert": Record<string, unknown>;
  "community/emojis/create": Record<string, unknown>;
  "community/emojis/delete": Record<string, unknown>;
  "community/feed/bookmarks/toggle": Record<string, unknown>;
  "community/feed/likes/toggle": Record<string, unknown>;
  "community/feed/polls/create": Record<string, unknown>;
  "community/feed/polls/skip": Record<string, unknown>;
  "community/feed/polls/vote": Record<string, unknown>;
  "community/feed/posts/create": Record<string, unknown>;
  "community/feed/posts/delete": Record<string, unknown>;
  "community/feed/posts/edit": Record<string, unknown>;
  "community/feed/quotes/approve": Record<string, unknown>;
  "community/feed/quotes/detach": Record<string, unknown>;
  "community/feed/reposts/toggle": Record<string, unknown>;
  "community/feed/surveys/create": Record<string, unknown>;
  "community/feed/surveys/respond": Record<string, unknown>;
  "community/feed/threadgate": Record<string, unknown>;
  "community/follow": Record<string, unknown>;
  "community/join-requests/create": Record<string, unknown>;
  "community/join-requests/decide": Record<string, unknown>;
  "community/join-requests/withdraw": Record<string, unknown>;
  "community/newsletter": Record<string, unknown>;
  "community/oauth/apps/upsert": Record<string, unknown>;
  "community/oauth/authorize": Record<string, unknown>;
  "community/oauth/revoke": Record<string, unknown>;
  "community/oauth/token": Record<string, unknown>;
  "community/polls": Record<string, unknown>;
  "community/polls/vote": Record<string, unknown>;
  "community/posts": Record<string, unknown>;
  "community/reactions/toggle": Record<string, unknown>;
  "community/reminders/complete": Record<string, unknown>;
  "community/reminders/create": Record<string, unknown>;
  "community/scheduled-posts/cancel": Record<string, unknown>;
  "community/scheduled-posts/create": Record<string, unknown>;
  "community/spaces/join": Record<string, unknown>;
  "community/spaces/leave": Record<string, unknown>;
  "community/spaces/members/manage": Record<string, unknown>;
  "community/spaces/upsert": Record<string, unknown>;
  "credits/credits": Record<string, unknown>;
  "credits/credits/corroborate": Record<string, unknown>;
  "credits/credits/dispute": Record<string, unknown>;
  "credits/fan-profile": Record<string, unknown>;
  "credits/orgs": Record<string, unknown>;
  "credits/orgs/leads/status": Record<string, unknown>;
  "credits/orgs/leads/submit": Record<string, unknown>;
  "credits/orgs/members/invite": Record<string, unknown>;
  "credits/orgs/members/respond": Record<string, unknown>;
  "credits/orgs/role-group": Record<string, unknown>;
  "credits/orgs/showcases/delete": Record<string, unknown>;
  "credits/orgs/showcases/upsert": Record<string, unknown>;
  "credits/passkeys": Record<string, unknown>;
  "credits/transfers": Record<string, unknown>;
  "credits/transfers/accept": Record<string, unknown>;
  "credits/transfers/finalize": Record<string, unknown>;
  "discovery/collections/delete": Record<string, unknown>;
  "discovery/collections/items": Record<string, unknown>;
  "discovery/collections/upsert": Record<string, unknown>;
  "discovery/feeds/configs/delete": Record<string, unknown>;
  "discovery/feeds/configs/upsert": Record<string, unknown>;
  "discovery/links/create": Record<string, unknown>;
  "discovery/og-card/labels": Record<string, unknown>;
  "discovery/og-card/self-sensitivity": Record<string, unknown>;
  "discovery/safelink/check": Record<string, unknown>;
  "discovery/safelink/rules": Record<string, unknown>;
  "discovery/starter-packs/bulk-follow": Record<string, unknown>;
  "discovery/starter-packs/delete": Record<string, unknown>;
  "discovery/starter-packs/upsert": Record<string, unknown>;
  "engagements/docs/create": Record<string, unknown>;
  "engagements/docs/folder": Record<string, unknown>;
  "engagements/docs/move": Record<string, unknown>;
  "engagements/docs/preview-page": Record<string, unknown>;
  "engagements/docs/preview-token": Record<string, unknown>;
  "engagements/docs/reveal-trace": Record<string, unknown>;
  "engagements/docs/version": Record<string, unknown>;
  "engagements/docs/watermark-pdf": Record<string, unknown>;
  "engagements/engagements/deadline": Record<string, unknown>;
  "engagements/engagements/steps": Record<string, unknown>;
  "engagements/members/authorize": Record<string, unknown>;
  "engagements/members/revoke": Record<string, unknown>;
  "engagements/offers/accept": Record<string, unknown>;
  "engagements/offers/draft": Record<string, unknown>;
  "engagements/offers/issue": Record<string, unknown>;
  "engagements/seb/handoff": Record<string, unknown>;
  "engagements/seb/handoff/consume": Record<string, unknown>;
  "engagements/tasks": Record<string, unknown>;
  "engagements/tasks/dependency": Record<string, unknown>;
  "engagements/tasks/status": Record<string, unknown>;
  "engagements/vacancies/headcount": Record<string, unknown>;
  "engagements/vault/assets/preview": Record<string, unknown>;
  "engagements/vault/assets/upload": Record<string, unknown>;
  "engagements/vault/board/edges": Record<string, unknown>;
  "engagements/vault/board/nodes": Record<string, unknown>;
  "engagements/vault/board/nodes/delete": Record<string, unknown>;
  "engagements/vault/daily-digest": Record<string, unknown>;
  "engagements/vault/nsfw-incidents/decide": Record<string, unknown>;
  "engagements/vault/policy": Record<string, unknown>;
  "engagements/vault/policy/consent": Record<string, unknown>;
  "engagements/vault/sessions/heartbeat": Record<string, unknown>;
  "engagements/vault/sessions/revoke": Record<string, unknown>;
  "engagements/vault/sessions/start": Record<string, unknown>;
  "engagements/vault/workflow/init": Record<string, unknown>;
  "engagements/vault/workflow/step": Record<string, unknown>;
  "events/alerts": Record<string, unknown>;
  "events/create": Record<string, unknown>;
  "events/podcasts/ingest": Record<string, unknown>;
  "events/podcasts/upsert": Record<string, unknown>;
  "events/rsvp": Record<string, unknown>;
  "events/sessions/delete": Record<string, unknown>;
  "events/sessions/upsert": Record<string, unknown>;
  "events/takedown": Record<string, unknown>;
  "governance/budget": Record<string, unknown>;
  "governance/incidents/leak": Record<string, unknown>;
  "governance/incidents/resolve": Record<string, unknown>;
  "governance/moderation/appeal": Record<string, unknown>;
  "governance/moderation/appeal/decide": Record<string, unknown>;
  "governance/moderation/hide": Record<string, unknown>;
  "governance/privacy/export/complete": Record<string, unknown>;
  "governance/privacy/requests": Record<string, unknown>;
  "governance/privacy/retention": Record<string, unknown>;
  "governance/rate-limit/check": Record<string, unknown>;
  "governance/release/approve": Record<string, unknown>;
  "governance/release/gate": Record<string, unknown>;
  "governance/release/revoke": Record<string, unknown>;
  "governance/whistleblower/lookup": Record<string, unknown>;
  "governance/whistleblower/report": Record<string, unknown>;
  "hiring/applications/consent": Record<string, unknown>;
  "hiring/applications/decide": Record<string, unknown>;
  "hiring/applications/submit": Record<string, unknown>;
  "hiring/applications/withdraw": Record<string, unknown>;
  "hiring/availability": Record<string, unknown>;
  "hiring/delegates/grant": Record<string, unknown>;
  "hiring/delegates/revoke": Record<string, unknown>;
  "hiring/interviews/cancel": Record<string, unknown>;
  "hiring/interviews/reschedule": Record<string, unknown>;
  "hiring/interviews/schedule": Record<string, unknown>;
  "hiring/messages/read": Record<string, unknown>;
  "hiring/messages/send": InquiryMessage;
  "hiring/notifications/preferences": Record<string, unknown>;
  "hiring/notifications/read": Record<string, unknown>;
  "hiring/plans": Record<string, unknown>;
  "hiring/plans/migrate": Record<string, unknown>;
  "hiring/qualifications/claim": Record<string, unknown>;
  "hiring/qualifications/review": Record<string, unknown>;
  "hiring/vault/create": Record<string, unknown>;
  "hiring/vault/grant": Record<string, unknown>;
  "hiring/vault/revoke": Record<string, unknown>;
  "marketplace/disputes": Record<string, unknown>;
  "marketplace/enquiries": Record<string, unknown>;
  "marketplace/enquiries/respond": Record<string, unknown>;
  "marketplace/holds": Record<string, unknown>;
  "marketplace/listings": Record<string, unknown>;
  "marketplace/listings/transition": Record<string, unknown>;
  "media/delete": {
    deleted: boolean;
    mediaId: string;
  };
  "media/metadata/update": {
    media: MediaItem;
  };
  "media/uploads/abort": {
    ok: boolean;
    sessionId: string;
    status: "ABORTED";
  };
  "media/uploads/assemble": {
    mediaId: string;
    ok: boolean;
    processingStatus: string;
    scanStatus: string;
    sessionId: string;
    sha256: string;
  };
  "media/uploads/chunk": PutChunkResponse;
  "media/uploads/init": UploadSession;
  "moderation/classify": Record<string, unknown>;
  "moderation/compliance/jobs/create": Record<string, unknown>;
  "moderation/domain-blocks/delete": Record<string, unknown>;
  "moderation/domain-blocks/import.csv": Record<string, unknown>;
  "moderation/domain-blocks/upsert": Record<string, unknown>;
  "moderation/email/unsubscribe": Record<string, unknown>;
  "moderation/filters/delete": Record<string, unknown>;
  "moderation/filters/upsert": Record<string, unknown>;
  "moderation/flags/create": Record<string, unknown>;
  "moderation/flags/decide": Record<string, unknown>;
  "moderation/labelers/subscribe": Record<string, unknown>;
  "moderation/labelers/unsubscribe": Record<string, unknown>;
  "moderation/mod-lists/delete": Record<string, unknown>;
  "moderation/mod-lists/upsert": Record<string, unknown>;
  "moderation/notifications/deliver": Record<string, unknown>;
  "moderation/notifications/policy": Record<string, unknown>;
  "moderation/notifications/read": Record<string, unknown>;
  "moderation/notifications/requests/accept": Record<string, unknown>;
  "moderation/notifications/requests/dismiss": Record<string, unknown>;
  "moderation/push/subscribe": Record<string, unknown>;
  "moderation/push/test": Record<string, unknown>;
  "moderation/push/unsubscribe": Record<string, unknown>;
  "moderation/retention/upsert": Record<string, unknown>;
  "moderation/thread-mutes/toggle": Record<string, unknown>;
  "moderation/warnings/appeal": Record<string, unknown>;
  "moderation/warnings/appeal/decide": Record<string, unknown>;
  "moderation/warnings/issue": Record<string, unknown>;
  "moderation/webhooks/delete": Record<string, unknown>;
  "moderation/webhooks/test": Record<string, unknown>;
  "moderation/webhooks/upsert": Record<string, unknown>;
  "moderation/worker/dlq/discard": {
    discarded?: boolean;
    dlq?: Record<string, unknown>;
    ok?: boolean;
  };
  "moderation/worker/dlq/replay": {
    dlq?: Record<string, unknown>;
    ok?: boolean;
    replayed?: boolean;
    requeuedJobId?: string | null;
  };
  "opportunities/admin/review": Record<string, unknown>;
  "opportunities/assessments/appeal": Record<string, unknown>;
  "opportunities/assessments/appeal/decide": Record<string, unknown>;
  "opportunities/assessments/attempt": Record<string, unknown>;
  "opportunities/assessments/evaluate": Record<string, unknown>;
  "opportunities/assessments/room-invite": Record<string, unknown>;
  "opportunities/assessments/room-open": Record<string, unknown>;
  "opportunities/assessments/tasks": Record<string, unknown>;
  "opportunities/assessments/watermark": Record<string, unknown>;
  "opportunities/create": Record<string, unknown>;
  "opportunities/drafts": Record<string, unknown>;
  "opportunities/drafts/submit": Record<string, unknown>;
  "opportunities/projects": Record<string, unknown>;
  "opportunities/projects/episodes": Record<string, unknown>;
  "opportunities/transition": Record<string, unknown>;
  "pilot/cohorts": Record<string, unknown>;
  "pilot/cohorts/enroll": Record<string, unknown>;
  "pilot/cohorts/freeze": Record<string, unknown>;
  "pilot/cohorts/reversal": Record<string, unknown>;
  "pilot/cohorts/score": Record<string, unknown>;
  "pilot/costs": Record<string, unknown>;
  "pilot/recovery-checks": Record<string, unknown>;
  "prodops/attendance": Record<string, unknown>;
  "prodops/autosave": AutosaveDraft;
  "prodops/baseline": Record<string, unknown>;
  "prodops/budgets": Record<string, unknown>;
  "prodops/doc-approvals": Record<string, unknown>;
  "prodops/doc-approvals/decide": Record<string, unknown>;
  "prodops/expenses": Record<string, unknown>;
  "prodops/expenses/approve": Record<string, unknown>;
  "prodops/expenses/receipt": Record<string, unknown>;
  "prodops/expenses/receipt/view": Record<string, unknown>;
  "prodops/lookbook": Record<string, unknown>;
  "profile/availability": Record<string, unknown>;
  "profile/badge": Record<string, unknown>;
  "profile/badge/review": Record<string, unknown>;
  "profile/block": Record<string, unknown>;
  "profile/crafts/details": Record<string, unknown>;
  "profile/create": Record<string, unknown>;
  "profile/credential": Record<string, unknown>;
  "profile/handles/rename": Record<string, unknown>;
  "profile/handles/reserve": Record<string, unknown>;
  "profile/help/case": Record<string, unknown>;
  "profile/onboarding/step": Record<string, unknown>;
  "profile/portfolio": Record<string, unknown>;
  "profile/portfolio/reel": Record<string, unknown>;
  "profile/portfolio/review": Record<string, unknown>;
  "profile/safety/report": Record<string, unknown>;
  "profile/skills": Record<string, unknown>;
  "profile/taxonomy/admin": Record<string, unknown>;
  "sandbox/adr012/escrow/hold": Record<string, unknown>;
  "sandbox/adr012/escrow/transition": Record<string, unknown>;
  "sandbox/adr012/investments/create": Record<string, unknown>;
  "sandbox/adr012/invoices/create": Record<string, unknown>;
  "sandbox/adr012/invoices/pay": Record<string, unknown>;
  "sandbox/adr012/sponsors/create": Record<string, unknown>;
  "sandbox/adr012/tickets/purchase": Record<string, unknown>;
  "sandbox/adr012/tickets/refund": Record<string, unknown>;
  "sandbox/adr019/attendance/checkin": Record<string, unknown>;
  "sandbox/adr019/attendance/issue": Record<string, unknown>;
  "sandbox/adr020/videos/create": Record<string, unknown>;
  "sandbox/adr020/videos/transcode": Record<string, unknown>;
  "sandbox/catalog/ingest": Record<string, unknown>;
  "sandbox/catalog/takedown": Record<string, unknown>;
  "sandbox/federation/activity/publish": Record<string, unknown>;
  "sandbox/federation/activity/withdraw": Record<string, unknown>;
  "sandbox/federation/fasp/register": Record<string, unknown>;
  "sandbox/pilot/config": Record<string, unknown>;
  "sandbox/pilot/requests/create": Record<string, unknown>;
  "sandbox/pilot/requests/decide": Record<string, unknown>;
  "superset/abac/evaluate": Record<string, unknown>;
  "superset/abac/policies": Record<string, unknown>;
  "superset/abac/policies/assign": Record<string, unknown>;
  "superset/abac/policies/delete": Record<string, unknown>;
  "superset/abac/policies/simulate": Record<string, unknown>;
  "superset/abac/policies/unassign": Record<string, unknown>;
  "superset/age-assurance": Record<string, unknown>;
  "superset/age-assurance/override": Record<string, unknown>;
  "superset/age-assurance/regions": Record<string, unknown>;
  "superset/articles": Record<string, unknown>;
  "superset/channels": Record<string, unknown>;
  "superset/channels/burn": Record<string, unknown>;
  "superset/channels/posts": Record<string, unknown>;
  "superset/cidr/rules": Record<string, unknown>;
  "superset/cidr/rules/delete": Record<string, unknown>;
  "superset/decisions/actions/search": Record<string, unknown>;
  "superset/filters": Record<string, unknown>;
  "superset/future-ports/probe": Record<string, unknown>;
  "superset/groups": Record<string, unknown>;
  "superset/groups/delete": Record<string, unknown>;
  "superset/groups/members": Record<string, unknown>;
  "superset/guests/grant": Record<string, unknown>;
  "superset/guests/revoke": Record<string, unknown>;
  "superset/guests/verify-access": Record<string, unknown>;
  "superset/links/revoke": Record<string, unknown>;
  "superset/links/verify": Record<string, unknown>;
  "superset/oauth/pkce/authorize": Record<string, unknown>;
  "superset/oauth/pkce/token": Record<string, unknown>;
  "superset/passkeys/assert": Record<string, unknown>;
  "superset/passkeys/challenge": Record<string, unknown>;
  "superset/passkeys/login/challenge": Record<string, unknown>;
  "superset/passkeys/login/verify": Record<string, unknown>;
  "superset/passkeys/register": Record<string, unknown>;
  "superset/passkeys/revoke": Record<string, unknown>;
  "superset/pins": Record<string, unknown>;
  "superset/pins/delete": Record<string, unknown>;
  "superset/presence": Record<string, unknown>;
  "superset/properties/fields": Record<string, unknown>;
  "superset/properties/groups": Record<string, unknown>;
  "superset/properties/values": Record<string, unknown>;
  "superset/rbac/assign": Record<string, unknown>;
  "superset/rbac/schemes": Record<string, unknown>;
  "superset/realtime/ticket": Record<string, unknown>;
  "superset/safelink/inspect": Record<string, unknown>;
  "superset/sessions/link": Record<string, unknown>;
  "superset/sessions/switch": Record<string, unknown>;
  "superset/sessions/unlink": Record<string, unknown>;
}

export function appendQueryString<P extends ProxyApiEndpoint>(
  path: P,
  query?: ApiQueryParams,
): P | `${P}?${string}` {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export function createTypedApiClient(requestFn: TypedRequestFn) {
  return {
    articles: {
      postCoauthorsInvite: <T = ProxyPostResponseMap["articles/coauthors/invite"]>(body?: ProxyPostRequestMap["articles/coauthors/invite"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/coauthors/invite", { ...options, method: 'POST', body: body ?? {} }),
      postCoauthorsRemove: <T = ProxyPostResponseMap["articles/coauthors/remove"]>(body?: ProxyPostRequestMap["articles/coauthors/remove"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/coauthors/remove", { ...options, method: 'POST', body: body ?? {} }),
      postCoauthorsRespond: <T = ProxyPostResponseMap["articles/coauthors/respond"]>(body?: ProxyPostRequestMap["articles/coauthors/respond"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/coauthors/respond", { ...options, method: 'POST', body: body ?? {} }),
      getContextNotes: <T = ProxyGetResponseMap["articles/context-notes"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/context-notes", query), { ...options, method: 'GET' }),
      postContextNotesCreate: <T = ProxyPostResponseMap["articles/context-notes/create"]>(body?: ProxyPostRequestMap["articles/context-notes/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/context-notes/create", { ...options, method: 'POST', body: body ?? {} }),
      postContextNotesModerate: <T = ProxyPostResponseMap["articles/context-notes/moderate"]>(body?: ProxyPostRequestMap["articles/context-notes/moderate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/context-notes/moderate", { ...options, method: 'POST', body: body ?? {} }),
      postCreate: <T = ProxyPostResponseMap["articles/create"]>(body?: ProxyPostRequestMap["articles/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/create", { ...options, method: 'POST', body: body ?? {} }),
      postDelete: <T = ProxyPostResponseMap["articles/delete"]>(body?: ProxyPostRequestMap["articles/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/delete", { ...options, method: 'POST', body: body ?? {} }),
      getDetail: <T = ProxyGetResponseMap["articles/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/detail", query), { ...options, method: 'GET' }),
      getFeedAtom: <T = ProxyGetResponseMap["articles/feed.atom"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/feed.atom", query), { ...options, method: 'GET' }),
      getFeedRss: <T = ProxyGetResponseMap["articles/feed.rss"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/feed.rss", query), { ...options, method: 'GET' }),
      getList: <T = ProxyGetResponseMap["articles/list"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/list", query), { ...options, method: 'GET' }),
      getOpenapiJson: <T = ProxyGetResponseMap["articles/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/openapi.json", query), { ...options, method: 'GET' }),
      getOrgs: <T = ProxyGetResponseMap["articles/orgs"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/orgs", query), { ...options, method: 'GET' }),
      postPreview: <T = ProxyPostResponseMap["articles/preview"]>(body?: ProxyPostRequestMap["articles/preview"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/preview", { ...options, method: 'POST', body: body ?? {} }),
      getSeries: <T = ProxyGetResponseMap["articles/series"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("articles/series", query), { ...options, method: 'GET' }),
      postSeriesUpsert: <T = ProxyPostResponseMap["articles/series/upsert"]>(body?: ProxyPostRequestMap["articles/series/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/series/upsert", { ...options, method: 'POST', body: body ?? {} }),
      postUpdate: <T = ProxyPostResponseMap["articles/update"]>(body?: ProxyPostRequestMap["articles/update"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("articles/update", { ...options, method: 'POST', body: body ?? {} }),
    },
    auth: {
      postConsent: <T = ProxyPostResponseMap["auth/consent"]>(body?: ProxyPostRequestMap["auth/consent"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/consent", { ...options, method: 'POST', body: body ?? {} }),
      postEmailChange: <T = ProxyPostResponseMap["auth/email/change"]>(body?: ProxyPostRequestMap["auth/email/change"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/email/change", { ...options, method: 'POST', body: body ?? {} }),
      postEmailVerify: <T = ProxyPostResponseMap["auth/email/verify"]>(body?: ProxyPostRequestMap["auth/email/verify"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/email/verify", { ...options, method: 'POST', body: body ?? {} }),
      getMe: <T = ProxyGetResponseMap["auth/me"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("auth/me", query), { ...options, method: 'GET' }),
      getOpenapiJson: <T = ProxyGetResponseMap["auth/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("auth/openapi.json", query), { ...options, method: 'GET' }),
      postOtpIssue: <T = ProxyPostResponseMap["auth/otp/issue"]>(body?: ProxyPostRequestMap["auth/otp/issue"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/otp/issue", { ...options, method: 'POST', body: body ?? {} }),
      postOtpVerify: <T = ProxyPostResponseMap["auth/otp/verify"]>(body?: ProxyPostRequestMap["auth/otp/verify"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/otp/verify", { ...options, method: 'POST', body: body ?? {} }),
      postRegister: <T = ProxyPostResponseMap["auth/register"]>(body?: ProxyPostRequestMap["auth/register"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/register", { ...options, method: 'POST', body: body ?? {} }),
      getSecurityEvents: <T = ProxyGetResponseMap["auth/security-events"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("auth/security-events", query), { ...options, method: 'GET' }),
      postSessionRevoke: <T = ProxyPostResponseMap["auth/session/revoke"]>(body?: ProxyPostRequestMap["auth/session/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/session/revoke", { ...options, method: 'POST', body: body ?? {} }),
      postSessionRevokeAll: <T = ProxyPostResponseMap["auth/session/revoke-all"]>(body?: ProxyPostRequestMap["auth/session/revoke-all"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/session/revoke-all", { ...options, method: 'POST', body: body ?? {} }),
      postSessionSignin: <T = ProxyPostResponseMap["auth/session/signin"]>(body?: ProxyPostRequestMap["auth/session/signin"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("auth/session/signin", { ...options, method: 'POST', body: body ?? {} }),
    },
    community: {
      getBookmarks: <T = ProxyGetResponseMap["community/bookmarks"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/bookmarks", query), { ...options, method: 'GET' }),
      postBookmarksDelete: <T = ProxyPostResponseMap["community/bookmarks/delete"]>(body?: ProxyPostRequestMap["community/bookmarks/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/bookmarks/delete", { ...options, method: 'POST', body: body ?? {} }),
      postBookmarksReorder: <T = ProxyPostResponseMap["community/bookmarks/reorder"]>(body?: ProxyPostRequestMap["community/bookmarks/reorder"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/bookmarks/reorder", { ...options, method: 'POST', body: body ?? {} }),
      postBookmarksUpsert: <T = ProxyPostResponseMap["community/bookmarks/upsert"]>(body?: ProxyPostRequestMap["community/bookmarks/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/bookmarks/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getBots: <T = ProxyGetResponseMap["community/bots"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/bots", query), { ...options, method: 'GET' }),
      postBotsCreate: <T = ProxyPostResponseMap["community/bots/create"]>(body?: ProxyPostRequestMap["community/bots/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/bots/create", { ...options, method: 'POST', body: body ?? {} }),
      postBotsPost: <T = ProxyPostResponseMap["community/bots/post"]>(body?: ProxyPostRequestMap["community/bots/post"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/bots/post", { ...options, method: 'POST', body: body ?? {} }),
      postBotsRotateToken: <T = ProxyPostResponseMap["community/bots/rotate-token"]>(body?: ProxyPostRequestMap["community/bots/rotate-token"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/bots/rotate-token", { ...options, method: 'POST', body: body ?? {} }),
      postBotsToggle: <T = ProxyPostResponseMap["community/bots/toggle"]>(body?: ProxyPostRequestMap["community/bots/toggle"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/bots/toggle", { ...options, method: 'POST', body: body ?? {} }),
      getCategories: <T = ProxyGetResponseMap["community/categories"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/categories", query), { ...options, method: 'GET' }),
      postCategoriesDelete: <T = ProxyPostResponseMap["community/categories/delete"]>(body?: ProxyPostRequestMap["community/categories/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/categories/delete", { ...options, method: 'POST', body: body ?? {} }),
      postCategoriesOrder: <T = ProxyPostResponseMap["community/categories/order"]>(body?: ProxyPostRequestMap["community/categories/order"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/categories/order", { ...options, method: 'POST', body: body ?? {} }),
      postCategoriesUpsert: <T = ProxyPostResponseMap["community/categories/upsert"]>(body?: ProxyPostRequestMap["community/categories/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/categories/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getChannels: <T = ProxyGetResponseMap["community/channels"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/channels", query), { ...options, method: 'GET' }),
      postChannelsCreate: <T = ProxyPostResponseMap["community/channels/create"]>(body?: ProxyPostRequestMap["community/channels/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/create", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsDm: <T = ProxyPostResponseMap["community/channels/dm"]>(body?: ProxyPostRequestMap["community/channels/dm"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/dm", { ...options, method: 'POST', body: body ?? {} }),
      getChannelsMembers: <T = ProxyGetResponseMap["community/channels/members"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/channels/members", query), { ...options, method: 'GET' }),
      postChannelsMembersInvite: <T = ProxyPostResponseMap["community/channels/members/invite"]>(body?: ProxyPostRequestMap["community/channels/members/invite"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/members/invite", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsMembersKick: <T = ProxyPostResponseMap["community/channels/members/kick"]>(body?: ProxyPostRequestMap["community/channels/members/kick"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/members/kick", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsMembersRole: <T = ProxyPostResponseMap["community/channels/members/role"]>(body?: ProxyPostRequestMap["community/channels/members/role"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/members/role", { ...options, method: 'POST', body: body ?? {} }),
      getChannelsPosts: <T = ProxyGetResponseMap["community/channels/posts"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/channels/posts", query), { ...options, method: 'GET' }),
      postChannelsPostsAcknowledge: <T = ProxyPostResponseMap["community/channels/posts/acknowledge"]>(body?: ProxyPostRequestMap["community/channels/posts/acknowledge"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/acknowledge", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsPostsBurn: <T = ProxyPostResponseMap["community/channels/posts/burn"]>(body?: ProxyPostRequestMap["community/channels/posts/burn"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/burn", { ...options, method: 'POST', body: body ?? {} }),
      getChannelsPostsBurnAudit: <T = ProxyGetResponseMap["community/channels/posts/burn-audit"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/channels/posts/burn-audit", query), { ...options, method: 'GET' }),
      postChannelsPostsCreate: <T = ProxyPostResponseMap["community/channels/posts/create"]>(body?: ProxyPostRequestMap["community/channels/posts/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/create", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsPostsEdit: <T = ProxyPostResponseMap["community/channels/posts/edit"]>(body?: ProxyPostRequestMap["community/channels/posts/edit"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/edit", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsPostsPin: <T = ProxyPostResponseMap["community/channels/posts/pin"]>(body?: ProxyPostRequestMap["community/channels/posts/pin"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/pin", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsPostsPriority: <T = ProxyPostResponseMap["community/channels/posts/priority"]>(body?: ProxyPostRequestMap["community/channels/posts/priority"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/priority", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsPostsRestore: <T = ProxyPostResponseMap["community/channels/posts/restore"]>(body?: ProxyPostRequestMap["community/channels/posts/restore"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/restore", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsPostsReveal: <T = ProxyPostResponseMap["community/channels/posts/reveal"]>(body?: ProxyPostRequestMap["community/channels/posts/reveal"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/posts/reveal", { ...options, method: 'POST', body: body ?? {} }),
      getChannelsPostsRevisions: <T = ProxyGetResponseMap["community/channels/posts/revisions"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/channels/posts/revisions", query), { ...options, method: 'GET' }),
      postChannelsRead: <T = ProxyPostResponseMap["community/channels/read"]>(body?: ProxyPostRequestMap["community/channels/read"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/read", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsTyping: <T = ProxyPostResponseMap["community/channels/typing"]>(body?: ProxyPostRequestMap["community/channels/typing"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/typing", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsUpdate: <T = ProxyPostResponseMap["community/channels/update"]>(body?: ProxyPostRequestMap["community/channels/update"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/channels/update", { ...options, method: 'POST', body: body ?? {} }),
      getCommands: <T = ProxyGetResponseMap["community/commands"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/commands", query), { ...options, method: 'GET' }),
      postCommandsDelete: <T = ProxyPostResponseMap["community/commands/delete"]>(body?: ProxyPostRequestMap["community/commands/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/commands/delete", { ...options, method: 'POST', body: body ?? {} }),
      postCommandsExecute: <T = ProxyPostResponseMap["community/commands/execute"]>(body?: ProxyPostRequestMap["community/commands/execute"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/commands/execute", { ...options, method: 'POST', body: body ?? {} }),
      postCommandsUpsert: <T = ProxyPostResponseMap["community/commands/upsert"]>(body?: ProxyPostRequestMap["community/commands/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/commands/upsert", { ...options, method: 'POST', body: body ?? {} }),
      postComments: <T = ProxyPostResponseMap["community/comments"]>(body?: ProxyPostRequestMap["community/comments"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/comments", { ...options, method: 'POST', body: body ?? {} }),
      postCommentsAccept: <T = ProxyPostResponseMap["community/comments/accept"]>(body?: ProxyPostRequestMap["community/comments/accept"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/comments/accept", { ...options, method: 'POST', body: body ?? {} }),
      postDmRequest: <T = ProxyPostResponseMap["community/dm/request"]>(body?: ProxyPostRequestMap["community/dm/request"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/dm/request", { ...options, method: 'POST', body: body ?? {} }),
      postDmRespond: <T = ProxyPostResponseMap["community/dm/respond"]>(body?: ProxyPostRequestMap["community/dm/respond"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/dm/respond", { ...options, method: 'POST', body: body ?? {} }),
      postDmSend: <T = ProxyPostResponseMap["community/dm/send"]>(body?: ProxyPostRequestMap["community/dm/send"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/dm/send", { ...options, method: 'POST', body: body ?? {} }),
      getDrafts: <T = ProxyGetResponseMap["community/drafts"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/drafts", query), { ...options, method: 'GET' }),
      postDraftsDelete: <T = ProxyPostResponseMap["community/drafts/delete"]>(body?: ProxyPostRequestMap["community/drafts/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/drafts/delete", { ...options, method: 'POST', body: body ?? {} }),
      postDraftsUpsert: <T = ProxyPostResponseMap["community/drafts/upsert"]>(body?: ProxyPostRequestMap["community/drafts/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/drafts/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getEmojis: <T = ProxyGetResponseMap["community/emojis"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/emojis", query), { ...options, method: 'GET' }),
      postEmojisCreate: <T = ProxyPostResponseMap["community/emojis/create"]>(body?: ProxyPostRequestMap["community/emojis/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/emojis/create", { ...options, method: 'POST', body: body ?? {} }),
      postEmojisDelete: <T = ProxyPostResponseMap["community/emojis/delete"]>(body?: ProxyPostRequestMap["community/emojis/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/emojis/delete", { ...options, method: 'POST', body: body ?? {} }),
      getFeed: <T = ProxyGetResponseMap["community/feed"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed", query), { ...options, method: 'GET' }),
      getFeedBookmarks: <T = ProxyGetResponseMap["community/feed/bookmarks"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed/bookmarks", query), { ...options, method: 'GET' }),
      postFeedBookmarksToggle: <T = ProxyPostResponseMap["community/feed/bookmarks/toggle"]>(body?: ProxyPostRequestMap["community/feed/bookmarks/toggle"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/bookmarks/toggle", { ...options, method: 'POST', body: body ?? {} }),
      postFeedLikesToggle: <T = ProxyPostResponseMap["community/feed/likes/toggle"]>(body?: ProxyPostRequestMap["community/feed/likes/toggle"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/likes/toggle", { ...options, method: 'POST', body: body ?? {} }),
      getFeedPolls: <T = ProxyGetResponseMap["community/feed/polls"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed/polls", query), { ...options, method: 'GET' }),
      postFeedPollsCreate: <T = ProxyPostResponseMap["community/feed/polls/create"]>(body?: ProxyPostRequestMap["community/feed/polls/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/polls/create", { ...options, method: 'POST', body: body ?? {} }),
      postFeedPollsSkip: <T = ProxyPostResponseMap["community/feed/polls/skip"]>(body?: ProxyPostRequestMap["community/feed/polls/skip"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/polls/skip", { ...options, method: 'POST', body: body ?? {} }),
      postFeedPollsVote: <T = ProxyPostResponseMap["community/feed/polls/vote"]>(body?: ProxyPostRequestMap["community/feed/polls/vote"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/polls/vote", { ...options, method: 'POST', body: body ?? {} }),
      getFeedPost: <T = ProxyGetResponseMap["community/feed/post"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed/post", query), { ...options, method: 'GET' }),
      postFeedPostsCreate: <T = ProxyPostResponseMap["community/feed/posts/create"]>(body?: ProxyPostRequestMap["community/feed/posts/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/posts/create", { ...options, method: 'POST', body: body ?? {} }),
      postFeedPostsDelete: <T = ProxyPostResponseMap["community/feed/posts/delete"]>(body?: ProxyPostRequestMap["community/feed/posts/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/posts/delete", { ...options, method: 'POST', body: body ?? {} }),
      postFeedPostsEdit: <T = ProxyPostResponseMap["community/feed/posts/edit"]>(body?: ProxyPostRequestMap["community/feed/posts/edit"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/posts/edit", { ...options, method: 'POST', body: body ?? {} }),
      getFeedPostsRevisions: <T = ProxyGetResponseMap["community/feed/posts/revisions"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed/posts/revisions", query), { ...options, method: 'GET' }),
      getFeedQuotes: <T = ProxyGetResponseMap["community/feed/quotes"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed/quotes", query), { ...options, method: 'GET' }),
      postFeedQuotesApprove: <T = ProxyPostResponseMap["community/feed/quotes/approve"]>(body?: ProxyPostRequestMap["community/feed/quotes/approve"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/quotes/approve", { ...options, method: 'POST', body: body ?? {} }),
      postFeedQuotesDetach: <T = ProxyPostResponseMap["community/feed/quotes/detach"]>(body?: ProxyPostRequestMap["community/feed/quotes/detach"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/quotes/detach", { ...options, method: 'POST', body: body ?? {} }),
      postFeedRepostsToggle: <T = ProxyPostResponseMap["community/feed/reposts/toggle"]>(body?: ProxyPostRequestMap["community/feed/reposts/toggle"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/reposts/toggle", { ...options, method: 'POST', body: body ?? {} }),
      getFeedSurveys: <T = ProxyGetResponseMap["community/feed/surveys"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed/surveys", query), { ...options, method: 'GET' }),
      postFeedSurveysCreate: <T = ProxyPostResponseMap["community/feed/surveys/create"]>(body?: ProxyPostRequestMap["community/feed/surveys/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/surveys/create", { ...options, method: 'POST', body: body ?? {} }),
      postFeedSurveysRespond: <T = ProxyPostResponseMap["community/feed/surveys/respond"]>(body?: ProxyPostRequestMap["community/feed/surveys/respond"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/surveys/respond", { ...options, method: 'POST', body: body ?? {} }),
      postFeedThreadgate: <T = ProxyPostResponseMap["community/feed/threadgate"]>(body?: ProxyPostRequestMap["community/feed/threadgate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/feed/threadgate", { ...options, method: 'POST', body: body ?? {} }),
      getFeedTimeline: <T = ProxyGetResponseMap["community/feed/timeline"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/feed/timeline", query), { ...options, method: 'GET' }),
      postFollow: <T = ProxyPostResponseMap["community/follow"]>(body?: ProxyPostRequestMap["community/follow"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/follow", { ...options, method: 'POST', body: body ?? {} }),
      getJoinRequests: <T = ProxyGetResponseMap["community/join-requests"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/join-requests", query), { ...options, method: 'GET' }),
      postJoinRequestsCreate: <T = ProxyPostResponseMap["community/join-requests/create"]>(body?: ProxyPostRequestMap["community/join-requests/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/join-requests/create", { ...options, method: 'POST', body: body ?? {} }),
      postJoinRequestsDecide: <T = ProxyPostResponseMap["community/join-requests/decide"]>(body?: ProxyPostRequestMap["community/join-requests/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/join-requests/decide", { ...options, method: 'POST', body: body ?? {} }),
      postJoinRequestsWithdraw: <T = ProxyPostResponseMap["community/join-requests/withdraw"]>(body?: ProxyPostRequestMap["community/join-requests/withdraw"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/join-requests/withdraw", { ...options, method: 'POST', body: body ?? {} }),
      postNewsletter: <T = ProxyPostResponseMap["community/newsletter"]>(body?: ProxyPostRequestMap["community/newsletter"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/newsletter", { ...options, method: 'POST', body: body ?? {} }),
      getOauthApps: <T = ProxyGetResponseMap["community/oauth/apps"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/oauth/apps", query), { ...options, method: 'GET' }),
      postOauthAppsUpsert: <T = ProxyPostResponseMap["community/oauth/apps/upsert"]>(body?: ProxyPostRequestMap["community/oauth/apps/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/oauth/apps/upsert", { ...options, method: 'POST', body: body ?? {} }),
      postOauthAuthorize: <T = ProxyPostResponseMap["community/oauth/authorize"]>(body?: ProxyPostRequestMap["community/oauth/authorize"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/oauth/authorize", { ...options, method: 'POST', body: body ?? {} }),
      getOauthConsentInfo: <T = ProxyGetResponseMap["community/oauth/consent/info"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/oauth/consent/info", query), { ...options, method: 'GET' }),
      postOauthRevoke: <T = ProxyPostResponseMap["community/oauth/revoke"]>(body?: ProxyPostRequestMap["community/oauth/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/oauth/revoke", { ...options, method: 'POST', body: body ?? {} }),
      postOauthToken: <T = ProxyPostResponseMap["community/oauth/token"]>(body?: ProxyPostRequestMap["community/oauth/token"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/oauth/token", { ...options, method: 'POST', body: body ?? {} }),
      getOauthUserinfo: <T = ProxyGetResponseMap["community/oauth/userinfo"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/oauth/userinfo", query), { ...options, method: 'GET' }),
      getOpenapiJson: <T = ProxyGetResponseMap["community/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/openapi.json", query), { ...options, method: 'GET' }),
      postPolls: <T = ProxyPostResponseMap["community/polls"]>(body?: ProxyPostRequestMap["community/polls"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/polls", { ...options, method: 'POST', body: body ?? {} }),
      postPollsVote: <T = ProxyPostResponseMap["community/polls/vote"]>(body?: ProxyPostRequestMap["community/polls/vote"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/polls/vote", { ...options, method: 'POST', body: body ?? {} }),
      postPosts: <T = ProxyPostResponseMap["community/posts"]>(body?: ProxyPostRequestMap["community/posts"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/posts", { ...options, method: 'POST', body: body ?? {} }),
      postReactionsToggle: <T = ProxyPostResponseMap["community/reactions/toggle"]>(body?: ProxyPostRequestMap["community/reactions/toggle"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/reactions/toggle", { ...options, method: 'POST', body: body ?? {} }),
      getReminders: <T = ProxyGetResponseMap["community/reminders"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/reminders", query), { ...options, method: 'GET' }),
      postRemindersComplete: <T = ProxyPostResponseMap["community/reminders/complete"]>(body?: ProxyPostRequestMap["community/reminders/complete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/reminders/complete", { ...options, method: 'POST', body: body ?? {} }),
      postRemindersCreate: <T = ProxyPostResponseMap["community/reminders/create"]>(body?: ProxyPostRequestMap["community/reminders/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/reminders/create", { ...options, method: 'POST', body: body ?? {} }),
      getScheduledPosts: <T = ProxyGetResponseMap["community/scheduled-posts"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/scheduled-posts", query), { ...options, method: 'GET' }),
      postScheduledPostsCancel: <T = ProxyPostResponseMap["community/scheduled-posts/cancel"]>(body?: ProxyPostRequestMap["community/scheduled-posts/cancel"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/scheduled-posts/cancel", { ...options, method: 'POST', body: body ?? {} }),
      postScheduledPostsCreate: <T = ProxyPostResponseMap["community/scheduled-posts/create"]>(body?: ProxyPostRequestMap["community/scheduled-posts/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/scheduled-posts/create", { ...options, method: 'POST', body: body ?? {} }),
      getSpaces: <T = ProxyGetResponseMap["community/spaces"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/spaces", query), { ...options, method: 'GET' }),
      getSpacesDetail: <T = ProxyGetResponseMap["community/spaces/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("community/spaces/detail", query), { ...options, method: 'GET' }),
      postSpacesJoin: <T = ProxyPostResponseMap["community/spaces/join"]>(body?: ProxyPostRequestMap["community/spaces/join"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/spaces/join", { ...options, method: 'POST', body: body ?? {} }),
      postSpacesLeave: <T = ProxyPostResponseMap["community/spaces/leave"]>(body?: ProxyPostRequestMap["community/spaces/leave"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/spaces/leave", { ...options, method: 'POST', body: body ?? {} }),
      postSpacesMembersManage: <T = ProxyPostResponseMap["community/spaces/members/manage"]>(body?: ProxyPostRequestMap["community/spaces/members/manage"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/spaces/members/manage", { ...options, method: 'POST', body: body ?? {} }),
      postSpacesUpsert: <T = ProxyPostResponseMap["community/spaces/upsert"]>(body?: ProxyPostRequestMap["community/spaces/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("community/spaces/upsert", { ...options, method: 'POST', body: body ?? {} }),
    },
    credits: {
      getCredits: <T = ProxyGetResponseMap["credits/credits"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/credits", query), { ...options, method: 'GET' }),
      postCredits: <T = ProxyPostResponseMap["credits/credits"]>(body?: ProxyPostRequestMap["credits/credits"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/credits", { ...options, method: 'POST', body: body ?? {} }),
      postCreditsCorroborate: <T = ProxyPostResponseMap["credits/credits/corroborate"]>(body?: ProxyPostRequestMap["credits/credits/corroborate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/credits/corroborate", { ...options, method: 'POST', body: body ?? {} }),
      postCreditsDispute: <T = ProxyPostResponseMap["credits/credits/dispute"]>(body?: ProxyPostRequestMap["credits/credits/dispute"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/credits/dispute", { ...options, method: 'POST', body: body ?? {} }),
      postFanProfile: <T = ProxyPostResponseMap["credits/fan-profile"]>(body?: ProxyPostRequestMap["credits/fan-profile"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/fan-profile", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["credits/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/openapi.json", query), { ...options, method: 'GET' }),
      getOrgs: <T = ProxyGetResponseMap["credits/orgs"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/orgs", query), { ...options, method: 'GET' }),
      postOrgs: <T = ProxyPostResponseMap["credits/orgs"]>(body?: ProxyPostRequestMap["credits/orgs"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs", { ...options, method: 'POST', body: body ?? {} }),
      getOrgsLeadsInbox: <T = ProxyGetResponseMap["credits/orgs/leads/inbox"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/orgs/leads/inbox", query), { ...options, method: 'GET' }),
      postOrgsLeadsStatus: <T = ProxyPostResponseMap["credits/orgs/leads/status"]>(body?: ProxyPostRequestMap["credits/orgs/leads/status"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs/leads/status", { ...options, method: 'POST', body: body ?? {} }),
      postOrgsLeadsSubmit: <T = ProxyPostResponseMap["credits/orgs/leads/submit"]>(body?: ProxyPostRequestMap["credits/orgs/leads/submit"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs/leads/submit", { ...options, method: 'POST', body: body ?? {} }),
      postOrgsMembersInvite: <T = ProxyPostResponseMap["credits/orgs/members/invite"]>(body?: ProxyPostRequestMap["credits/orgs/members/invite"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs/members/invite", { ...options, method: 'POST', body: body ?? {} }),
      postOrgsMembersRespond: <T = ProxyPostResponseMap["credits/orgs/members/respond"]>(body?: ProxyPostRequestMap["credits/orgs/members/respond"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs/members/respond", { ...options, method: 'POST', body: body ?? {} }),
      postOrgsRoleGroup: <T = ProxyPostResponseMap["credits/orgs/role-group"]>(body?: ProxyPostRequestMap["credits/orgs/role-group"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs/role-group", { ...options, method: 'POST', body: body ?? {} }),
      getOrgsShowcases: <T = ProxyGetResponseMap["credits/orgs/showcases"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/orgs/showcases", query), { ...options, method: 'GET' }),
      postOrgsShowcasesDelete: <T = ProxyPostResponseMap["credits/orgs/showcases/delete"]>(body?: ProxyPostRequestMap["credits/orgs/showcases/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs/showcases/delete", { ...options, method: 'POST', body: body ?? {} }),
      getOrgsShowcasesDetail: <T = ProxyGetResponseMap["credits/orgs/showcases/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/orgs/showcases/detail", query), { ...options, method: 'GET' }),
      postOrgsShowcasesUpsert: <T = ProxyPostResponseMap["credits/orgs/showcases/upsert"]>(body?: ProxyPostRequestMap["credits/orgs/showcases/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/orgs/showcases/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getPasskeys: <T = ProxyGetResponseMap["credits/passkeys"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/passkeys", query), { ...options, method: 'GET' }),
      postPasskeys: <T = ProxyPostResponseMap["credits/passkeys"]>(body?: ProxyPostRequestMap["credits/passkeys"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/passkeys", { ...options, method: 'POST', body: body ?? {} }),
      getPublic: <T = ProxyGetResponseMap["credits/public"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("credits/public", query), { ...options, method: 'GET' }),
      postTransfers: <T = ProxyPostResponseMap["credits/transfers"]>(body?: ProxyPostRequestMap["credits/transfers"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/transfers", { ...options, method: 'POST', body: body ?? {} }),
      postTransfersAccept: <T = ProxyPostResponseMap["credits/transfers/accept"]>(body?: ProxyPostRequestMap["credits/transfers/accept"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/transfers/accept", { ...options, method: 'POST', body: body ?? {} }),
      postTransfersFinalize: <T = ProxyPostResponseMap["credits/transfers/finalize"]>(body?: ProxyPostRequestMap["credits/transfers/finalize"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("credits/transfers/finalize", { ...options, method: 'POST', body: body ?? {} }),
    },
    discovery: {
      getWellKnownAppleAppSiteAssociation: <T = ProxyGetResponseMap["discovery/.well-known/apple-app-site-association"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/.well-known/apple-app-site-association", query), { ...options, method: 'GET' }),
      getWellKnownAssetlinksJson: <T = ProxyGetResponseMap["discovery/.well-known/assetlinks.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/.well-known/assetlinks.json", query), { ...options, method: 'GET' }),
      getWellKnownAtprotoDid: <T = ProxyGetResponseMap["discovery/.well-known/atproto-did"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/.well-known/atproto-did", query), { ...options, method: 'GET' }),
      getCollections: <T = ProxyGetResponseMap["discovery/collections"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/collections", query), { ...options, method: 'GET' }),
      postCollectionsDelete: <T = ProxyPostResponseMap["discovery/collections/delete"]>(body?: ProxyPostRequestMap["discovery/collections/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/collections/delete", { ...options, method: 'POST', body: body ?? {} }),
      getCollectionsDetail: <T = ProxyGetResponseMap["discovery/collections/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/collections/detail", query), { ...options, method: 'GET' }),
      postCollectionsItems: <T = ProxyPostResponseMap["discovery/collections/items"]>(body?: ProxyPostRequestMap["discovery/collections/items"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/collections/items", { ...options, method: 'POST', body: body ?? {} }),
      postCollectionsUpsert: <T = ProxyPostResponseMap["discovery/collections/upsert"]>(body?: ProxyPostRequestMap["discovery/collections/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/collections/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getFeedsConfigs: <T = ProxyGetResponseMap["discovery/feeds/configs"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/feeds/configs", query), { ...options, method: 'GET' }),
      postFeedsConfigsDelete: <T = ProxyPostResponseMap["discovery/feeds/configs/delete"]>(body?: ProxyPostRequestMap["discovery/feeds/configs/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/feeds/configs/delete", { ...options, method: 'POST', body: body ?? {} }),
      postFeedsConfigsUpsert: <T = ProxyPostResponseMap["discovery/feeds/configs/upsert"]>(body?: ProxyPostRequestMap["discovery/feeds/configs/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/feeds/configs/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getFeedsRun: <T = ProxyGetResponseMap["discovery/feeds/run"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/feeds/run", query), { ...options, method: 'GET' }),
      postLinksCreate: <T = ProxyPostResponseMap["discovery/links/create"]>(body?: ProxyPostRequestMap["discovery/links/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/links/create", { ...options, method: 'POST', body: body ?? {} }),
      getLinksResolve: <T = ProxyGetResponseMap["discovery/links/resolve"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/links/resolve", query), { ...options, method: 'GET' }),
      getOembed: <T = ProxyGetResponseMap["discovery/oembed"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/oembed", query), { ...options, method: 'GET' }),
      getOgCard: <T = ProxyGetResponseMap["discovery/og-card"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/og-card", query), { ...options, method: 'GET' }),
      postOgCardLabels: <T = ProxyPostResponseMap["discovery/og-card/labels"]>(body?: ProxyPostRequestMap["discovery/og-card/labels"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/og-card/labels", { ...options, method: 'POST', body: body ?? {} }),
      postOgCardSelfSensitivity: <T = ProxyPostResponseMap["discovery/og-card/self-sensitivity"]>(body?: ProxyPostRequestMap["discovery/og-card/self-sensitivity"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/og-card/self-sensitivity", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["discovery/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/openapi.json", query), { ...options, method: 'GET' }),
      getSafelinkCheck: <T = ProxyGetResponseMap["discovery/safelink/check"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/safelink/check", query), { ...options, method: 'GET' }),
      postSafelinkCheck: <T = ProxyPostResponseMap["discovery/safelink/check"]>(body?: ProxyPostRequestMap["discovery/safelink/check"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/safelink/check", { ...options, method: 'POST', body: body ?? {} }),
      getSafelinkRules: <T = ProxyGetResponseMap["discovery/safelink/rules"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/safelink/rules", query), { ...options, method: 'GET' }),
      postSafelinkRules: <T = ProxyPostResponseMap["discovery/safelink/rules"]>(body?: ProxyPostRequestMap["discovery/safelink/rules"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/safelink/rules", { ...options, method: 'POST', body: body ?? {} }),
      getSearch: <T = ProxyGetResponseMap["discovery/search"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/search", query), { ...options, method: 'GET' }),
      getStarterPacks: <T = ProxyGetResponseMap["discovery/starter-packs"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/starter-packs", query), { ...options, method: 'GET' }),
      postStarterPacksBulkFollow: <T = ProxyPostResponseMap["discovery/starter-packs/bulk-follow"]>(body?: ProxyPostRequestMap["discovery/starter-packs/bulk-follow"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/starter-packs/bulk-follow", { ...options, method: 'POST', body: body ?? {} }),
      postStarterPacksDelete: <T = ProxyPostResponseMap["discovery/starter-packs/delete"]>(body?: ProxyPostRequestMap["discovery/starter-packs/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/starter-packs/delete", { ...options, method: 'POST', body: body ?? {} }),
      getStarterPacksDetail: <T = ProxyGetResponseMap["discovery/starter-packs/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/starter-packs/detail", query), { ...options, method: 'GET' }),
      getStarterPacksQr: <T = ProxyGetResponseMap["discovery/starter-packs/qr"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/starter-packs/qr", query), { ...options, method: 'GET' }),
      postStarterPacksUpsert: <T = ProxyPostResponseMap["discovery/starter-packs/upsert"]>(body?: ProxyPostRequestMap["discovery/starter-packs/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("discovery/starter-packs/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getTrends: <T = ProxyGetResponseMap["discovery/trends"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("discovery/trends", query), { ...options, method: 'GET' }),
    },
    engagements: {
      getAudit: <T = ProxyGetResponseMap["engagements/audit"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/audit", query), { ...options, method: 'GET' }),
      getCapabilityMatrix: <T = ProxyGetResponseMap["engagements/capability-matrix"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/capability-matrix", query), { ...options, method: 'GET' }),
      getDashboard: <T = ProxyGetResponseMap["engagements/dashboard"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/dashboard", query), { ...options, method: 'GET' }),
      getDocs: <T = ProxyGetResponseMap["engagements/docs"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/docs", query), { ...options, method: 'GET' }),
      postDocsCreate: <T = ProxyPostResponseMap["engagements/docs/create"]>(body?: ProxyPostRequestMap["engagements/docs/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/create", { ...options, method: 'POST', body: body ?? {} }),
      postDocsFolder: <T = ProxyPostResponseMap["engagements/docs/folder"]>(body?: ProxyPostRequestMap["engagements/docs/folder"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/folder", { ...options, method: 'POST', body: body ?? {} }),
      postDocsMove: <T = ProxyPostResponseMap["engagements/docs/move"]>(body?: ProxyPostRequestMap["engagements/docs/move"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/move", { ...options, method: 'POST', body: body ?? {} }),
      postDocsPreviewPage: <T = ProxyPostResponseMap["engagements/docs/preview-page"]>(body?: ProxyPostRequestMap["engagements/docs/preview-page"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/preview-page", { ...options, method: 'POST', body: body ?? {} }),
      postDocsPreviewToken: <T = ProxyPostResponseMap["engagements/docs/preview-token"]>(body?: ProxyPostRequestMap["engagements/docs/preview-token"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/preview-token", { ...options, method: 'POST', body: body ?? {} }),
      postDocsRevealTrace: <T = ProxyPostResponseMap["engagements/docs/reveal-trace"]>(body?: ProxyPostRequestMap["engagements/docs/reveal-trace"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/reveal-trace", { ...options, method: 'POST', body: body ?? {} }),
      postDocsVersion: <T = ProxyPostResponseMap["engagements/docs/version"]>(body?: ProxyPostRequestMap["engagements/docs/version"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/version", { ...options, method: 'POST', body: body ?? {} }),
      getDocsVersions: <T = ProxyGetResponseMap["engagements/docs/versions"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/docs/versions", query), { ...options, method: 'GET' }),
      postDocsWatermarkPdf: <T = ProxyPostResponseMap["engagements/docs/watermark-pdf"]>(body?: ProxyPostRequestMap["engagements/docs/watermark-pdf"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/docs/watermark-pdf", { ...options, method: 'POST', body: body ?? {} }),
      getEngagements: <T = ProxyGetResponseMap["engagements/engagements"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/engagements", query), { ...options, method: 'GET' }),
      postEngagementsDeadline: <T = ProxyPostResponseMap["engagements/engagements/deadline"]>(body?: ProxyPostRequestMap["engagements/engagements/deadline"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/engagements/deadline", { ...options, method: 'POST', body: body ?? {} }),
      getEngagementsDetail: <T = ProxyGetResponseMap["engagements/engagements/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/engagements/detail", query), { ...options, method: 'GET' }),
      postEngagementsSteps: <T = ProxyPostResponseMap["engagements/engagements/steps"]>(body?: ProxyPostRequestMap["engagements/engagements/steps"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/engagements/steps", { ...options, method: 'POST', body: body ?? {} }),
      getMembers: <T = ProxyGetResponseMap["engagements/members"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/members", query), { ...options, method: 'GET' }),
      postMembersAuthorize: <T = ProxyPostResponseMap["engagements/members/authorize"]>(body?: ProxyPostRequestMap["engagements/members/authorize"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/members/authorize", { ...options, method: 'POST', body: body ?? {} }),
      postMembersRevoke: <T = ProxyPostResponseMap["engagements/members/revoke"]>(body?: ProxyPostRequestMap["engagements/members/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/members/revoke", { ...options, method: 'POST', body: body ?? {} }),
      getOffers: <T = ProxyGetResponseMap["engagements/offers"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/offers", query), { ...options, method: 'GET' }),
      postOffersAccept: <T = ProxyPostResponseMap["engagements/offers/accept"]>(body?: ProxyPostRequestMap["engagements/offers/accept"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/offers/accept", { ...options, method: 'POST', body: body ?? {} }),
      getOffersDetail: <T = ProxyGetResponseMap["engagements/offers/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/offers/detail", query), { ...options, method: 'GET' }),
      postOffersDraft: <T = ProxyPostResponseMap["engagements/offers/draft"]>(body?: ProxyPostRequestMap["engagements/offers/draft"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/offers/draft", { ...options, method: 'POST', body: body ?? {} }),
      postOffersIssue: <T = ProxyPostResponseMap["engagements/offers/issue"]>(body?: ProxyPostRequestMap["engagements/offers/issue"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/offers/issue", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["engagements/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/openapi.json", query), { ...options, method: 'GET' }),
      getRoster: <T = ProxyGetResponseMap["engagements/roster"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/roster", query), { ...options, method: 'GET' }),
      getSebConfig: <T = ProxyGetResponseMap["engagements/seb/config"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/seb/config", query), { ...options, method: 'GET' }),
      postSebHandoff: <T = ProxyPostResponseMap["engagements/seb/handoff"]>(body?: ProxyPostRequestMap["engagements/seb/handoff"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/seb/handoff", { ...options, method: 'POST', body: body ?? {} }),
      postSebHandoffConsume: <T = ProxyPostResponseMap["engagements/seb/handoff/consume"]>(body?: ProxyPostRequestMap["engagements/seb/handoff/consume"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/seb/handoff/consume", { ...options, method: 'POST', body: body ?? {} }),
      postTasks: <T = ProxyPostResponseMap["engagements/tasks"]>(body?: ProxyPostRequestMap["engagements/tasks"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/tasks", { ...options, method: 'POST', body: body ?? {} }),
      postTasksDependency: <T = ProxyPostResponseMap["engagements/tasks/dependency"]>(body?: ProxyPostRequestMap["engagements/tasks/dependency"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/tasks/dependency", { ...options, method: 'POST', body: body ?? {} }),
      getTasksList: <T = ProxyGetResponseMap["engagements/tasks/list"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/tasks/list", query), { ...options, method: 'GET' }),
      postTasksStatus: <T = ProxyPostResponseMap["engagements/tasks/status"]>(body?: ProxyPostRequestMap["engagements/tasks/status"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/tasks/status", { ...options, method: 'POST', body: body ?? {} }),
      getVacanciesDetail: <T = ProxyGetResponseMap["engagements/vacancies/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vacancies/detail", query), { ...options, method: 'GET' }),
      postVacanciesHeadcount: <T = ProxyPostResponseMap["engagements/vacancies/headcount"]>(body?: ProxyPostRequestMap["engagements/vacancies/headcount"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vacancies/headcount", { ...options, method: 'POST', body: body ?? {} }),
      getVaultAnalytics: <T = ProxyGetResponseMap["engagements/vault/analytics"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/analytics", query), { ...options, method: 'GET' }),
      getVaultAssets: <T = ProxyGetResponseMap["engagements/vault/assets"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/assets", query), { ...options, method: 'GET' }),
      postVaultAssetsPreview: <T = ProxyPostResponseMap["engagements/vault/assets/preview"]>(body?: ProxyPostRequestMap["engagements/vault/assets/preview"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/assets/preview", { ...options, method: 'POST', body: body ?? {} }),
      postVaultAssetsUpload: <T = ProxyPostResponseMap["engagements/vault/assets/upload"]>(body?: ProxyPostRequestMap["engagements/vault/assets/upload"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/assets/upload", { ...options, method: 'POST', body: body ?? {} }),
      getVaultBoard: <T = ProxyGetResponseMap["engagements/vault/board"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/board", query), { ...options, method: 'GET' }),
      postVaultBoardEdges: <T = ProxyPostResponseMap["engagements/vault/board/edges"]>(body?: ProxyPostRequestMap["engagements/vault/board/edges"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/board/edges", { ...options, method: 'POST', body: body ?? {} }),
      postVaultBoardNodes: <T = ProxyPostResponseMap["engagements/vault/board/nodes"]>(body?: ProxyPostRequestMap["engagements/vault/board/nodes"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/board/nodes", { ...options, method: 'POST', body: body ?? {} }),
      postVaultBoardNodesDelete: <T = ProxyPostResponseMap["engagements/vault/board/nodes/delete"]>(body?: ProxyPostRequestMap["engagements/vault/board/nodes/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/board/nodes/delete", { ...options, method: 'POST', body: body ?? {} }),
      postVaultDailyDigest: <T = ProxyPostResponseMap["engagements/vault/daily-digest"]>(body?: ProxyPostRequestMap["engagements/vault/daily-digest"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/daily-digest", { ...options, method: 'POST', body: body ?? {} }),
      getVaultHiringAdvisory: <T = ProxyGetResponseMap["engagements/vault/hiring-advisory"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/hiring-advisory", query), { ...options, method: 'GET' }),
      getVaultNsfwIncidents: <T = ProxyGetResponseMap["engagements/vault/nsfw-incidents"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/nsfw-incidents", query), { ...options, method: 'GET' }),
      postVaultNsfwIncidentsDecide: <T = ProxyPostResponseMap["engagements/vault/nsfw-incidents/decide"]>(body?: ProxyPostRequestMap["engagements/vault/nsfw-incidents/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/nsfw-incidents/decide", { ...options, method: 'POST', body: body ?? {} }),
      getVaultPolicy: <T = ProxyGetResponseMap["engagements/vault/policy"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/policy", query), { ...options, method: 'GET' }),
      postVaultPolicy: <T = ProxyPostResponseMap["engagements/vault/policy"]>(body?: ProxyPostRequestMap["engagements/vault/policy"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/policy", { ...options, method: 'POST', body: body ?? {} }),
      postVaultPolicyConsent: <T = ProxyPostResponseMap["engagements/vault/policy/consent"]>(body?: ProxyPostRequestMap["engagements/vault/policy/consent"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/policy/consent", { ...options, method: 'POST', body: body ?? {} }),
      getVaultSearch: <T = ProxyGetResponseMap["engagements/vault/search"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/search", query), { ...options, method: 'GET' }),
      getVaultSessions: <T = ProxyGetResponseMap["engagements/vault/sessions"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/sessions", query), { ...options, method: 'GET' }),
      postVaultSessionsHeartbeat: <T = ProxyPostResponseMap["engagements/vault/sessions/heartbeat"]>(body?: ProxyPostRequestMap["engagements/vault/sessions/heartbeat"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/sessions/heartbeat", { ...options, method: 'POST', body: body ?? {} }),
      postVaultSessionsRevoke: <T = ProxyPostResponseMap["engagements/vault/sessions/revoke"]>(body?: ProxyPostRequestMap["engagements/vault/sessions/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/sessions/revoke", { ...options, method: 'POST', body: body ?? {} }),
      postVaultSessionsStart: <T = ProxyPostResponseMap["engagements/vault/sessions/start"]>(body?: ProxyPostRequestMap["engagements/vault/sessions/start"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/sessions/start", { ...options, method: 'POST', body: body ?? {} }),
      getVaultWorkflow: <T = ProxyGetResponseMap["engagements/vault/workflow"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/workflow", query), { ...options, method: 'GET' }),
      postVaultWorkflowInit: <T = ProxyPostResponseMap["engagements/vault/workflow/init"]>(body?: ProxyPostRequestMap["engagements/vault/workflow/init"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/workflow/init", { ...options, method: 'POST', body: body ?? {} }),
      postVaultWorkflowStep: <T = ProxyPostResponseMap["engagements/vault/workflow/step"]>(body?: ProxyPostRequestMap["engagements/vault/workflow/step"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("engagements/vault/workflow/step", { ...options, method: 'POST', body: body ?? {} }),
      getVaultWorkflowTemplates: <T = ProxyGetResponseMap["engagements/vault/workflow/templates"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("engagements/vault/workflow/templates", query), { ...options, method: 'GET' }),
    },
    events: {
      postAlerts: <T = ProxyPostResponseMap["events/alerts"]>(body?: ProxyPostRequestMap["events/alerts"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/alerts", { ...options, method: 'POST', body: body ?? {} }),
      getCatalogGates: <T = ProxyGetResponseMap["events/catalog-gates"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/catalog-gates", query), { ...options, method: 'GET' }),
      getCatalogIngestRuns: <T = ProxyGetResponseMap["events/catalog-ingest-runs"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/catalog-ingest-runs", query), { ...options, method: 'GET' }),
      postCreate: <T = ProxyPostResponseMap["events/create"]>(body?: ProxyPostRequestMap["events/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/create", { ...options, method: 'POST', body: body ?? {} }),
      getDetail: <T = ProxyGetResponseMap["events/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/detail", query), { ...options, method: 'GET' }),
      getIcs: <T = ProxyGetResponseMap["events/ics"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/ics", query), { ...options, method: 'GET' }),
      getList: <T = ProxyGetResponseMap["events/list"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/list", query), { ...options, method: 'GET' }),
      getOpenapiJson: <T = ProxyGetResponseMap["events/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/openapi.json", query), { ...options, method: 'GET' }),
      getPodcasts: <T = ProxyGetResponseMap["events/podcasts"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/podcasts", query), { ...options, method: 'GET' }),
      getPodcastsDetail: <T = ProxyGetResponseMap["events/podcasts/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("events/podcasts/detail", query), { ...options, method: 'GET' }),
      postPodcastsIngest: <T = ProxyPostResponseMap["events/podcasts/ingest"]>(body?: ProxyPostRequestMap["events/podcasts/ingest"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/podcasts/ingest", { ...options, method: 'POST', body: body ?? {} }),
      postPodcastsUpsert: <T = ProxyPostResponseMap["events/podcasts/upsert"]>(body?: ProxyPostRequestMap["events/podcasts/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/podcasts/upsert", { ...options, method: 'POST', body: body ?? {} }),
      postRsvp: <T = ProxyPostResponseMap["events/rsvp"]>(body?: ProxyPostRequestMap["events/rsvp"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/rsvp", { ...options, method: 'POST', body: body ?? {} }),
      postSessionsDelete: <T = ProxyPostResponseMap["events/sessions/delete"]>(body?: ProxyPostRequestMap["events/sessions/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/sessions/delete", { ...options, method: 'POST', body: body ?? {} }),
      postSessionsUpsert: <T = ProxyPostResponseMap["events/sessions/upsert"]>(body?: ProxyPostRequestMap["events/sessions/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/sessions/upsert", { ...options, method: 'POST', body: body ?? {} }),
      postTakedown: <T = ProxyPostResponseMap["events/takedown"]>(body?: ProxyPostRequestMap["events/takedown"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("events/takedown", { ...options, method: 'POST', body: body ?? {} }),
    },
    governance: {
      getBudget: <T = ProxyGetResponseMap["governance/budget"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/budget", query), { ...options, method: 'GET' }),
      postBudget: <T = ProxyPostResponseMap["governance/budget"]>(body?: ProxyPostRequestMap["governance/budget"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/budget", { ...options, method: 'POST', body: body ?? {} }),
      getCapabilities: <T = ProxyGetResponseMap["governance/capabilities"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/capabilities", query), { ...options, method: 'GET' }),
      getIncidents: <T = ProxyGetResponseMap["governance/incidents"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/incidents", query), { ...options, method: 'GET' }),
      postIncidentsLeak: <T = ProxyPostResponseMap["governance/incidents/leak"]>(body?: ProxyPostRequestMap["governance/incidents/leak"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/incidents/leak", { ...options, method: 'POST', body: body ?? {} }),
      postIncidentsResolve: <T = ProxyPostResponseMap["governance/incidents/resolve"]>(body?: ProxyPostRequestMap["governance/incidents/resolve"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/incidents/resolve", { ...options, method: 'POST', body: body ?? {} }),
      postModerationAppeal: <T = ProxyPostResponseMap["governance/moderation/appeal"]>(body?: ProxyPostRequestMap["governance/moderation/appeal"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/moderation/appeal", { ...options, method: 'POST', body: body ?? {} }),
      postModerationAppealDecide: <T = ProxyPostResponseMap["governance/moderation/appeal/decide"]>(body?: ProxyPostRequestMap["governance/moderation/appeal/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/moderation/appeal/decide", { ...options, method: 'POST', body: body ?? {} }),
      getModerationCases: <T = ProxyGetResponseMap["governance/moderation/cases"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/moderation/cases", query), { ...options, method: 'GET' }),
      postModerationHide: <T = ProxyPostResponseMap["governance/moderation/hide"]>(body?: ProxyPostRequestMap["governance/moderation/hide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/moderation/hide", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["governance/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/openapi.json", query), { ...options, method: 'GET' }),
      postPrivacyExportComplete: <T = ProxyPostResponseMap["governance/privacy/export/complete"]>(body?: ProxyPostRequestMap["governance/privacy/export/complete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/privacy/export/complete", { ...options, method: 'POST', body: body ?? {} }),
      getPrivacyRequests: <T = ProxyGetResponseMap["governance/privacy/requests"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/privacy/requests", query), { ...options, method: 'GET' }),
      postPrivacyRequests: <T = ProxyPostResponseMap["governance/privacy/requests"]>(body?: ProxyPostRequestMap["governance/privacy/requests"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/privacy/requests", { ...options, method: 'POST', body: body ?? {} }),
      postPrivacyRetention: <T = ProxyPostResponseMap["governance/privacy/retention"]>(body?: ProxyPostRequestMap["governance/privacy/retention"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/privacy/retention", { ...options, method: 'POST', body: body ?? {} }),
      postRateLimitCheck: <T = ProxyPostResponseMap["governance/rate-limit/check"]>(body?: ProxyPostRequestMap["governance/rate-limit/check"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/rate-limit/check", { ...options, method: 'POST', body: body ?? {} }),
      postReleaseApprove: <T = ProxyPostResponseMap["governance/release/approve"]>(body?: ProxyPostRequestMap["governance/release/approve"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/release/approve", { ...options, method: 'POST', body: body ?? {} }),
      getReleaseCheck: <T = ProxyGetResponseMap["governance/release/check"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/release/check", query), { ...options, method: 'GET' }),
      postReleaseGate: <T = ProxyPostResponseMap["governance/release/gate"]>(body?: ProxyPostRequestMap["governance/release/gate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/release/gate", { ...options, method: 'POST', body: body ?? {} }),
      postReleaseRevoke: <T = ProxyPostResponseMap["governance/release/revoke"]>(body?: ProxyPostRequestMap["governance/release/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/release/revoke", { ...options, method: 'POST', body: body ?? {} }),
      getTransparency: <T = ProxyGetResponseMap["governance/transparency"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/transparency", query), { ...options, method: 'GET' }),
      postWhistleblowerLookup: <T = ProxyPostResponseMap["governance/whistleblower/lookup"]>(body?: ProxyPostRequestMap["governance/whistleblower/lookup"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/whistleblower/lookup", { ...options, method: 'POST', body: body ?? {} }),
      getWhistleblowerQueue: <T = ProxyGetResponseMap["governance/whistleblower/queue"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("governance/whistleblower/queue", query), { ...options, method: 'GET' }),
      postWhistleblowerReport: <T = ProxyPostResponseMap["governance/whistleblower/report"]>(body?: ProxyPostRequestMap["governance/whistleblower/report"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("governance/whistleblower/report", { ...options, method: 'POST', body: body ?? {} }),
    },
    hiring: {
      getApplications: <T = ProxyGetResponseMap["hiring/applications"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/applications", query), { ...options, method: 'GET' }),
      postApplicationsConsent: <T = ProxyPostResponseMap["hiring/applications/consent"]>(body?: ProxyPostRequestMap["hiring/applications/consent"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/applications/consent", { ...options, method: 'POST', body: body ?? {} }),
      postApplicationsDecide: <T = ProxyPostResponseMap["hiring/applications/decide"]>(body?: ProxyPostRequestMap["hiring/applications/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/applications/decide", { ...options, method: 'POST', body: body ?? {} }),
      postApplicationsSubmit: <T = ProxyPostResponseMap["hiring/applications/submit"]>(body?: ProxyPostRequestMap["hiring/applications/submit"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/applications/submit", { ...options, method: 'POST', body: body ?? {} }),
      postApplicationsWithdraw: <T = ProxyPostResponseMap["hiring/applications/withdraw"]>(body?: ProxyPostRequestMap["hiring/applications/withdraw"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/applications/withdraw", { ...options, method: 'POST', body: body ?? {} }),
      getAvailability: <T = ProxyGetResponseMap["hiring/availability"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/availability", query), { ...options, method: 'GET' }),
      postAvailability: <T = ProxyPostResponseMap["hiring/availability"]>(body?: ProxyPostRequestMap["hiring/availability"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/availability", { ...options, method: 'POST', body: body ?? {} }),
      getDelegates: <T = ProxyGetResponseMap["hiring/delegates"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/delegates", query), { ...options, method: 'GET' }),
      postDelegatesGrant: <T = ProxyPostResponseMap["hiring/delegates/grant"]>(body?: ProxyPostRequestMap["hiring/delegates/grant"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/delegates/grant", { ...options, method: 'POST', body: body ?? {} }),
      postDelegatesRevoke: <T = ProxyPostResponseMap["hiring/delegates/revoke"]>(body?: ProxyPostRequestMap["hiring/delegates/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/delegates/revoke", { ...options, method: 'POST', body: body ?? {} }),
      getInterviews: <T = ProxyGetResponseMap["hiring/interviews"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/interviews", query), { ...options, method: 'GET' }),
      postInterviewsCancel: <T = ProxyPostResponseMap["hiring/interviews/cancel"]>(body?: ProxyPostRequestMap["hiring/interviews/cancel"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/interviews/cancel", { ...options, method: 'POST', body: body ?? {} }),
      postInterviewsReschedule: <T = ProxyPostResponseMap["hiring/interviews/reschedule"]>(body?: ProxyPostRequestMap["hiring/interviews/reschedule"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/interviews/reschedule", { ...options, method: 'POST', body: body ?? {} }),
      getInterviewsRevisions: <T = ProxyGetResponseMap["hiring/interviews/revisions"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/interviews/revisions", query), { ...options, method: 'GET' }),
      postInterviewsSchedule: <T = ProxyPostResponseMap["hiring/interviews/schedule"]>(body?: ProxyPostRequestMap["hiring/interviews/schedule"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/interviews/schedule", { ...options, method: 'POST', body: body ?? {} }),
      getMessages: <T = ProxyGetResponseMap["hiring/messages"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/messages", query), { ...options, method: 'GET' }),
      postMessagesRead: <T = ProxyPostResponseMap["hiring/messages/read"]>(body?: ProxyPostRequestMap["hiring/messages/read"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/messages/read", { ...options, method: 'POST', body: body ?? {} }),
      postMessagesSend: <T = ProxyPostResponseMap["hiring/messages/send"]>(body?: ProxyPostRequestMap["hiring/messages/send"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/messages/send", { ...options, method: 'POST', body: body ?? {} }),
      getNotifications: <T = ProxyGetResponseMap["hiring/notifications"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/notifications", query), { ...options, method: 'GET' }),
      getNotificationsOpen: <T = ProxyGetResponseMap["hiring/notifications/open"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/notifications/open", query), { ...options, method: 'GET' }),
      postNotificationsPreferences: <T = ProxyPostResponseMap["hiring/notifications/preferences"]>(body?: ProxyPostRequestMap["hiring/notifications/preferences"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/notifications/preferences", { ...options, method: 'POST', body: body ?? {} }),
      postNotificationsRead: <T = ProxyPostResponseMap["hiring/notifications/read"]>(body?: ProxyPostRequestMap["hiring/notifications/read"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/notifications/read", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["hiring/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/openapi.json", query), { ...options, method: 'GET' }),
      getPlans: <T = ProxyGetResponseMap["hiring/plans"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/plans", query), { ...options, method: 'GET' }),
      postPlans: <T = ProxyPostResponseMap["hiring/plans"]>(body?: ProxyPostRequestMap["hiring/plans"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/plans", { ...options, method: 'POST', body: body ?? {} }),
      getPlansAgreement: <T = ProxyGetResponseMap["hiring/plans/agreement"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/plans/agreement", query), { ...options, method: 'GET' }),
      postPlansMigrate: <T = ProxyPostResponseMap["hiring/plans/migrate"]>(body?: ProxyPostRequestMap["hiring/plans/migrate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/plans/migrate", { ...options, method: 'POST', body: body ?? {} }),
      getQualifications: <T = ProxyGetResponseMap["hiring/qualifications"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/qualifications", query), { ...options, method: 'GET' }),
      postQualificationsClaim: <T = ProxyPostResponseMap["hiring/qualifications/claim"]>(body?: ProxyPostRequestMap["hiring/qualifications/claim"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/qualifications/claim", { ...options, method: 'POST', body: body ?? {} }),
      postQualificationsReview: <T = ProxyPostResponseMap["hiring/qualifications/review"]>(body?: ProxyPostRequestMap["hiring/qualifications/review"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/qualifications/review", { ...options, method: 'POST', body: body ?? {} }),
      getVault: <T = ProxyGetResponseMap["hiring/vault"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("hiring/vault", query), { ...options, method: 'GET' }),
      postVaultCreate: <T = ProxyPostResponseMap["hiring/vault/create"]>(body?: ProxyPostRequestMap["hiring/vault/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/vault/create", { ...options, method: 'POST', body: body ?? {} }),
      postVaultGrant: <T = ProxyPostResponseMap["hiring/vault/grant"]>(body?: ProxyPostRequestMap["hiring/vault/grant"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/vault/grant", { ...options, method: 'POST', body: body ?? {} }),
      postVaultRevoke: <T = ProxyPostResponseMap["hiring/vault/revoke"]>(body?: ProxyPostRequestMap["hiring/vault/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("hiring/vault/revoke", { ...options, method: 'POST', body: body ?? {} }),
    },
    marketplace: {
      postDisputes: <T = ProxyPostResponseMap["marketplace/disputes"]>(body?: ProxyPostRequestMap["marketplace/disputes"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("marketplace/disputes", { ...options, method: 'POST', body: body ?? {} }),
      getEnquiries: <T = ProxyGetResponseMap["marketplace/enquiries"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("marketplace/enquiries", query), { ...options, method: 'GET' }),
      postEnquiries: <T = ProxyPostResponseMap["marketplace/enquiries"]>(body?: ProxyPostRequestMap["marketplace/enquiries"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("marketplace/enquiries", { ...options, method: 'POST', body: body ?? {} }),
      postEnquiriesRespond: <T = ProxyPostResponseMap["marketplace/enquiries/respond"]>(body?: ProxyPostRequestMap["marketplace/enquiries/respond"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("marketplace/enquiries/respond", { ...options, method: 'POST', body: body ?? {} }),
      postHolds: <T = ProxyPostResponseMap["marketplace/holds"]>(body?: ProxyPostRequestMap["marketplace/holds"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("marketplace/holds", { ...options, method: 'POST', body: body ?? {} }),
      getListings: <T = ProxyGetResponseMap["marketplace/listings"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("marketplace/listings", query), { ...options, method: 'GET' }),
      postListings: <T = ProxyPostResponseMap["marketplace/listings"]>(body?: ProxyPostRequestMap["marketplace/listings"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("marketplace/listings", { ...options, method: 'POST', body: body ?? {} }),
      postListingsTransition: <T = ProxyPostResponseMap["marketplace/listings/transition"]>(body?: ProxyPostRequestMap["marketplace/listings/transition"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("marketplace/listings/transition", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["marketplace/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("marketplace/openapi.json", query), { ...options, method: 'GET' }),
      getSearch: <T = ProxyGetResponseMap["marketplace/search"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("marketplace/search", query), { ...options, method: 'GET' }),
    },
    media: {
      postDelete: <T = ProxyPostResponseMap["media/delete"]>(body?: ProxyPostRequestMap["media/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("media/delete", { ...options, method: 'POST', body: body ?? {} }),
      getDetail: <T = ProxyGetResponseMap["media/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("media/detail", query), { ...options, method: 'GET' }),
      getList: <T = ProxyGetResponseMap["media/list"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("media/list", query), { ...options, method: 'GET' }),
      postMetadataUpdate: <T = ProxyPostResponseMap["media/metadata/update"]>(body?: ProxyPostRequestMap["media/metadata/update"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("media/metadata/update", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["media/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("media/openapi.json", query), { ...options, method: 'GET' }),
      getPreview: <T = ProxyGetResponseMap["media/preview"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("media/preview", query), { ...options, method: 'GET' }),
      postUploadsAbort: <T = ProxyPostResponseMap["media/uploads/abort"]>(body?: ProxyPostRequestMap["media/uploads/abort"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("media/uploads/abort", { ...options, method: 'POST', body: body ?? {} }),
      postUploadsAssemble: <T = ProxyPostResponseMap["media/uploads/assemble"]>(body?: ProxyPostRequestMap["media/uploads/assemble"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("media/uploads/assemble", { ...options, method: 'POST', body: body ?? {} }),
      postUploadsChunk: <T = ProxyPostResponseMap["media/uploads/chunk"]>(body?: ProxyPostRequestMap["media/uploads/chunk"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("media/uploads/chunk", { ...options, method: 'POST', body: body ?? {} }),
      postUploadsInit: <T = ProxyPostResponseMap["media/uploads/init"]>(body?: ProxyPostRequestMap["media/uploads/init"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("media/uploads/init", { ...options, method: 'POST', body: body ?? {} }),
      getUploadsStatus: <T = ProxyGetResponseMap["media/uploads/status"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("media/uploads/status", query), { ...options, method: 'GET' }),
    },
    moderation: {
      postClassify: <T = ProxyPostResponseMap["moderation/classify"]>(body?: ProxyPostRequestMap["moderation/classify"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/classify", { ...options, method: 'POST', body: body ?? {} }),
      getComplianceJobs: <T = ProxyGetResponseMap["moderation/compliance/jobs"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/compliance/jobs", query), { ...options, method: 'GET' }),
      postComplianceJobsCreate: <T = ProxyPostResponseMap["moderation/compliance/jobs/create"]>(body?: ProxyPostRequestMap["moderation/compliance/jobs/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/compliance/jobs/create", { ...options, method: 'POST', body: body ?? {} }),
      getComplianceJobsDownload: <T = ProxyGetResponseMap["moderation/compliance/jobs/download"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/compliance/jobs/download", query), { ...options, method: 'GET' }),
      getDomainBlocks: <T = ProxyGetResponseMap["moderation/domain-blocks"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/domain-blocks", query), { ...options, method: 'GET' }),
      postDomainBlocksDelete: <T = ProxyPostResponseMap["moderation/domain-blocks/delete"]>(body?: ProxyPostRequestMap["moderation/domain-blocks/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/domain-blocks/delete", { ...options, method: 'POST', body: body ?? {} }),
      getDomainBlocksExportCsv: <T = ProxyGetResponseMap["moderation/domain-blocks/export.csv"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/domain-blocks/export.csv", query), { ...options, method: 'GET' }),
      postDomainBlocksImportCsv: <T = ProxyPostResponseMap["moderation/domain-blocks/import.csv"]>(body?: ProxyPostRequestMap["moderation/domain-blocks/import.csv"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/domain-blocks/import.csv", { ...options, method: 'POST', body: body ?? {} }),
      postDomainBlocksUpsert: <T = ProxyPostResponseMap["moderation/domain-blocks/upsert"]>(body?: ProxyPostRequestMap["moderation/domain-blocks/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/domain-blocks/upsert", { ...options, method: 'POST', body: body ?? {} }),
      postEmailUnsubscribe: <T = ProxyPostResponseMap["moderation/email/unsubscribe"]>(body?: ProxyPostRequestMap["moderation/email/unsubscribe"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/email/unsubscribe", { ...options, method: 'POST', body: body ?? {} }),
      getFilters: <T = ProxyGetResponseMap["moderation/filters"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/filters", query), { ...options, method: 'GET' }),
      postFiltersDelete: <T = ProxyPostResponseMap["moderation/filters/delete"]>(body?: ProxyPostRequestMap["moderation/filters/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/filters/delete", { ...options, method: 'POST', body: body ?? {} }),
      postFiltersUpsert: <T = ProxyPostResponseMap["moderation/filters/upsert"]>(body?: ProxyPostRequestMap["moderation/filters/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/filters/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getFlags: <T = ProxyGetResponseMap["moderation/flags"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/flags", query), { ...options, method: 'GET' }),
      postFlagsCreate: <T = ProxyPostResponseMap["moderation/flags/create"]>(body?: ProxyPostRequestMap["moderation/flags/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/flags/create", { ...options, method: 'POST', body: body ?? {} }),
      postFlagsDecide: <T = ProxyPostResponseMap["moderation/flags/decide"]>(body?: ProxyPostRequestMap["moderation/flags/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/flags/decide", { ...options, method: 'POST', body: body ?? {} }),
      getLabelers: <T = ProxyGetResponseMap["moderation/labelers"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/labelers", query), { ...options, method: 'GET' }),
      postLabelersSubscribe: <T = ProxyPostResponseMap["moderation/labelers/subscribe"]>(body?: ProxyPostRequestMap["moderation/labelers/subscribe"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/labelers/subscribe", { ...options, method: 'POST', body: body ?? {} }),
      postLabelersUnsubscribe: <T = ProxyPostResponseMap["moderation/labelers/unsubscribe"]>(body?: ProxyPostRequestMap["moderation/labelers/unsubscribe"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/labelers/unsubscribe", { ...options, method: 'POST', body: body ?? {} }),
      getMetrics: <T = ProxyGetResponseMap["moderation/metrics"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/metrics", query), { ...options, method: 'GET' }),
      getModLists: <T = ProxyGetResponseMap["moderation/mod-lists"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/mod-lists", query), { ...options, method: 'GET' }),
      postModListsDelete: <T = ProxyPostResponseMap["moderation/mod-lists/delete"]>(body?: ProxyPostRequestMap["moderation/mod-lists/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/mod-lists/delete", { ...options, method: 'POST', body: body ?? {} }),
      postModListsUpsert: <T = ProxyPostResponseMap["moderation/mod-lists/upsert"]>(body?: ProxyPostRequestMap["moderation/mod-lists/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/mod-lists/upsert", { ...options, method: 'POST', body: body ?? {} }),
      postNotificationsDeliver: <T = ProxyPostResponseMap["moderation/notifications/deliver"]>(body?: ProxyPostRequestMap["moderation/notifications/deliver"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/notifications/deliver", { ...options, method: 'POST', body: body ?? {} }),
      getNotificationsInbox: <T = ProxyGetResponseMap["moderation/notifications/inbox"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/notifications/inbox", query), { ...options, method: 'GET' }),
      getNotificationsPolicy: <T = ProxyGetResponseMap["moderation/notifications/policy"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/notifications/policy", query), { ...options, method: 'GET' }),
      postNotificationsPolicy: <T = ProxyPostResponseMap["moderation/notifications/policy"]>(body?: ProxyPostRequestMap["moderation/notifications/policy"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/notifications/policy", { ...options, method: 'POST', body: body ?? {} }),
      postNotificationsRead: <T = ProxyPostResponseMap["moderation/notifications/read"]>(body?: ProxyPostRequestMap["moderation/notifications/read"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/notifications/read", { ...options, method: 'POST', body: body ?? {} }),
      getNotificationsRequests: <T = ProxyGetResponseMap["moderation/notifications/requests"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/notifications/requests", query), { ...options, method: 'GET' }),
      postNotificationsRequestsAccept: <T = ProxyPostResponseMap["moderation/notifications/requests/accept"]>(body?: ProxyPostRequestMap["moderation/notifications/requests/accept"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/notifications/requests/accept", { ...options, method: 'POST', body: body ?? {} }),
      postNotificationsRequestsDismiss: <T = ProxyPostResponseMap["moderation/notifications/requests/dismiss"]>(body?: ProxyPostRequestMap["moderation/notifications/requests/dismiss"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/notifications/requests/dismiss", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["moderation/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/openapi.json", query), { ...options, method: 'GET' }),
      postPushSubscribe: <T = ProxyPostResponseMap["moderation/push/subscribe"]>(body?: ProxyPostRequestMap["moderation/push/subscribe"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/push/subscribe", { ...options, method: 'POST', body: body ?? {} }),
      getPushSubscriptions: <T = ProxyGetResponseMap["moderation/push/subscriptions"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/push/subscriptions", query), { ...options, method: 'GET' }),
      postPushTest: <T = ProxyPostResponseMap["moderation/push/test"]>(body?: ProxyPostRequestMap["moderation/push/test"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/push/test", { ...options, method: 'POST', body: body ?? {} }),
      postPushUnsubscribe: <T = ProxyPostResponseMap["moderation/push/unsubscribe"]>(body?: ProxyPostRequestMap["moderation/push/unsubscribe"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/push/unsubscribe", { ...options, method: 'POST', body: body ?? {} }),
      getRetention: <T = ProxyGetResponseMap["moderation/retention"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/retention", query), { ...options, method: 'GET' }),
      postRetentionUpsert: <T = ProxyPostResponseMap["moderation/retention/upsert"]>(body?: ProxyPostRequestMap["moderation/retention/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/retention/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getThreadMutes: <T = ProxyGetResponseMap["moderation/thread-mutes"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/thread-mutes", query), { ...options, method: 'GET' }),
      postThreadMutesToggle: <T = ProxyPostResponseMap["moderation/thread-mutes/toggle"]>(body?: ProxyPostRequestMap["moderation/thread-mutes/toggle"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/thread-mutes/toggle", { ...options, method: 'POST', body: body ?? {} }),
      getWarnings: <T = ProxyGetResponseMap["moderation/warnings"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/warnings", query), { ...options, method: 'GET' }),
      postWarningsAppeal: <T = ProxyPostResponseMap["moderation/warnings/appeal"]>(body?: ProxyPostRequestMap["moderation/warnings/appeal"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/warnings/appeal", { ...options, method: 'POST', body: body ?? {} }),
      postWarningsAppealDecide: <T = ProxyPostResponseMap["moderation/warnings/appeal/decide"]>(body?: ProxyPostRequestMap["moderation/warnings/appeal/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/warnings/appeal/decide", { ...options, method: 'POST', body: body ?? {} }),
      postWarningsIssue: <T = ProxyPostResponseMap["moderation/warnings/issue"]>(body?: ProxyPostRequestMap["moderation/warnings/issue"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/warnings/issue", { ...options, method: 'POST', body: body ?? {} }),
      getWebhooks: <T = ProxyGetResponseMap["moderation/webhooks"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/webhooks", query), { ...options, method: 'GET' }),
      postWebhooksDelete: <T = ProxyPostResponseMap["moderation/webhooks/delete"]>(body?: ProxyPostRequestMap["moderation/webhooks/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/webhooks/delete", { ...options, method: 'POST', body: body ?? {} }),
      postWebhooksTest: <T = ProxyPostResponseMap["moderation/webhooks/test"]>(body?: ProxyPostRequestMap["moderation/webhooks/test"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/webhooks/test", { ...options, method: 'POST', body: body ?? {} }),
      postWebhooksUpsert: <T = ProxyPostResponseMap["moderation/webhooks/upsert"]>(body?: ProxyPostRequestMap["moderation/webhooks/upsert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/webhooks/upsert", { ...options, method: 'POST', body: body ?? {} }),
      getWorkerDlq: <T = ProxyGetResponseMap["moderation/worker/dlq"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/worker/dlq", query), { ...options, method: 'GET' }),
      postWorkerDlqDiscard: <T = ProxyPostResponseMap["moderation/worker/dlq/discard"]>(body?: ProxyPostRequestMap["moderation/worker/dlq/discard"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/worker/dlq/discard", { ...options, method: 'POST', body: body ?? {} }),
      postWorkerDlqReplay: <T = ProxyPostResponseMap["moderation/worker/dlq/replay"]>(body?: ProxyPostRequestMap["moderation/worker/dlq/replay"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("moderation/worker/dlq/replay", { ...options, method: 'POST', body: body ?? {} }),
      getWorkerHealth: <T = ProxyGetResponseMap["moderation/worker/health"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("moderation/worker/health", query), { ...options, method: 'GET' }),
    },
    opportunities: {
      postAdminReview: <T = ProxyPostResponseMap["opportunities/admin/review"]>(body?: ProxyPostRequestMap["opportunities/admin/review"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/admin/review", { ...options, method: 'POST', body: body ?? {} }),
      postAssessmentsAppeal: <T = ProxyPostResponseMap["opportunities/assessments/appeal"]>(body?: ProxyPostRequestMap["opportunities/assessments/appeal"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/appeal", { ...options, method: 'POST', body: body ?? {} }),
      postAssessmentsAppealDecide: <T = ProxyPostResponseMap["opportunities/assessments/appeal/decide"]>(body?: ProxyPostRequestMap["opportunities/assessments/appeal/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/appeal/decide", { ...options, method: 'POST', body: body ?? {} }),
      postAssessmentsAttempt: <T = ProxyPostResponseMap["opportunities/assessments/attempt"]>(body?: ProxyPostRequestMap["opportunities/assessments/attempt"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/attempt", { ...options, method: 'POST', body: body ?? {} }),
      postAssessmentsEvaluate: <T = ProxyPostResponseMap["opportunities/assessments/evaluate"]>(body?: ProxyPostRequestMap["opportunities/assessments/evaluate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/evaluate", { ...options, method: 'POST', body: body ?? {} }),
      postAssessmentsRoomInvite: <T = ProxyPostResponseMap["opportunities/assessments/room-invite"]>(body?: ProxyPostRequestMap["opportunities/assessments/room-invite"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/room-invite", { ...options, method: 'POST', body: body ?? {} }),
      postAssessmentsRoomOpen: <T = ProxyPostResponseMap["opportunities/assessments/room-open"]>(body?: ProxyPostRequestMap["opportunities/assessments/room-open"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/room-open", { ...options, method: 'POST', body: body ?? {} }),
      getAssessmentsTasks: <T = ProxyGetResponseMap["opportunities/assessments/tasks"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("opportunities/assessments/tasks", query), { ...options, method: 'GET' }),
      postAssessmentsTasks: <T = ProxyPostResponseMap["opportunities/assessments/tasks"]>(body?: ProxyPostRequestMap["opportunities/assessments/tasks"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/tasks", { ...options, method: 'POST', body: body ?? {} }),
      postAssessmentsWatermark: <T = ProxyPostResponseMap["opportunities/assessments/watermark"]>(body?: ProxyPostRequestMap["opportunities/assessments/watermark"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/assessments/watermark", { ...options, method: 'POST', body: body ?? {} }),
      postCreate: <T = ProxyPostResponseMap["opportunities/create"]>(body?: ProxyPostRequestMap["opportunities/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/create", { ...options, method: 'POST', body: body ?? {} }),
      getDetail: <T = ProxyGetResponseMap["opportunities/detail"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("opportunities/detail", query), { ...options, method: 'GET' }),
      getDrafts: <T = ProxyGetResponseMap["opportunities/drafts"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("opportunities/drafts", query), { ...options, method: 'GET' }),
      postDrafts: <T = ProxyPostResponseMap["opportunities/drafts"]>(body?: ProxyPostRequestMap["opportunities/drafts"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/drafts", { ...options, method: 'POST', body: body ?? {} }),
      postDraftsSubmit: <T = ProxyPostResponseMap["opportunities/drafts/submit"]>(body?: ProxyPostRequestMap["opportunities/drafts/submit"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/drafts/submit", { ...options, method: 'POST', body: body ?? {} }),
      getList: <T = ProxyGetResponseMap["opportunities/list"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("opportunities/list", query), { ...options, method: 'GET' }),
      getOpenapiJson: <T = ProxyGetResponseMap["opportunities/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("opportunities/openapi.json", query), { ...options, method: 'GET' }),
      getProjects: <T = ProxyGetResponseMap["opportunities/projects"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("opportunities/projects", query), { ...options, method: 'GET' }),
      postProjects: <T = ProxyPostResponseMap["opportunities/projects"]>(body?: ProxyPostRequestMap["opportunities/projects"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/projects", { ...options, method: 'POST', body: body ?? {} }),
      postProjectsEpisodes: <T = ProxyPostResponseMap["opportunities/projects/episodes"]>(body?: ProxyPostRequestMap["opportunities/projects/episodes"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/projects/episodes", { ...options, method: 'POST', body: body ?? {} }),
      getSearch: <T = ProxyGetResponseMap["opportunities/search"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("opportunities/search", query), { ...options, method: 'GET' }),
      postTransition: <T = ProxyPostResponseMap["opportunities/transition"]>(body?: ProxyPostRequestMap["opportunities/transition"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("opportunities/transition", { ...options, method: 'POST', body: body ?? {} }),
    },
    pilot: {
      postCohorts: <T = ProxyPostResponseMap["pilot/cohorts"]>(body?: ProxyPostRequestMap["pilot/cohorts"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("pilot/cohorts", { ...options, method: 'POST', body: body ?? {} }),
      postCohortsEnroll: <T = ProxyPostResponseMap["pilot/cohorts/enroll"]>(body?: ProxyPostRequestMap["pilot/cohorts/enroll"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("pilot/cohorts/enroll", { ...options, method: 'POST', body: body ?? {} }),
      postCohortsFreeze: <T = ProxyPostResponseMap["pilot/cohorts/freeze"]>(body?: ProxyPostRequestMap["pilot/cohorts/freeze"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("pilot/cohorts/freeze", { ...options, method: 'POST', body: body ?? {} }),
      postCohortsReversal: <T = ProxyPostResponseMap["pilot/cohorts/reversal"]>(body?: ProxyPostRequestMap["pilot/cohorts/reversal"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("pilot/cohorts/reversal", { ...options, method: 'POST', body: body ?? {} }),
      postCohortsScore: <T = ProxyPostResponseMap["pilot/cohorts/score"]>(body?: ProxyPostRequestMap["pilot/cohorts/score"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("pilot/cohorts/score", { ...options, method: 'POST', body: body ?? {} }),
      postCosts: <T = ProxyPostResponseMap["pilot/costs"]>(body?: ProxyPostRequestMap["pilot/costs"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("pilot/costs", { ...options, method: 'POST', body: body ?? {} }),
      getKillSwitch: <T = ProxyGetResponseMap["pilot/kill-switch"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("pilot/kill-switch", query), { ...options, method: 'GET' }),
      getOpenapiJson: <T = ProxyGetResponseMap["pilot/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("pilot/openapi.json", query), { ...options, method: 'GET' }),
      getOverview: <T = ProxyGetResponseMap["pilot/overview"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("pilot/overview", query), { ...options, method: 'GET' }),
      postRecoveryChecks: <T = ProxyPostResponseMap["pilot/recovery-checks"]>(body?: ProxyPostRequestMap["pilot/recovery-checks"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("pilot/recovery-checks", { ...options, method: 'POST', body: body ?? {} }),
    },
    prodops: {
      getAttendance: <T = ProxyGetResponseMap["prodops/attendance"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/attendance", query), { ...options, method: 'GET' }),
      postAttendance: <T = ProxyPostResponseMap["prodops/attendance"]>(body?: ProxyPostRequestMap["prodops/attendance"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/attendance", { ...options, method: 'POST', body: body ?? {} }),
      getAutosave: <T = ProxyGetResponseMap["prodops/autosave"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/autosave", query), { ...options, method: 'GET' }),
      postAutosave: <T = ProxyPostResponseMap["prodops/autosave"]>(body?: ProxyPostRequestMap["prodops/autosave"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/autosave", { ...options, method: 'POST', body: body ?? {} }),
      getBaseline: <T = ProxyGetResponseMap["prodops/baseline"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/baseline", query), { ...options, method: 'GET' }),
      postBaseline: <T = ProxyPostResponseMap["prodops/baseline"]>(body?: ProxyPostRequestMap["prodops/baseline"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/baseline", { ...options, method: 'POST', body: body ?? {} }),
      getBudgets: <T = ProxyGetResponseMap["prodops/budgets"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/budgets", query), { ...options, method: 'GET' }),
      postBudgets: <T = ProxyPostResponseMap["prodops/budgets"]>(body?: ProxyPostRequestMap["prodops/budgets"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/budgets", { ...options, method: 'POST', body: body ?? {} }),
      getDocApprovals: <T = ProxyGetResponseMap["prodops/doc-approvals"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/doc-approvals", query), { ...options, method: 'GET' }),
      postDocApprovals: <T = ProxyPostResponseMap["prodops/doc-approvals"]>(body?: ProxyPostRequestMap["prodops/doc-approvals"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/doc-approvals", { ...options, method: 'POST', body: body ?? {} }),
      postDocApprovalsDecide: <T = ProxyPostResponseMap["prodops/doc-approvals/decide"]>(body?: ProxyPostRequestMap["prodops/doc-approvals/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/doc-approvals/decide", { ...options, method: 'POST', body: body ?? {} }),
      getEpk: <T = ProxyGetResponseMap["prodops/epk"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/epk", query), { ...options, method: 'GET' }),
      getExpenses: <T = ProxyGetResponseMap["prodops/expenses"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/expenses", query), { ...options, method: 'GET' }),
      postExpenses: <T = ProxyPostResponseMap["prodops/expenses"]>(body?: ProxyPostRequestMap["prodops/expenses"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/expenses", { ...options, method: 'POST', body: body ?? {} }),
      postExpensesApprove: <T = ProxyPostResponseMap["prodops/expenses/approve"]>(body?: ProxyPostRequestMap["prodops/expenses/approve"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/expenses/approve", { ...options, method: 'POST', body: body ?? {} }),
      postExpensesReceipt: <T = ProxyPostResponseMap["prodops/expenses/receipt"]>(body?: ProxyPostRequestMap["prodops/expenses/receipt"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/expenses/receipt", { ...options, method: 'POST', body: body ?? {} }),
      postExpensesReceiptView: <T = ProxyPostResponseMap["prodops/expenses/receipt/view"]>(body?: ProxyPostRequestMap["prodops/expenses/receipt/view"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/expenses/receipt/view", { ...options, method: 'POST', body: body ?? {} }),
      getGraph: <T = ProxyGetResponseMap["prodops/graph"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/graph", query), { ...options, method: 'GET' }),
      getLookbook: <T = ProxyGetResponseMap["prodops/lookbook"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/lookbook", query), { ...options, method: 'GET' }),
      postLookbook: <T = ProxyPostResponseMap["prodops/lookbook"]>(body?: ProxyPostRequestMap["prodops/lookbook"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("prodops/lookbook", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["prodops/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("prodops/openapi.json", query), { ...options, method: 'GET' }),
    },
    profile: {
      postAvailability: <T = ProxyPostResponseMap["profile/availability"]>(body?: ProxyPostRequestMap["profile/availability"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/availability", { ...options, method: 'POST', body: body ?? {} }),
      postBadge: <T = ProxyPostResponseMap["profile/badge"]>(body?: ProxyPostRequestMap["profile/badge"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/badge", { ...options, method: 'POST', body: body ?? {} }),
      postBadgeReview: <T = ProxyPostResponseMap["profile/badge/review"]>(body?: ProxyPostRequestMap["profile/badge/review"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/badge/review", { ...options, method: 'POST', body: body ?? {} }),
      postBlock: <T = ProxyPostResponseMap["profile/block"]>(body?: ProxyPostRequestMap["profile/block"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/block", { ...options, method: 'POST', body: body ?? {} }),
      getCraftsDetails: <T = ProxyGetResponseMap["profile/crafts/details"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("profile/crafts/details", query), { ...options, method: 'GET' }),
      postCraftsDetails: <T = ProxyPostResponseMap["profile/crafts/details"]>(body?: ProxyPostRequestMap["profile/crafts/details"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/crafts/details", { ...options, method: 'POST', body: body ?? {} }),
      postCreate: <T = ProxyPostResponseMap["profile/create"]>(body?: ProxyPostRequestMap["profile/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/create", { ...options, method: 'POST', body: body ?? {} }),
      postCredential: <T = ProxyPostResponseMap["profile/credential"]>(body?: ProxyPostRequestMap["profile/credential"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/credential", { ...options, method: 'POST', body: body ?? {} }),
      postHandlesRename: <T = ProxyPostResponseMap["profile/handles/rename"]>(body?: ProxyPostRequestMap["profile/handles/rename"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/handles/rename", { ...options, method: 'POST', body: body ?? {} }),
      postHandlesReserve: <T = ProxyPostResponseMap["profile/handles/reserve"]>(body?: ProxyPostRequestMap["profile/handles/reserve"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/handles/reserve", { ...options, method: 'POST', body: body ?? {} }),
      postHelpCase: <T = ProxyPostResponseMap["profile/help/case"]>(body?: ProxyPostRequestMap["profile/help/case"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/help/case", { ...options, method: 'POST', body: body ?? {} }),
      getMe: <T = ProxyGetResponseMap["profile/me"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("profile/me", query), { ...options, method: 'GET' }),
      getOnboardingResume: <T = ProxyGetResponseMap["profile/onboarding/resume"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("profile/onboarding/resume", query), { ...options, method: 'GET' }),
      postOnboardingStep: <T = ProxyPostResponseMap["profile/onboarding/step"]>(body?: ProxyPostRequestMap["profile/onboarding/step"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/onboarding/step", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["profile/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("profile/openapi.json", query), { ...options, method: 'GET' }),
      postPortfolio: <T = ProxyPostResponseMap["profile/portfolio"]>(body?: ProxyPostRequestMap["profile/portfolio"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/portfolio", { ...options, method: 'POST', body: body ?? {} }),
      postPortfolioReel: <T = ProxyPostResponseMap["profile/portfolio/reel"]>(body?: ProxyPostRequestMap["profile/portfolio/reel"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/portfolio/reel", { ...options, method: 'POST', body: body ?? {} }),
      postPortfolioReview: <T = ProxyPostResponseMap["profile/portfolio/review"]>(body?: ProxyPostRequestMap["profile/portfolio/review"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/portfolio/review", { ...options, method: 'POST', body: body ?? {} }),
      getPublic: <T = ProxyGetResponseMap["profile/public"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("profile/public", query), { ...options, method: 'GET' }),
      postSafetyReport: <T = ProxyPostResponseMap["profile/safety/report"]>(body?: ProxyPostRequestMap["profile/safety/report"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/safety/report", { ...options, method: 'POST', body: body ?? {} }),
      postSkills: <T = ProxyPostResponseMap["profile/skills"]>(body?: ProxyPostRequestMap["profile/skills"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/skills", { ...options, method: 'POST', body: body ?? {} }),
      getTaxonomy: <T = ProxyGetResponseMap["profile/taxonomy"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("profile/taxonomy", query), { ...options, method: 'GET' }),
      postTaxonomyAdmin: <T = ProxyPostResponseMap["profile/taxonomy/admin"]>(body?: ProxyPostRequestMap["profile/taxonomy/admin"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("profile/taxonomy/admin", { ...options, method: 'POST', body: body ?? {} }),
    },
    sandbox: {
      postAdr012EscrowHold: <T = ProxyPostResponseMap["sandbox/adr012/escrow/hold"]>(body?: ProxyPostRequestMap["sandbox/adr012/escrow/hold"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/escrow/hold", { ...options, method: 'POST', body: body ?? {} }),
      postAdr012EscrowTransition: <T = ProxyPostResponseMap["sandbox/adr012/escrow/transition"]>(body?: ProxyPostRequestMap["sandbox/adr012/escrow/transition"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/escrow/transition", { ...options, method: 'POST', body: body ?? {} }),
      postAdr012InvestmentsCreate: <T = ProxyPostResponseMap["sandbox/adr012/investments/create"]>(body?: ProxyPostRequestMap["sandbox/adr012/investments/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/investments/create", { ...options, method: 'POST', body: body ?? {} }),
      postAdr012InvoicesCreate: <T = ProxyPostResponseMap["sandbox/adr012/invoices/create"]>(body?: ProxyPostRequestMap["sandbox/adr012/invoices/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/invoices/create", { ...options, method: 'POST', body: body ?? {} }),
      postAdr012InvoicesPay: <T = ProxyPostResponseMap["sandbox/adr012/invoices/pay"]>(body?: ProxyPostRequestMap["sandbox/adr012/invoices/pay"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/invoices/pay", { ...options, method: 'POST', body: body ?? {} }),
      postAdr012SponsorsCreate: <T = ProxyPostResponseMap["sandbox/adr012/sponsors/create"]>(body?: ProxyPostRequestMap["sandbox/adr012/sponsors/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/sponsors/create", { ...options, method: 'POST', body: body ?? {} }),
      postAdr012TicketsPurchase: <T = ProxyPostResponseMap["sandbox/adr012/tickets/purchase"]>(body?: ProxyPostRequestMap["sandbox/adr012/tickets/purchase"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/tickets/purchase", { ...options, method: 'POST', body: body ?? {} }),
      postAdr012TicketsRefund: <T = ProxyPostResponseMap["sandbox/adr012/tickets/refund"]>(body?: ProxyPostRequestMap["sandbox/adr012/tickets/refund"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr012/tickets/refund", { ...options, method: 'POST', body: body ?? {} }),
      postAdr019AttendanceCheckin: <T = ProxyPostResponseMap["sandbox/adr019/attendance/checkin"]>(body?: ProxyPostRequestMap["sandbox/adr019/attendance/checkin"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr019/attendance/checkin", { ...options, method: 'POST', body: body ?? {} }),
      postAdr019AttendanceIssue: <T = ProxyPostResponseMap["sandbox/adr019/attendance/issue"]>(body?: ProxyPostRequestMap["sandbox/adr019/attendance/issue"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr019/attendance/issue", { ...options, method: 'POST', body: body ?? {} }),
      postAdr020VideosCreate: <T = ProxyPostResponseMap["sandbox/adr020/videos/create"]>(body?: ProxyPostRequestMap["sandbox/adr020/videos/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr020/videos/create", { ...options, method: 'POST', body: body ?? {} }),
      postAdr020VideosTranscode: <T = ProxyPostResponseMap["sandbox/adr020/videos/transcode"]>(body?: ProxyPostRequestMap["sandbox/adr020/videos/transcode"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/adr020/videos/transcode", { ...options, method: 'POST', body: body ?? {} }),
      postCatalogIngest: <T = ProxyPostResponseMap["sandbox/catalog/ingest"]>(body?: ProxyPostRequestMap["sandbox/catalog/ingest"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/catalog/ingest", { ...options, method: 'POST', body: body ?? {} }),
      postCatalogTakedown: <T = ProxyPostResponseMap["sandbox/catalog/takedown"]>(body?: ProxyPostRequestMap["sandbox/catalog/takedown"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/catalog/takedown", { ...options, method: 'POST', body: body ?? {} }),
      postFederationActivityPublish: <T = ProxyPostResponseMap["sandbox/federation/activity/publish"]>(body?: ProxyPostRequestMap["sandbox/federation/activity/publish"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/federation/activity/publish", { ...options, method: 'POST', body: body ?? {} }),
      postFederationActivityWithdraw: <T = ProxyPostResponseMap["sandbox/federation/activity/withdraw"]>(body?: ProxyPostRequestMap["sandbox/federation/activity/withdraw"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/federation/activity/withdraw", { ...options, method: 'POST', body: body ?? {} }),
      postFederationFaspRegister: <T = ProxyPostResponseMap["sandbox/federation/fasp/register"]>(body?: ProxyPostRequestMap["sandbox/federation/fasp/register"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/federation/fasp/register", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["sandbox/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("sandbox/openapi.json", query), { ...options, method: 'GET' }),
      getOverview: <T = ProxyGetResponseMap["sandbox/overview"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("sandbox/overview", query), { ...options, method: 'GET' }),
      postPilotConfig: <T = ProxyPostResponseMap["sandbox/pilot/config"]>(body?: ProxyPostRequestMap["sandbox/pilot/config"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/pilot/config", { ...options, method: 'POST', body: body ?? {} }),
      postPilotRequestsCreate: <T = ProxyPostResponseMap["sandbox/pilot/requests/create"]>(body?: ProxyPostRequestMap["sandbox/pilot/requests/create"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/pilot/requests/create", { ...options, method: 'POST', body: body ?? {} }),
      postPilotRequestsDecide: <T = ProxyPostResponseMap["sandbox/pilot/requests/decide"]>(body?: ProxyPostRequestMap["sandbox/pilot/requests/decide"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("sandbox/pilot/requests/decide", { ...options, method: 'POST', body: body ?? {} }),
    },
    superset: {
      postAbacEvaluate: <T = ProxyPostResponseMap["superset/abac/evaluate"]>(body?: ProxyPostRequestMap["superset/abac/evaluate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/abac/evaluate", { ...options, method: 'POST', body: body ?? {} }),
      getAbacPolicies: <T = ProxyGetResponseMap["superset/abac/policies"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/abac/policies", query), { ...options, method: 'GET' }),
      postAbacPolicies: <T = ProxyPostResponseMap["superset/abac/policies"]>(body?: ProxyPostRequestMap["superset/abac/policies"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/abac/policies", { ...options, method: 'POST', body: body ?? {} }),
      postAbacPoliciesAssign: <T = ProxyPostResponseMap["superset/abac/policies/assign"]>(body?: ProxyPostRequestMap["superset/abac/policies/assign"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/abac/policies/assign", { ...options, method: 'POST', body: body ?? {} }),
      postAbacPoliciesDelete: <T = ProxyPostResponseMap["superset/abac/policies/delete"]>(body?: ProxyPostRequestMap["superset/abac/policies/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/abac/policies/delete", { ...options, method: 'POST', body: body ?? {} }),
      postAbacPoliciesSimulate: <T = ProxyPostResponseMap["superset/abac/policies/simulate"]>(body?: ProxyPostRequestMap["superset/abac/policies/simulate"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/abac/policies/simulate", { ...options, method: 'POST', body: body ?? {} }),
      postAbacPoliciesUnassign: <T = ProxyPostResponseMap["superset/abac/policies/unassign"]>(body?: ProxyPostRequestMap["superset/abac/policies/unassign"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/abac/policies/unassign", { ...options, method: 'POST', body: body ?? {} }),
      getAccountsLookup: <T = ProxyGetResponseMap["superset/accounts/lookup"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/accounts/lookup", query), { ...options, method: 'GET' }),
      getAgeAssurance: <T = ProxyGetResponseMap["superset/age-assurance"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/age-assurance", query), { ...options, method: 'GET' }),
      postAgeAssurance: <T = ProxyPostResponseMap["superset/age-assurance"]>(body?: ProxyPostRequestMap["superset/age-assurance"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/age-assurance", { ...options, method: 'POST', body: body ?? {} }),
      postAgeAssuranceOverride: <T = ProxyPostResponseMap["superset/age-assurance/override"]>(body?: ProxyPostRequestMap["superset/age-assurance/override"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/age-assurance/override", { ...options, method: 'POST', body: body ?? {} }),
      getAgeAssuranceRegions: <T = ProxyGetResponseMap["superset/age-assurance/regions"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/age-assurance/regions", query), { ...options, method: 'GET' }),
      postAgeAssuranceRegions: <T = ProxyPostResponseMap["superset/age-assurance/regions"]>(body?: ProxyPostRequestMap["superset/age-assurance/regions"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/age-assurance/regions", { ...options, method: 'POST', body: body ?? {} }),
      getArticles: <T = ProxyGetResponseMap["superset/articles"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/articles", query), { ...options, method: 'GET' }),
      postArticles: <T = ProxyPostResponseMap["superset/articles"]>(body?: ProxyPostRequestMap["superset/articles"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/articles", { ...options, method: 'POST', body: body ?? {} }),
      getChannels: <T = ProxyGetResponseMap["superset/channels"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/channels", query), { ...options, method: 'GET' }),
      postChannels: <T = ProxyPostResponseMap["superset/channels"]>(body?: ProxyPostRequestMap["superset/channels"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/channels", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsBurn: <T = ProxyPostResponseMap["superset/channels/burn"]>(body?: ProxyPostRequestMap["superset/channels/burn"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/channels/burn", { ...options, method: 'POST', body: body ?? {} }),
      postChannelsPosts: <T = ProxyPostResponseMap["superset/channels/posts"]>(body?: ProxyPostRequestMap["superset/channels/posts"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/channels/posts", { ...options, method: 'POST', body: body ?? {} }),
      getCidrRules: <T = ProxyGetResponseMap["superset/cidr/rules"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/cidr/rules", query), { ...options, method: 'GET' }),
      postCidrRules: <T = ProxyPostResponseMap["superset/cidr/rules"]>(body?: ProxyPostRequestMap["superset/cidr/rules"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/cidr/rules", { ...options, method: 'POST', body: body ?? {} }),
      postCidrRulesDelete: <T = ProxyPostResponseMap["superset/cidr/rules/delete"]>(body?: ProxyPostRequestMap["superset/cidr/rules/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/cidr/rules/delete", { ...options, method: 'POST', body: body ?? {} }),
      postDecisionsActionsSearch: <T = ProxyPostResponseMap["superset/decisions/actions/search"]>(body?: ProxyPostRequestMap["superset/decisions/actions/search"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/decisions/actions/search", { ...options, method: 'POST', body: body ?? {} }),
      getFederationGates: <T = ProxyGetResponseMap["superset/federation/gates"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/federation/gates", query), { ...options, method: 'GET' }),
      getFilters: <T = ProxyGetResponseMap["superset/filters"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/filters", query), { ...options, method: 'GET' }),
      postFilters: <T = ProxyPostResponseMap["superset/filters"]>(body?: ProxyPostRequestMap["superset/filters"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/filters", { ...options, method: 'POST', body: body ?? {} }),
      postFuturePortsProbe: <T = ProxyPostResponseMap["superset/future-ports/probe"]>(body?: ProxyPostRequestMap["superset/future-ports/probe"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/future-ports/probe", { ...options, method: 'POST', body: body ?? {} }),
      getGroups: <T = ProxyGetResponseMap["superset/groups"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/groups", query), { ...options, method: 'GET' }),
      postGroups: <T = ProxyPostResponseMap["superset/groups"]>(body?: ProxyPostRequestMap["superset/groups"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/groups", { ...options, method: 'POST', body: body ?? {} }),
      postGroupsDelete: <T = ProxyPostResponseMap["superset/groups/delete"]>(body?: ProxyPostRequestMap["superset/groups/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/groups/delete", { ...options, method: 'POST', body: body ?? {} }),
      postGroupsMembers: <T = ProxyPostResponseMap["superset/groups/members"]>(body?: ProxyPostRequestMap["superset/groups/members"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/groups/members", { ...options, method: 'POST', body: body ?? {} }),
      getGuests: <T = ProxyGetResponseMap["superset/guests"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/guests", query), { ...options, method: 'GET' }),
      postGuestsGrant: <T = ProxyPostResponseMap["superset/guests/grant"]>(body?: ProxyPostRequestMap["superset/guests/grant"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/guests/grant", { ...options, method: 'POST', body: body ?? {} }),
      postGuestsRevoke: <T = ProxyPostResponseMap["superset/guests/revoke"]>(body?: ProxyPostRequestMap["superset/guests/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/guests/revoke", { ...options, method: 'POST', body: body ?? {} }),
      postGuestsVerifyAccess: <T = ProxyPostResponseMap["superset/guests/verify-access"]>(body?: ProxyPostRequestMap["superset/guests/verify-access"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/guests/verify-access", { ...options, method: 'POST', body: body ?? {} }),
      getLinks: <T = ProxyGetResponseMap["superset/links"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/links", query), { ...options, method: 'GET' }),
      postLinksRevoke: <T = ProxyPostResponseMap["superset/links/revoke"]>(body?: ProxyPostRequestMap["superset/links/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/links/revoke", { ...options, method: 'POST', body: body ?? {} }),
      postLinksVerify: <T = ProxyPostResponseMap["superset/links/verify"]>(body?: ProxyPostRequestMap["superset/links/verify"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/links/verify", { ...options, method: 'POST', body: body ?? {} }),
      getMetrics: <T = ProxyGetResponseMap["superset/metrics"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/metrics", query), { ...options, method: 'GET' }),
      postOauthPkceAuthorize: <T = ProxyPostResponseMap["superset/oauth/pkce/authorize"]>(body?: ProxyPostRequestMap["superset/oauth/pkce/authorize"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/oauth/pkce/authorize", { ...options, method: 'POST', body: body ?? {} }),
      getOauthPkceClients: <T = ProxyGetResponseMap["superset/oauth/pkce/clients"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/oauth/pkce/clients", query), { ...options, method: 'GET' }),
      postOauthPkceToken: <T = ProxyPostResponseMap["superset/oauth/pkce/token"]>(body?: ProxyPostRequestMap["superset/oauth/pkce/token"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/oauth/pkce/token", { ...options, method: 'POST', body: body ?? {} }),
      getOpenapiJson: <T = ProxyGetResponseMap["superset/openapi.json"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/openapi.json", query), { ...options, method: 'GET' }),
      getPasskeys: <T = ProxyGetResponseMap["superset/passkeys"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/passkeys", query), { ...options, method: 'GET' }),
      postPasskeysAssert: <T = ProxyPostResponseMap["superset/passkeys/assert"]>(body?: ProxyPostRequestMap["superset/passkeys/assert"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/passkeys/assert", { ...options, method: 'POST', body: body ?? {} }),
      postPasskeysChallenge: <T = ProxyPostResponseMap["superset/passkeys/challenge"]>(body?: ProxyPostRequestMap["superset/passkeys/challenge"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/passkeys/challenge", { ...options, method: 'POST', body: body ?? {} }),
      postPasskeysLoginChallenge: <T = ProxyPostResponseMap["superset/passkeys/login/challenge"]>(body?: ProxyPostRequestMap["superset/passkeys/login/challenge"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/passkeys/login/challenge", { ...options, method: 'POST', body: body ?? {} }),
      postPasskeysLoginVerify: <T = ProxyPostResponseMap["superset/passkeys/login/verify"]>(body?: ProxyPostRequestMap["superset/passkeys/login/verify"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/passkeys/login/verify", { ...options, method: 'POST', body: body ?? {} }),
      postPasskeysRegister: <T = ProxyPostResponseMap["superset/passkeys/register"]>(body?: ProxyPostRequestMap["superset/passkeys/register"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/passkeys/register", { ...options, method: 'POST', body: body ?? {} }),
      postPasskeysRevoke: <T = ProxyPostResponseMap["superset/passkeys/revoke"]>(body?: ProxyPostRequestMap["superset/passkeys/revoke"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/passkeys/revoke", { ...options, method: 'POST', body: body ?? {} }),
      getPins: <T = ProxyGetResponseMap["superset/pins"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/pins", query), { ...options, method: 'GET' }),
      postPins: <T = ProxyPostResponseMap["superset/pins"]>(body?: ProxyPostRequestMap["superset/pins"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/pins", { ...options, method: 'POST', body: body ?? {} }),
      postPinsDelete: <T = ProxyPostResponseMap["superset/pins/delete"]>(body?: ProxyPostRequestMap["superset/pins/delete"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/pins/delete", { ...options, method: 'POST', body: body ?? {} }),
      getPodcasts: <T = ProxyGetResponseMap["superset/podcasts"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/podcasts", query), { ...options, method: 'GET' }),
      getPresence: <T = ProxyGetResponseMap["superset/presence"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/presence", query), { ...options, method: 'GET' }),
      postPresence: <T = ProxyPostResponseMap["superset/presence"]>(body?: ProxyPostRequestMap["superset/presence"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/presence", { ...options, method: 'POST', body: body ?? {} }),
      getProperties: <T = ProxyGetResponseMap["superset/properties"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/properties", query), { ...options, method: 'GET' }),
      postPropertiesFields: <T = ProxyPostResponseMap["superset/properties/fields"]>(body?: ProxyPostRequestMap["superset/properties/fields"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/properties/fields", { ...options, method: 'POST', body: body ?? {} }),
      postPropertiesGroups: <T = ProxyPostResponseMap["superset/properties/groups"]>(body?: ProxyPostRequestMap["superset/properties/groups"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/properties/groups", { ...options, method: 'POST', body: body ?? {} }),
      postPropertiesValues: <T = ProxyPostResponseMap["superset/properties/values"]>(body?: ProxyPostRequestMap["superset/properties/values"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/properties/values", { ...options, method: 'POST', body: body ?? {} }),
      postRbacAssign: <T = ProxyPostResponseMap["superset/rbac/assign"]>(body?: ProxyPostRequestMap["superset/rbac/assign"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/rbac/assign", { ...options, method: 'POST', body: body ?? {} }),
      getRbacSchemes: <T = ProxyGetResponseMap["superset/rbac/schemes"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/rbac/schemes", query), { ...options, method: 'GET' }),
      postRbacSchemes: <T = ProxyPostResponseMap["superset/rbac/schemes"]>(body?: ProxyPostRequestMap["superset/rbac/schemes"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/rbac/schemes", { ...options, method: 'POST', body: body ?? {} }),
      postRealtimeTicket: <T = ProxyPostResponseMap["superset/realtime/ticket"]>(body?: ProxyPostRequestMap["superset/realtime/ticket"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/realtime/ticket", { ...options, method: 'POST', body: body ?? {} }),
      getResourcesLookup: <T = ProxyGetResponseMap["superset/resources/lookup"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/resources/lookup", query), { ...options, method: 'GET' }),
      postSafelinkInspect: <T = ProxyPostResponseMap["superset/safelink/inspect"]>(body?: ProxyPostRequestMap["superset/safelink/inspect"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/safelink/inspect", { ...options, method: 'POST', body: body ?? {} }),
      getSessionsAccounts: <T = ProxyGetResponseMap["superset/sessions/accounts"]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString("superset/sessions/accounts", query), { ...options, method: 'GET' }),
      postSessionsLink: <T = ProxyPostResponseMap["superset/sessions/link"]>(body?: ProxyPostRequestMap["superset/sessions/link"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/sessions/link", { ...options, method: 'POST', body: body ?? {} }),
      postSessionsSwitch: <T = ProxyPostResponseMap["superset/sessions/switch"]>(body?: ProxyPostRequestMap["superset/sessions/switch"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/sessions/switch", { ...options, method: 'POST', body: body ?? {} }),
      postSessionsUnlink: <T = ProxyPostResponseMap["superset/sessions/unlink"]>(body?: ProxyPostRequestMap["superset/sessions/unlink"] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>("superset/sessions/unlink", { ...options, method: 'POST', body: body ?? {} }),
    },
  };
}
