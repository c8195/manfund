export interface ScheduledPostWorkerOptions {
  maxAttempts?: number;
  retrySeconds?: number;
}

export interface ScheduledPostProcessResult {
  processed: boolean;
  status: 'idle' | 'sent' | 'failed' | 'retried' | 'skipped';
  scheduledPostId?: string;
  sentPostId?: string | null;
  nextScheduledId?: string | null;
  reason?: string;
}

export interface SweepExpiredBurnPostsResult {
  burnedCount: number;
}

export interface SweepExpiredPollsResult {
  closedCount: number;
}

export function processNextScheduledPost(
  poolOrClient: unknown,
  opts?: ScheduledPostWorkerOptions,
): Promise<ScheduledPostProcessResult>;

export function sweepExpiredBurnPosts(
  poolOrClient: unknown,
): Promise<SweepExpiredBurnPostsResult>;

export function sweepExpiredPolls(
  poolOrClient: unknown,
): Promise<SweepExpiredPollsResult>;
