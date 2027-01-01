'use client';

import {
  Bookmark,
  Check,
  Clock,
  Flame,
  Pin,
  Plus,
  Send,
  SmilePlus,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { Badge } from '../ui';
import { UnsavedChangesBanner } from '../unsaved-changes-banner';
import type { ChannelsCopy } from './copy';
import {
  QUICK_EMOJIS,
  formatChannelLabel,
  formatLocalDateTimeInput,
  type ChannelBookmarkRow,
  type ChannelPostRow,
  type CustomEmojiRow,
  type JoinRequestRow,
  type SlashCommandOption,
  type SlashExecutionResult,
  type WorkspaceChannel,
} from './types';

export function ChannelTimelinePane({
  accountId,
  accountHandle,
  activeChannel,
  mobileHidden,
  copy: c,
  saveLabel,
  busy,
  pinnedOnly,
  setPinnedOnly,
  membersCount,
  bookmarks,
  bookmarkFormOpen,
  setBookmarkFormOpen,
  bmEmoji,
  setBmEmoji,
  bmDisplayName,
  setBmDisplayName,
  bmUrl,
  setBmUrl,
  onMarkChannelRead,
  onOpenMembersInspector,
  onReorderBookmark,
  onDeleteBookmark,
  onSaveBookmark,
  joinRequests,
  onWithdrawJoinRequest,
  onRequestJoinChannel,
  onJoinPublicChannel,
  visiblePosts,
  renderPostCard,
  activeTypingHandles,
  composerPriority,
  setComposerPriority,
  composerBurnOnRead,
  setComposerBurnOnRead,
  composerBurnTtl,
  setComposerBurnTtl,
  composerScheduleMode,
  setComposerScheduleMode,
  composerScheduledAt,
  setComposerScheduledAt,
  composerRecurrence,
  setComposerRecurrence,
  composerEmojiOpen,
  setComposerEmojiOpen,
  draftStatusText,
  emojis,
  composerBody,
  setComposerBody,
  hasUnsavedChanges = false,
  slashSuggestions,
  lastSlashResult,
  setLastSlashResult,
  onTypingKeystroke,
  onTypingBlur,
  onComposerSubmit,
  onOpenCreateChannel,
}: {
  accountId: string;
  accountHandle: string | null | undefined;
  activeChannel: WorkspaceChannel | null;
  mobileHidden: boolean;
  copy: ChannelsCopy;
  saveLabel: string;
  busy: boolean;
  pinnedOnly: boolean;
  setPinnedOnly: (updater: (v: boolean) => boolean) => void;
  membersCount: number;
  bookmarks: ChannelBookmarkRow[];
  bookmarkFormOpen: boolean;
  setBookmarkFormOpen: (updater: (v: boolean) => boolean) => void;
  bmEmoji: string;
  setBmEmoji: (v: string) => void;
  bmDisplayName: string;
  setBmDisplayName: (v: string) => void;
  bmUrl: string;
  setBmUrl: (v: string) => void;
  onMarkChannelRead: () => void;
  onOpenMembersInspector: () => void;
  onReorderBookmark: (idx: number) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
  onSaveBookmark: () => void;
  joinRequests: JoinRequestRow[];
  onWithdrawJoinRequest: (requestId: string) => void;
  onRequestJoinChannel: (channelId: string) => void;
  onJoinPublicChannel: (channelId: string, handle: string | null | undefined) => void;
  visiblePosts: ChannelPostRow[];
  renderPostCard: (post: ChannelPostRow, inThread?: boolean) => ReactNode;
  activeTypingHandles: string[];
  composerPriority: 'standard' | 'important' | 'urgent';
  setComposerPriority: (v: 'standard' | 'important' | 'urgent') => void;
  composerBurnOnRead: boolean;
  setComposerBurnOnRead: (v: boolean) => void;
  composerBurnTtl: number;
  setComposerBurnTtl: (v: number) => void;
  composerScheduleMode: boolean;
  setComposerScheduleMode: (v: boolean) => void;
  composerScheduledAt: string;
  setComposerScheduledAt: (v: string) => void;
  composerRecurrence: '' | 'daily' | 'weekly' | 'monthly';
  setComposerRecurrence: (v: '' | 'daily' | 'weekly' | 'monthly') => void;
  composerEmojiOpen: boolean;
  setComposerEmojiOpen: (updater: (v: boolean) => boolean) => void;
  draftStatusText: string | null;
  emojis: CustomEmojiRow[];
  composerBody: string;
  setComposerBody: (updater: string | ((prev: string) => string)) => void;
  hasUnsavedChanges?: boolean;
  slashSuggestions: SlashCommandOption[];
  lastSlashResult: SlashExecutionResult | null;
  setLastSlashResult: (v: SlashExecutionResult | null) => void;
  onTypingKeystroke: (value: string) => void;
  onTypingBlur: () => void;
  onComposerSubmit: (e: FormEvent) => void;
  onOpenCreateChannel: () => void;
}) {
  return (
    <section className="mf-chat-pane" data-mobile-hidden={mobileHidden ? 'true' : 'false'} aria-label="Channel timeline">
      {!activeChannel ? (
        <div className="mf-chat-scroll" style={{ justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
          <p className="mf-muted">{c.selectChannelPrompt}</p>
          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" onClick={onOpenCreateChannel}>
            <Plus size={14} /> {c.createFirstChannelBtn}
          </button>
        </div>
      ) : (
        <>
          <div className="mf-chat-pane-head">
            <div style={{ minWidth: 0 }}>
              <div className="mf-row" style={{ gap: '0.45rem' }}>
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  {activeChannel.channelType === 'private' ? '🔒 ' : activeChannel.channelType === 'public' ? '# ' : ''}
                  {formatChannelLabel(activeChannel, accountId)}
                </h2>
                <Badge tone="neutral">{activeChannel.channelType}</Badge>
                {activeChannel.archivedAt && <Badge tone="warning">{c.archivedBadge}</Badge>}
              </div>
              {activeChannel.purpose && (
                <div className="mf-hint" style={{ marginTop: '0.15rem' }}>{activeChannel.purpose}</div>
              )}
            </div>
            <div className="mf-row" style={{ gap: '0.35rem' }}>
              {activeChannel.isMember && (
                <>
                  <button
                    type="button"
                    className={`mf-btn mf-btn-sm ${pinnedOnly ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
                    aria-pressed={pinnedOnly}
                    onClick={() => setPinnedOnly((v) => !v)}
                  >
                    <Pin size={13} /> {c.pinnedBtn}
                  </button>
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    onClick={onMarkChannelRead}
                  >
                    <Check size={13} /> {c.markReadBtn}
                  </button>
                </>
              )}
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                onClick={onOpenMembersInspector}
              >
                <Users size={13} /> {activeChannel.memberCount || membersCount}
              </button>
            </div>
          </div>

          {/* Bookmark bar */}
          {activeChannel.isMember && (
            <div className="mf-chat-bookmarks">
              <Bookmark size={13} color="var(--mf-ink-muted)" />
              {bookmarks.map((bm, idx) => (
                <div key={bm.id} className="mf-row" style={{ gap: '0.2rem' }}>
                  <a href={bm.url} target="_blank" rel="noopener noreferrer" className="mf-chip" style={{ padding: '0.15rem 0.55rem', fontSize: '0.76rem' }}>
                    <span>{bm.emoji || '🔗'}</span>
                    <span>{bm.displayName}</span>
                  </a>
                  {idx > 0 && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      style={{ padding: '0.1rem 0.25rem', minHeight: 22 }}
                      aria-label={`Move bookmark ${bm.displayName} left`}
                      onClick={() => onReorderBookmark(idx)}
                    >
                      ←
                    </button>
                  )}
                  <button
                    type="button"
                    className="mf-btn mf-btn-ghost mf-btn-sm"
                    style={{ padding: '0.1rem 0.25rem', minHeight: 22 }}
                    aria-label={`Delete bookmark ${bm.displayName}`}
                    onClick={() => onDeleteBookmark(bm.id)}
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                style={{ minHeight: 26, fontSize: '0.76rem' }}
                onClick={() => setBookmarkFormOpen((v) => !v)}
              >
                {c.addBookmarkBtn}
              </button>
              {bookmarkFormOpen && (
                <div className="mf-row" style={{ width: '100%', marginTop: '0.3rem' }}>
                  <input aria-label={c.bmEmojiLabel} className="mf-input" style={{ width: 52, minHeight: 32 }} value={bmEmoji} onChange={(e) => setBmEmoji(e.target.value)} />
                  <input aria-label={c.bmTitleLabel} className="mf-input" style={{ flex: 1, minHeight: 32 }} placeholder={c.bmTitlePlaceholder} value={bmDisplayName} onChange={(e) => setBmDisplayName(e.target.value)} />
                  <input aria-label={c.bmUrlLabel} className="mf-input" style={{ flex: 2, minHeight: 32 }} placeholder="https://..." value={bmUrl} onChange={(e) => setBmUrl(e.target.value)} />
                  <button
                    type="button"
                    className="mf-btn mf-btn-primary mf-btn-sm"
                    onClick={onSaveBookmark}
                  >
                    {saveLabel}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Non-member view for public or discoverable private channel */}
          {!activeChannel.isMember ? (
            <div className="mf-chat-scroll" style={{ justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
              <p className="mf-lead">
                {activeChannel.channelType === 'private'
                  ? c.privateRequiresApproval
                  : c.joinPublicPrompt}
              </p>
              {activeChannel.channelType === 'private' ? (
                (() => {
                  const pendingReq = joinRequests.find(
                    (jr) => jr.channelId === activeChannel.id && jr.requesterId === accountId && jr.status === 'PENDING',
                  );
                  return pendingReq ? (
                    <div className="mf-row">
                      <Badge tone="warning">{c.joinPendingBadge}</Badge>
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        onClick={() => onWithdrawJoinRequest(pendingReq.id)}
                      >
                        {c.withdrawRequestBtn}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="mf-btn mf-btn-primary"
                      onClick={() => onRequestJoinChannel(activeChannel.id)}
                    >
                      {c.requestToJoinBtn}
                    </button>
                  );
                })()
              ) : (
                <button
                  type="button"
                  className="mf-btn mf-btn-primary"
                  onClick={() => onJoinPublicChannel(activeChannel.id, accountHandle)}
                >
                  {c.joinPrefix}{activeChannel.slug}
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Timeline messages */}
              <div className="mf-chat-scroll">
                {visiblePosts.length === 0 ? (
                  <p className="mf-muted" style={{ margin: '1rem auto' }}>
                    {pinnedOnly ? c.noPinnedMsgs : c.noMsgsYet}
                  </p>
                ) : (
                  visiblePosts.map((p) => renderPostCard(p, false))
                )}
              </div>

              {/* Typing Indicator */}
              <div className="mf-typing-bar" role="status" aria-live="polite">
                {activeTypingHandles.length > 0 && (
                  <span>
                    {activeTypingHandles.join(', ')} {activeTypingHandles.length === 1 ? c.isTyping : c.areTyping}
                  </span>
                )}
              </div>

              {/* Composer */}
              <UnsavedChangesBanner isDirty={hasUnsavedChanges} />
              <form className="mf-chat-composer" onSubmit={onComposerSubmit}>
                <div className="mf-row-between" style={{ gap: '0.4rem' }}>
                  <div className="mf-row" style={{ gap: '0.4rem' }}>
                    <select
                      aria-label={c.msgPriorityLabel}
                      className="mf-select"
                      style={{ width: 'auto', minHeight: 32, padding: '0.2rem 0.5rem', fontSize: '0.78rem' }}
                      value={composerPriority}
                      onChange={(e) => setComposerPriority(e.target.value as typeof composerPriority)}
                    >
                      <option value="standard">{c.prioStandard}</option>
                      <option value="important">{c.prioImportant}</option>
                      <option value="urgent">{c.prioUrgent}</option>
                    </select>

                    <button
                      type="button"
                      className={`mf-btn mf-btn-sm ${composerBurnOnRead ? 'mf-btn-danger' : 'mf-btn-secondary'}`}
                      aria-pressed={composerBurnOnRead}
                      onClick={() => {
                        const next = !composerBurnOnRead;
                        setComposerBurnOnRead(next);
                        if (next) setComposerScheduleMode(false);
                      }}
                    >
                      <Flame size={13} /> {c.burnOnReadBtn}
                    </button>

                    {composerBurnOnRead && (
                      <select
                        aria-label={c.burnSecondsLabel}
                        className="mf-select"
                        style={{ width: 'auto', minHeight: 32, padding: '0.2rem 0.5rem', fontSize: '0.78rem' }}
                        value={composerBurnTtl}
                        onChange={(e) => setComposerBurnTtl(Number(e.target.value))}
                      >
                        <option value={2}>2s</option>
                        <option value={5}>5s</option>
                        <option value={10}>10s</option>
                        <option value={30}>30s</option>
                        <option value={60}>60s</option>
                        <option value={300}>300s</option>
                      </select>
                    )}

                    <button
                      type="button"
                      className={`mf-btn mf-btn-sm ${composerScheduleMode ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
                      aria-pressed={composerScheduleMode}
                      onClick={() => {
                        const next = !composerScheduleMode;
                        setComposerScheduleMode(next);
                        if (next) {
                          setComposerBurnOnRead(false);
                          if (!composerScheduledAt) {
                            setComposerScheduledAt(formatLocalDateTimeInput(new Date(Date.now() + 30 * 60_000)));
                          }
                        }
                      }}
                    >
                      <Clock size={13} /> {c.scheduleBtn}
                    </button>

                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      aria-label={c.insertEmojiLabel}
                      aria-expanded={composerEmojiOpen}
                      onClick={() => setComposerEmojiOpen((v) => !v)}
                    >
                      <SmilePlus size={13} />
                    </button>
                  </div>
                  {draftStatusText && <span className="mf-hint">{draftStatusText}</span>}
                </div>

                {composerEmojiOpen && (
                  <div className="mf-card-subtle mf-row" style={{ padding: '0.4rem 0.6rem', gap: '0.3rem' }}>
                    {QUICK_EMOJIS.map((q) => (
                      <button
                        key={q.name}
                        type="button"
                        className="mf-reaction-btn"
                        onClick={() => {
                          setComposerBody((b) => `${b}${b && !b.endsWith(' ') ? ' ' : ''}${q.glyph} `);
                          setComposerEmojiOpen(() => false);
                        }}
                      >
                        {q.glyph}
                      </button>
                    ))}
                    {emojis.map((em) => (
                      <button
                        key={em.id}
                        type="button"
                        className="mf-reaction-btn"
                        onClick={() => {
                          setComposerBody((b) => `${b}${b && !b.endsWith(' ') ? ' ' : ''}:${em.name}: `);
                          setComposerEmojiOpen(() => false);
                        }}
                      >
                        {em.glyph || `:${em.name}:`}
                      </button>
                    ))}
                  </div>
                )}

                {composerScheduleMode && (
                  <div className="mf-row" style={{ gap: '0.4rem' }}>
                    <input
                      aria-label={c.scheduledTimeLabel}
                      type="datetime-local"
                      className="mf-input"
                      style={{ flex: 1, minHeight: 34 }}
                      value={composerScheduledAt}
                      onChange={(e) => setComposerScheduledAt(e.target.value)}
                      required
                    />
                    <select
                      aria-label={c.recurrenceLabel}
                      className="mf-select"
                      style={{ width: 'auto', minHeight: 34 }}
                      value={composerRecurrence}
                      onChange={(e) => setComposerRecurrence(e.target.value as typeof composerRecurrence)}
                    >
                      <option value="">{c.recOnce}</option>
                      <option value="daily">{c.recDaily}</option>
                      <option value="weekly">{c.recWeekly}</option>
                      <option value="monthly">{c.recMonthly}</option>
                    </select>
                  </div>
                )}

                {slashSuggestions.length > 0 && (
                  <div
                    className="mf-card-subtle mf-stack-sm"
                    style={{ padding: '0.45rem 0.65rem', gap: '0.3rem' }}
                    data-testid="slash-autocomplete-list"
                    role="listbox"
                    aria-label="Slash command suggestions"
                  >
                    <div className="mf-hint" style={{ fontSize: '0.74rem' }}>
                      <Terminal size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      {c.slashHint}
                    </div>
                    {slashSuggestions.map((cmd) => (
                      <button
                        key={cmd.id}
                        type="button"
                        role="option"
                        aria-selected={false}
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        style={{ justifyContent: 'space-between', textAlign: 'left', width: '100%' }}
                        data-testid={`slash-suggestion-${cmd.triggerWord}`}
                        onClick={() => setComposerBody(`/${cmd.triggerWord} `)}
                      >
                        <span>
                          <strong>/{cmd.triggerWord}</strong>{' '}
                          {cmd.autoCompleteHint && <span className="mf-muted">{cmd.autoCompleteHint}</span>}
                        </span>
                        {cmd.description && <span className="mf-hint">{cmd.description}</span>}
                      </button>
                    ))}
                  </div>
                )}

                {lastSlashResult && (
                  <div
                    className="mf-card-subtle mf-row-between"
                    style={{ padding: '0.5rem 0.7rem', gap: '0.5rem' }}
                    data-testid="slash-execution-result"
                    role="status"
                  >
                    <div className="mf-stack-sm" style={{ gap: '0.15rem' }}>
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        <Badge tone={lastSlashResult.blockedSsrf ? 'danger' : 'info'}>
                          <Terminal size={11} /> {lastSlashResult.responseType}
                        </Badge>
                        <span className="mf-hint mf-mono">{lastSlashResult.commandText}</span>
                      </div>
                      <span style={{ fontSize: '0.84rem' }}>{lastSlashResult.responseText}</span>
                    </div>
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      aria-label={c.dismissSlashLabel}
                      onClick={() => setLastSlashResult(null)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                )}

                <div className="mf-row" style={{ alignItems: 'flex-end', gap: '0.5rem' }}>
                  <textarea
                    aria-label={`${c.messagePrefix} ${formatChannelLabel(activeChannel, accountId)}`}
                    className="mf-textarea"
                    style={{ flex: 1, minHeight: 54 }}
                    placeholder={
                      composerBurnOnRead
                        ? `${c.burnPlaceholderPrefix}${composerBurnTtl}${c.burnPlaceholderSuffix}`
                        : `${c.messagePrefix} ${formatChannelLabel(activeChannel, accountId)}…`
                    }
                    value={composerBody}
                    onChange={(e) => {
                      setComposerBody(e.target.value);
                      onTypingKeystroke(e.target.value);
                    }}
                    onBlur={onTypingBlur}
                    disabled={Boolean(activeChannel.archivedAt)}
                  />
                  <button
                    type="submit"
                    className="mf-btn mf-btn-primary"
                    disabled={busy || !composerBody.trim() || Boolean(activeChannel.archivedAt)}
                  >
                    <Send size={15} /> {composerScheduleMode ? c.scheduleBtn : c.sendBtn}
                  </button>
                </div>
              </form>
            </>
          )}
        </>
      )}
    </section>
  );
}
