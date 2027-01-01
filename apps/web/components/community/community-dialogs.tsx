'use client';

import { ShieldAlert } from 'lucide-react';
import { FeedComposer } from '../feed-composer';
import type { FeedPost, FeedPostRevision, FeedThreadgate } from '../feed-post-card';
import { TextDiffViewer } from '../text-diff-viewer';
import { Badge, Dialog, DialogContent, Field, ToggleSwitch } from '../ui';

export function CommunityDialogs({
  quoteTarget,
  onCloseQuote,
  onQuoteCreated,
  editTarget,
  editBody,
  editCw,
  onEditBodyChange,
  onEditCwChange,
  onCloseEdit,
  onSaveEdit,
  historyTarget,
  revisions,
  revisionPrefix,
  initialVersionLabel,
  onCloseHistory,
  threadgateTarget,
  gateScope,
  gateAllowQuotes,
  gateQuoteMode,
  onGateScopeChange,
  onGateAllowQuotesChange,
  onGateQuoteModeChange,
  onCloseThreadgate,
  onSaveThreadgate,
  flagTarget,
  flagReason,
  flagComment,
  onFlagReasonChange,
  onFlagCommentChange,
  onCloseFlag,
  onSubmitFlag,
  cancelLabel,
  busy,
}: {
  quoteTarget: FeedPost | null;
  onCloseQuote: () => void;
  onQuoteCreated: () => void;
  editTarget: FeedPost | null;
  editBody: string;
  editCw: string;
  onEditBodyChange: (v: string) => void;
  onEditCwChange: (v: string) => void;
  onCloseEdit: () => void;
  onSaveEdit: (e: React.FormEvent) => void;
  historyTarget: FeedPost | null;
  revisions: FeedPostRevision[];
  revisionPrefix: string;
  initialVersionLabel: string;
  onCloseHistory: () => void;
  threadgateTarget: FeedPost | null;
  gateScope: FeedThreadgate['replyScope'];
  gateAllowQuotes: boolean;
  gateQuoteMode: FeedThreadgate['quoteApprovalMode'];
  onGateScopeChange: (v: FeedThreadgate['replyScope']) => void;
  onGateAllowQuotesChange: (v: boolean) => void;
  onGateQuoteModeChange: (v: FeedThreadgate['quoteApprovalMode']) => void;
  onCloseThreadgate: () => void;
  onSaveThreadgate: (e: React.FormEvent) => void;
  flagTarget: FeedPost | null;
  flagReason: string;
  flagComment: string;
  onFlagReasonChange: (v: string) => void;
  onFlagCommentChange: (v: string) => void;
  onCloseFlag: () => void;
  onSubmitFlag: (e: React.FormEvent) => void;
  cancelLabel: string;
  busy: boolean;
}) {
  return (
    <>
      <Dialog open={Boolean(quoteTarget)} onOpenChange={(open) => { if (!open) onCloseQuote(); }}>
        <DialogContent title="Quote post" description="Add your commentary while referencing the original post.">
          {quoteTarget && (
            <FeedComposer
              quotedPost={quoteTarget}
              compact
              submitLabel="Publish quote"
              onCancel={onCloseQuote}
              onCreated={onQuoteCreated}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => { if (!open) onCloseEdit(); }}>
        <DialogContent title="Edit post" description="Updates preserve immutable revision history.">
          <form className="mf-stack" onSubmit={onSaveEdit}>
            <Field htmlFor="edit-post-body" label="Post text">
              <textarea
                id="edit-post-body"
                className="mf-textarea"
                maxLength={4000}
                value={editBody}
                onChange={(e) => onEditBodyChange(e.target.value)}
                required
              />
            </Field>
            <Field htmlFor="edit-post-cw" label="Content warning">
              <input
                id="edit-post-cw"
                className="mf-input"
                maxLength={240}
                value={editCw}
                onChange={(e) => onEditCwChange(e.target.value)}
              />
            </Field>
            <div className="mf-row-between">
              <button type="button" className="mf-btn mf-btn-ghost" onClick={onCloseEdit}>Cancel</button>
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Save changes</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(historyTarget)} onOpenChange={(open) => { if (!open) onCloseHistory(); }}>
        <DialogContent title="Edit history" description="Immutable revision ledger for this post.">
          <div className="mf-stack-sm">
            {revisions.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0 }}>No edit revisions recorded yet.</p>
            ) : (
              [...revisions]
                .sort((a, b) => a.revision - b.revision)
                .map((rev, idx, sorted) => {
                  const prevRev = idx > 0 ? sorted[idx - 1] : null;
                  return (
                    <div key={rev.id || rev.revision} className="mf-card-subtle mf-stack-sm">
                      <div className="mf-row-between">
                        <Badge tone="neutral">{revisionPrefix} {rev.revision}</Badge>
                        <span className="mf-hint">{rev.editedAt ? new Date(rev.editedAt).toLocaleString() : ''}</span>
                      </div>
                      {rev.contentWarning && <Badge tone="warning">Notice: {rev.contentWarning}</Badge>}
                      <TextDiffViewer
                        before={prevRev ? prevRev.body : ''}
                        after={rev.body}
                        beforeLabel={prevRev ? `${revisionPrefix} ${prevRev.revision}` : initialVersionLabel}
                        afterLabel={`${revisionPrefix} ${rev.revision}`}
                        compact
                      />
                    </div>
                  );
                })
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(threadgateTarget)} onOpenChange={(open) => { if (!open) onCloseThreadgate(); }}>
        <DialogContent title="Threadgate & quote controls" description="Control who can reply or quote this post.">
          <form className="mf-stack" onSubmit={onSaveThreadgate}>
            <Field htmlFor="modal-reply-scope" label="Who can reply">
              <select
                id="modal-reply-scope"
                className="mf-select"
                value={gateScope}
                onChange={(e) => onGateScopeChange(e.target.value as FeedThreadgate['replyScope'])}
              >
                <option value="EVERYONE">Everyone</option>
                <option value="FOLLOWERS">Followers only</option>
                <option value="MENTIONED">Mentioned accounts only</option>
                <option value="NONE">Nobody (author self-thread only)</option>
              </select>
            </Field>
            <ToggleSwitch
              id="modal-allow-quotes"
              checked={gateAllowQuotes}
              onCheckedChange={onGateAllowQuotesChange}
              label="Allow quoting"
            />
            <Field htmlFor="modal-quote-mode" label="Quote consent mode">
              <select
                id="modal-quote-mode"
                className="mf-select"
                disabled={!gateAllowQuotes}
                value={gateAllowQuotes ? gateQuoteMode : 'NONE'}
                onChange={(e) => onGateQuoteModeChange(e.target.value as FeedThreadgate['quoteApprovalMode'])}
              >
                <option value="AUTO">Automatic (detach anytime)</option>
                <option value="MANUAL">Manual approval required</option>
                <option value="NONE">Disabled</option>
              </select>
            </Field>
            <div className="mf-row-between">
              <button type="button" className="mf-btn mf-btn-ghost" onClick={onCloseThreadgate}>Cancel</button>
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Update threadgate</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(flagTarget)} onOpenChange={(open) => { if (!open) onCloseFlag(); }}>
        <DialogContent title="Flag content for review" description="Report spam, harassment, or safety concerns to governance moderators.">
          {flagTarget && (
            <form className="mf-stack" onSubmit={onSubmitFlag}>
              <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.75rem 0.9rem' }}>
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  <ShieldAlert size={14} aria-hidden="true" />
                  <strong>{flagTarget.authorHandle ? `@${flagTarget.authorHandle}` : 'Creator post'}</strong>
                </div>
                <p className="mf-muted" style={{ margin: 0 }}>
                  {flagTarget.body.slice(0, 180)}{flagTarget.body.length > 180 ? '…' : ''}
                </p>
              </div>
              <Field htmlFor="community-flag-reason" label="Reason">
                <select
                  id="community-flag-reason"
                  className="mf-select"
                  value={flagReason}
                  onChange={(e) => onFlagReasonChange(e.target.value)}
                >
                  <option value="SPAM">Spam or unsolicited promotion</option>
                  <option value="HARASSMENT">Harassment or abuse</option>
                  <option value="IMPERSONATION">Impersonation</option>
                  <option value="SENSITIVE_MEDIA">Sensitive or unlabeled media</option>
                  <option value="OFF_TOPIC">Off-topic</option>
                  <option value="MISINFORMATION">Misinformation</option>
                  <option value="SAFETY_CONCERN">Safety concern</option>
                  <option value="OTHER">Other</option>
                </select>
              </Field>
              <Field htmlFor="community-flag-comment" label="Additional details (optional)">
                <textarea
                  id="community-flag-comment"
                  className="mf-textarea"
                  maxLength={1000}
                  placeholder="Describe why this post needs moderator review…"
                  value={flagComment}
                  onChange={(e) => onFlagCommentChange(e.target.value)}
                />
              </Field>
              <div className="mf-row-between">
                <button type="button" className="mf-btn mf-btn-ghost" onClick={onCloseFlag}>{cancelLabel}</button>
                <button type="submit" className="mf-btn mf-btn-danger" disabled={busy}>Submit flag</button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
