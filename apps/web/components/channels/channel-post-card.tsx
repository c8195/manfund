'use client';

import {
  BellRing,
  Bot,
  Check,
  Eye,
  Flame,
  History,
  MessageSquare,
  Pin,
  SmilePlus,
} from 'lucide-react';
import { Badge } from '../ui';
import type { ChannelsCopy } from './copy';
import {
  QUICK_EMOJIS,
  type ChannelMemberRow,
  type ChannelPostRow,
  type CustomEmojiRow,
  type RevealedSecretState,
  type WorkspaceChannel,
} from './types';

export function ChannelPostCard({
  post,
  inThread = false,
  accountId,
  activeChannel,
  isChannelAdmin,
  members,
  emojis,
  revealed,
  nowMs,
  busy,
  copy: c,
  editLabel,
  saveLabel,
  cancelLabel,
  editingPostId,
  setEditingPostId,
  editingBody,
  setEditingBody,
  reactionPickerPostId,
  setReactionPickerPostId,
  reminderPostId,
  setReminderPostId,
  reminderAt,
  setReminderAt,
  reminderNote,
  setReminderNote,
  onBurnNow,
  onRevealSecret,
  onSaveEdit,
  onToggleReaction,
  onToggleAcknowledge,
  onOpenThread,
  onOpenRevisions,
  onTogglePin,
  onUpdatePriority,
  onOpenEmojiModal,
  onCreateReminder,
  formatLocalDateTimeInput,
}: {
  post: ChannelPostRow;
  inThread?: boolean;
  accountId: string;
  activeChannel: WorkspaceChannel | null;
  isChannelAdmin: boolean;
  members: ChannelMemberRow[];
  emojis: CustomEmojiRow[];
  revealed: RevealedSecretState | undefined;
  nowMs: number;
  busy: boolean;
  copy: ChannelsCopy;
  editLabel: string;
  saveLabel: string;
  cancelLabel: string;
  editingPostId: string | null;
  setEditingPostId: (id: string | null) => void;
  editingBody: string;
  setEditingBody: (body: string) => void;
  reactionPickerPostId: string | null;
  setReactionPickerPostId: (updater: (cur: string | null) => string | null) => void;
  reminderPostId: string | null;
  setReminderPostId: (updater: (cur: string | null) => string | null) => void;
  reminderAt: string;
  setReminderAt: (v: string) => void;
  reminderNote: string;
  setReminderNote: (v: string) => void;
  onBurnNow: (postId: string) => void;
  onRevealSecret: (postId: string) => void;
  onSaveEdit: (postId: string) => void;
  onToggleReaction: (postId: string, emojiName: string) => void;
  onToggleAcknowledge: (post: ChannelPostRow) => void;
  onOpenThread: (postId: string) => void;
  onOpenRevisions: (postId: string) => void;
  onTogglePin: (post: ChannelPostRow) => void;
  onUpdatePriority: (postId: string, priority: ChannelPostRow['priority']) => void;
  onOpenEmojiModal: () => void;
  onCreateReminder: (postId: string) => void;
  formatLocalDateTimeInput: (d: Date) => string;
}) {
  const isBurned = Boolean(post.burnedAt) || post.body === '[BURNED]';
  const remainingSec = revealed
    ? Math.max(0, Math.ceil((new Date(revealed.burnExpiresAt).getTime() - nowMs) / 1000))
    : 0;
  const memberInfo = members.find((m) => m.accountId === post.authorId);
  const presenceStatus = memberInfo?.presence?.status ?? 'offline';
  const authorLabel = post.authorHandle
    ? `@${post.authorHandle}`
    : memberInfo?.handle
      ? `@${memberInfo.handle}`
      : post.authorStageName || memberInfo?.stageName || 'Member';

  return (
    <article
      className="mf-chat-msg"
      data-priority={post.priority}
      data-post-id={post.id}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 120px' }}
    >
      <div className="mf-row-between" style={{ gap: '0.4rem' }}>
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          <span className="mf-presence-dot" data-status={presenceStatus} title={`Status: ${presenceStatus}`} />
          <strong style={{ fontSize: '0.88rem' }}>{authorLabel}</strong>
          {post.authorIsBot && (
            <Badge tone="info">
              <Bot size={11} aria-hidden="true" /> {c.botBadge}
            </Badge>
          )}
          {post.priority !== 'standard' && (
            <Badge tone={post.priority === 'urgent' ? 'danger' : 'warning'}>
              {post.priority === 'urgent' ? c.prioUrgent : c.prioImportant}
            </Badge>
          )}
          {post.isPinned && <Badge tone="info"><Pin size={11} /> {c.pinnedBadge}</Badge>}
          {post.revision > 1 && <span className="mf-hint">({c.editedLabel} v{post.revision})</span>}
        </div>
        <span className="mf-hint">
          {post.createdAt ? new Date(post.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
        </span>
      </div>

      {post.burnOnRead || post.isEphemeral ? (
        <div className="mf-burn-card" data-burned={isBurned ? 'true' : 'false'}>
          {isBurned ? (
            <div className="mf-row-between">
              <span className="mf-row" style={{ gap: '0.4rem', fontWeight: 600, fontSize: '0.84rem' }}>
                <Flame size={15} /> {c.burnedMsg}
              </span>
              <Badge tone="neutral">{c.auditedBadge}</Badge>
            </div>
          ) : revealed && remainingSec > 0 ? (
            <>
              <div className="mf-row-between">
                <Badge tone="warning"><Flame size={12} /> {c.wipingInPrefix} {remainingSec}s</Badge>
                <button
                  type="button"
                  className="mf-btn mf-btn-danger mf-btn-sm"
                  disabled={busy}
                  onClick={() => onBurnNow(post.id)}
                >
                  {c.wipeNowBtn}
                </button>
              </div>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap' }} data-testid={`revealed-body-${post.id}`}>
                {revealed.body}
              </p>
            </>
          ) : (
            <div className="mf-row-between">
              <span className="mf-row" style={{ gap: '0.4rem', fontSize: '0.85rem', fontWeight: 600 }}>
                <Flame size={15} color="var(--mf-accent)" /> {c.burnOnReadPrefix} {post.burnTtlSeconds}{c.burnCountdownSuffix}
              </span>
              <button
                type="button"
                className="mf-btn mf-btn-primary mf-btn-sm"
                disabled={busy}
                onClick={() => onRevealSecret(post.id)}
              >
                <Eye size={14} /> {c.revealSecretBtn}
              </button>
            </div>
          )}
        </div>
      ) : editingPostId === post.id ? (
        <div className="mf-stack-sm">
          <textarea
            aria-label={c.editMessageLabel}
            className="mf-textarea"
            value={editingBody}
            onChange={(e) => setEditingBody(e.target.value)}
          />
          <div className="mf-row">
            <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => onSaveEdit(post.id)}>
              {c.saveEditBtn}
            </button>
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setEditingPostId(null)}>
              {cancelLabel}
            </button>
          </div>
        </div>
      ) : (
        <p style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {post.body ?? ''}
        </p>
      )}

      {/* Reactions bar */}
      {!isBurned && (
        <div className="mf-row" style={{ gap: '0.35rem' }}>
          {post.reactions.map((rx) => {
            const custom = emojis.find((e) => e.name === rx.emojiName);
            const quick = QUICK_EMOJIS.find((q) => q.name === rx.emojiName);
            return (
              <button
                key={rx.emojiName}
                type="button"
                className="mf-reaction-btn"
                data-active={rx.reactedByMe ? 'true' : 'false'}
                onClick={() => onToggleReaction(post.id, rx.emojiName)}
                aria-label={`Reaction ${rx.emojiName}, ${rx.count}`}
              >
                {custom?.imageDataUrl ? (
                  <img src={custom.imageDataUrl} alt={`:${custom.name}:`} loading="lazy" decoding="async" width={15} height={15} />
                ) : (
                  <span>{custom?.glyph || quick?.glyph || `:${rx.emojiName}:`}</span>
                )}
                <span>{rx.count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Message action strip */}
      {!isBurned && (
        <div className="mf-row" style={{ gap: '0.3rem', marginTop: '0.1rem' }}>
          <button
            type="button"
            className="mf-btn mf-btn-ghost mf-btn-sm"
            onClick={() => setReactionPickerPostId((cur) => (cur === post.id ? null : post.id))}
          >
            <SmilePlus size={13} aria-hidden="true" /> {c.reactBtn}
          </button>

          <button
            type="button"
            className="mf-btn mf-btn-ghost mf-btn-sm"
            onClick={() => onToggleAcknowledge(post)}
            aria-pressed={post.acknowledgedByMe}
          >
            <Check size={13} /> {post.acknowledgedByMe ? c.acknowledgedBtn : c.acknowledgeBtn} ({post.acknowledgementCount})
          </button>

          {!inThread && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={() => onOpenThread(post.id)}
            >
              <MessageSquare size={13} /> {c.replyBtn}{post.replyCount > 0 ? ` (${post.replyCount})` : ''}
            </button>
          )}

          {!(post.burnOnRead || post.isEphemeral) && post.authorId === accountId && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={() => {
                setEditingPostId(post.id);
                setEditingBody(post.body ?? '');
              }}
            >
              {editLabel}
            </button>
          )}

          {!(post.burnOnRead || post.isEphemeral) && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={() => onOpenRevisions(post.id)}
            >
              <History size={13} /> {c.historyBtn}
            </button>
          )}

          {(isChannelAdmin || activeChannel?.channelType === 'dm' || activeChannel?.channelType === 'group_dm') && (
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={() => onTogglePin(post)}
            >
              <Pin size={13} /> {post.isPinned ? c.unpinBtn : c.pinBtn}
            </button>
          )}

          {!(post.burnOnRead || post.isEphemeral) && (post.authorId === accountId || isChannelAdmin) && (
            <select
              aria-label={c.updatePriorityLabel}
              className="mf-select"
              style={{ width: 'auto', minHeight: 28, padding: '0.1rem 0.4rem', fontSize: '0.75rem' }}
              value={post.priority}
              onChange={(e) => onUpdatePriority(post.id, e.target.value as ChannelPostRow['priority'])}
            >
              <option value="standard">standard</option>
              <option value="important">important</option>
              <option value="urgent">urgent</option>
            </select>
          )}

          <button
            type="button"
            className="mf-btn mf-btn-ghost mf-btn-sm"
            onClick={() => {
              setReminderPostId((cur) => (cur === post.id ? null : post.id));
              const in15m = new Date(Date.now() + 15 * 60_000);
              setReminderAt(formatLocalDateTimeInput(in15m));
            }}
          >
            <BellRing size={13} /> {c.remindMeBtn}
          </button>
        </div>
      )}

      {reactionPickerPostId === post.id && (
        <div className="mf-card-subtle mf-row" style={{ padding: '0.45rem 0.6rem', gap: '0.35rem' }}>
          {QUICK_EMOJIS.map((q) => (
            <button
              key={q.name}
              type="button"
              className="mf-reaction-btn"
              onClick={() => onToggleReaction(post.id, q.name)}
            >
              <span>{q.glyph}</span> <span>:{q.name}:</span>
            </button>
          ))}
          {emojis.map((em) => (
            <button
              key={em.id}
              type="button"
              className="mf-reaction-btn"
              onClick={() => onToggleReaction(post.id, em.name)}
            >
              {em.imageDataUrl ? (
                <img src={em.imageDataUrl} alt={`:${em.name}:`} loading="lazy" decoding="async" width={15} height={15} />
              ) : (
                <span>{em.glyph || '✨'}</span>
              )}
              <span>:{em.name}:</span>
            </button>
          ))}
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={onOpenEmojiModal}>
            {c.addCustomEmojiBtn}
          </button>
        </div>
      )}

      {reminderPostId === post.id && (
        <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.55rem 0.7rem' }}>
          <div className="mf-row">
            <input
              aria-label={c.reminderTimeLabel}
              type="datetime-local"
              className="mf-input"
              style={{ flex: 1, minHeight: 34 }}
              value={reminderAt}
              onChange={(e) => setReminderAt(e.target.value)}
            />
            <input
              aria-label={c.reminderNoteLabel}
              className="mf-input"
              style={{ flex: 1, minHeight: 34 }}
              placeholder={c.reminderNotePlaceholder}
              value={reminderNote}
              onChange={(e) => setReminderNote(e.target.value)}
            />
            <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" onClick={() => onCreateReminder(post.id)}>
              {saveLabel}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
