'use client';

import { Bot, Info, MessageSquare, Send, Trash2, UserPlus, Users } from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { TextDiffViewer } from '../text-diff-viewer';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger, ToggleSwitch } from '../ui';
import type { ChannelsCopy } from './copy';
import type {
  ChannelMemberRow,
  ChannelPostRow,
  JoinRequestRow,
  LookupAccount,
  PostReminderRow,
  PostRevisionRow,
  ScheduledPostRow,
  ServerDraftRow,
  WorkspaceChannel,
} from './types';

export function InspectorPane({
  accountId,
  activeChannel,
  isChannelAdmin,
  mobileHidden,
  inspectorTab,
  setInspectorTab,
  copy: c,
  cancelLabel,
  closeLabel,
  busy,
  threadRootPost,
  threadReplies,
  threadTypingHandles,
  threadBody,
  setThreadBody,
  onTypingKeystroke,
  onThreadSubmit,
  renderPostCard,
  members,
  inviteLookupQuery,
  setInviteLookupQuery,
  inviteLookupResults,
  onInviteMember,
  onChangeMemberRole,
  onKickMember,
  onLeaveChannel,
  editChName,
  setEditChName,
  editChPurpose,
  setEditChPurpose,
  editChDiscoverable,
  setEditChDiscoverable,
  onSaveChannelInfo,
  joinRequests,
  onDecideJoinRequest,
  scheduledPosts,
  onCancelScheduledPost,
  reminders,
  onCompleteReminder,
  drafts,
  revisionPostId,
  setRevisionPostId,
  revisions,
  onRestoreRevision,
}: {
  accountId: string;
  activeChannel: WorkspaceChannel | null;
  isChannelAdmin: boolean;
  mobileHidden: boolean;
  inspectorTab: 'thread' | 'members' | 'info';
  setInspectorTab: (tab: 'thread' | 'members' | 'info') => void;
  copy: ChannelsCopy;
  cancelLabel: string;
  closeLabel: string;
  busy: boolean;
  threadRootPost: ChannelPostRow | null;
  threadReplies: ChannelPostRow[];
  threadTypingHandles: string[];
  threadBody: string;
  setThreadBody: (v: string) => void;
  onTypingKeystroke: (value: string, rootPostId: string) => void;
  onThreadSubmit: (e: FormEvent) => void;
  renderPostCard: (post: ChannelPostRow, inThread?: boolean) => ReactNode;
  members: ChannelMemberRow[];
  inviteLookupQuery: string;
  setInviteLookupQuery: (v: string) => void;
  inviteLookupResults: LookupAccount[];
  onInviteMember: (u: LookupAccount) => void;
  onChangeMemberRole: (accountId: string, role: string) => void;
  onKickMember: (accountId: string) => void;
  onLeaveChannel: () => void;
  editChName: string;
  setEditChName: (v: string) => void;
  editChPurpose: string;
  setEditChPurpose: (v: string) => void;
  editChDiscoverable: boolean;
  setEditChDiscoverable: (v: boolean) => void;
  onSaveChannelInfo: () => void;
  joinRequests: JoinRequestRow[];
  onDecideJoinRequest: (requestId: string, decision: 'APPROVED' | 'DECLINED') => void;
  scheduledPosts: ScheduledPostRow[];
  onCancelScheduledPost: (scheduledPostId: string) => void;
  reminders: PostReminderRow[];
  onCompleteReminder: (reminderId: string) => void;
  drafts: ServerDraftRow[];
  revisionPostId: string | null;
  setRevisionPostId: (id: string | null) => void;
  revisions: PostRevisionRow[];
  onRestoreRevision: (postId: string, revision: number) => void;
}) {
  return (
    <aside className="mf-chat-pane" data-mobile-hidden={mobileHidden ? 'true' : 'false'} aria-label="Channel inspector">
      <Tabs value={inspectorTab} onValueChange={(v) => setInspectorTab(v as typeof inspectorTab)} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div className="mf-chat-pane-head" style={{ padding: '0.55rem 0.75rem' }}>
          <TabsList>
            <TabsTrigger value="thread"><MessageSquare size={13} /> {c.threadTab}</TabsTrigger>
            <TabsTrigger value="members"><Users size={13} /> {c.membersTab}</TabsTrigger>
            <TabsTrigger value="info"><Info size={13} /> {c.infoTab}</TabsTrigger>
          </TabsList>
        </div>

        <div className="mf-chat-scroll">
          <TabsContent value="thread">
            {!threadRootPost ? (
              <p className="mf-muted" style={{ margin: 0 }}>{c.selectReplyPrompt}</p>
            ) : (
              <div className="mf-stack-sm">
                <div className="mf-eyebrow">{c.threadRootLabel}</div>
                {renderPostCard(threadRootPost, true)}
                <div className="mf-eyebrow" style={{ marginTop: '0.5rem' }}>{c.repliesLabel} ({threadReplies.length})</div>
                {threadReplies.map((r) => renderPostCard(r, true))}
                {threadTypingHandles.length > 0 && (
                  <div className="mf-hint" role="status">{threadTypingHandles.join(', ')} {c.typingInThread}</div>
                )}
                <form className="mf-stack-sm" style={{ marginTop: '0.5rem' }} onSubmit={onThreadSubmit}>
                  <textarea
                    aria-label={c.replyInThreadLabel}
                    className="mf-textarea"
                    style={{ minHeight: 60 }}
                    placeholder={c.replyInThreadPlaceholder}
                    value={threadBody}
                    onChange={(e) => {
                      setThreadBody(e.target.value);
                      onTypingKeystroke(e.target.value, threadRootPost.id);
                    }}
                  />
                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !threadBody.trim()}>
                    <Send size={13} /> {c.replyBtn}
                  </button>
                </form>
              </div>
            )}
          </TabsContent>

          <TabsContent value="members">
            {!activeChannel || !activeChannel.isMember ? (
              <p className="mf-muted" style={{ margin: 0 }}>{c.joinToViewMembers}</p>
            ) : (
              <div className="mf-stack-sm">
                {activeChannel.channelType !== 'dm' && (
                  <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem' }}>
                    <strong style={{ fontSize: '0.82rem' }}><UserPlus size={13} /> {c.inviteByHandleTitle}</strong>
                    <input
                      aria-label={c.inviteSearchLabel}
                      className="mf-input"
                      style={{ minHeight: 34, fontSize: '0.82rem' }}
                      placeholder={c.inviteSearchPlaceholder}
                      value={inviteLookupQuery}
                      onChange={(e) => setInviteLookupQuery(e.target.value)}
                    />
                    {inviteLookupResults.length > 0 && (
                      <div className="mf-stack-sm" style={{ gap: '0.25rem' }}>
                        {inviteLookupResults
                          .filter((u) => !members.some((m) => m.accountId === u.accountId))
                          .slice(0, 6)
                          .map((u) => (
                            <button
                              key={u.accountId}
                              type="button"
                              className="mf-btn mf-btn-secondary mf-btn-sm"
                              style={{ justifyContent: 'space-between' }}
                              onClick={() => onInviteMember(u)}
                            >
                              <span>{u.handle ? `@${u.handle}` : u.stageName || 'Member'}</span>
                              <span>{c.inviteBtn}</span>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}

                {members.map((m) => (
                  <div key={m.accountId} className="mf-card-subtle mf-stack-sm" style={{ padding: '0.55rem 0.65rem' }}>
                    <div className="mf-row-between">
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        <span className="mf-presence-dot" data-status={m.presence?.status ?? 'offline'} />
                        <strong style={{ fontSize: '0.84rem' }}>{m.handle ? `@${m.handle}` : m.stageName || 'Member'}</strong>
                        {m.isBot && (
                          <Badge tone="info">
                            <Bot size={11} aria-hidden="true" /> {c.botBadge}
                          </Badge>
                        )}
                      </div>
                      <Badge tone={m.role === 'owner' ? 'success' : m.role === 'admin' ? 'info' : 'neutral'}>{m.role}</Badge>
                    </div>
                    {isChannelAdmin && m.accountId !== accountId && activeChannel.channelType !== 'dm' && (
                      <div className="mf-row" style={{ gap: '0.3rem' }}>
                        <select
                          aria-label={`Role for ${m.handle || m.stageName || 'member'}`}
                          className="mf-select"
                          style={{ flex: 1, minHeight: 30, fontSize: '0.78rem', padding: '0.15rem 0.4rem' }}
                          value={m.role}
                          onChange={(e) => onChangeMemberRole(m.accountId, e.target.value)}
                        >
                          <option value="owner">owner</option>
                          <option value="admin">admin</option>
                          <option value="member">member</option>
                          <option value="guest">guest</option>
                        </select>
                        <button
                          type="button"
                          className="mf-btn mf-btn-danger mf-btn-sm"
                          style={{ minHeight: 30 }}
                          onClick={() => onKickMember(m.accountId)}
                        >
                          {c.removeBtn}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="info">
            <div className="mf-stack-sm">
              {activeChannel && activeChannel.isMember && activeChannel.channelType !== 'dm' && (
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost mf-btn-sm"
                  onClick={onLeaveChannel}
                >
                  {c.leaveChannelBtn}
                </button>
              )}

              {activeChannel && isChannelAdmin && (
                <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem' }}>
                  <strong style={{ fontSize: '0.84rem' }}>{c.channelSettingsTitle}</strong>
                  <input
                    aria-label={c.editChNameLabel}
                    className="mf-input"
                    style={{ minHeight: 34 }}
                    value={editChName}
                    onChange={(e) => setEditChName(e.target.value)}
                  />
                  <input
                    aria-label={c.editChPurposeLabel}
                    className="mf-input"
                    style={{ minHeight: 34 }}
                    placeholder={c.editChPurposePlaceholder}
                    value={editChPurpose}
                    onChange={(e) => setEditChPurpose(e.target.value)}
                  />
                  {activeChannel.channelType === 'private' && (
                    <ToggleSwitch
                      id="ch-edit-disc"
                      checked={editChDiscoverable}
                      onCheckedChange={setEditChDiscoverable}
                      label={c.discoverableToggleLabel}
                    />
                  )}
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    onClick={onSaveChannelInfo}
                  >
                    {c.saveChannelInfoBtn}
                  </button>
                </div>
              )}

              {/* Pending Join Requests (admin view) */}
              {joinRequests.filter((j) => j.status === 'PENDING' && j.channelId === activeChannel?.id).length > 0 && (
                <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem' }}>
                  <strong style={{ fontSize: '0.84rem' }}>{c.pendingRequestsTitle}</strong>
                  {joinRequests
                    .filter((j) => j.status === 'PENDING' && j.channelId === activeChannel?.id)
                    .map((jr) => (
                      <div key={jr.id} className="mf-stack-sm" style={{ gap: '0.3rem' }}>
                        <span style={{ fontSize: '0.82rem' }}>
                          {jr.requesterHandle ? `@${jr.requesterHandle}` : jr.requesterStageName || 'Requester'}
                          {jr.note ? ` · ${jr.note}` : ''}
                        </span>
                        {isChannelAdmin && jr.channelId === activeChannel?.id && (
                          <div className="mf-row" style={{ gap: '0.3rem' }}>
                            <button
                              type="button"
                              className="mf-btn mf-btn-primary mf-btn-sm"
                              onClick={() => onDecideJoinRequest(jr.id, 'APPROVED')}
                            >
                              {c.approveBtn}
                            </button>
                            <button
                              type="button"
                              className="mf-btn mf-btn-ghost mf-btn-sm"
                              onClick={() => onDecideJoinRequest(jr.id, 'DECLINED')}
                            >
                              {c.declineBtn}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              )}

              {/* Scheduled Posts Queue */}
              <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem' }}>
                <strong style={{ fontSize: '0.84rem' }}>{c.scheduledPostsTitle} ({scheduledPosts.length})</strong>
                {scheduledPosts.length === 0 ? (
                  <span className="mf-hint">{c.noScheduledPosts}</span>
                ) : (
                  scheduledPosts.map((sp) => (
                    <div key={sp.id} className="mf-stack-sm" style={{ gap: '0.2rem', borderBottom: '1px solid var(--mf-border)', paddingBottom: '0.35rem' }}>
                      <div className="mf-row-between">
                        <Badge tone={sp.status === 'SENT' ? 'success' : sp.status === 'CANCELLED' ? 'neutral' : 'info'}>
                          {sp.status}
                        </Badge>
                        <span className="mf-hint">{new Date(sp.scheduledAt).toLocaleString()}</span>
                      </div>
                      <span style={{ fontSize: '0.82rem' }}>{sp.payload.body ?? ''}</span>
                      {sp.status === 'SCHEDULED' && (
                        <button
                          type="button"
                          className="mf-btn mf-btn-ghost mf-btn-sm"
                          onClick={() => onCancelScheduledPost(sp.id)}
                        >
                          <Trash2 size={12} /> {cancelLabel}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Reminders */}
              <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem' }}>
                <strong style={{ fontSize: '0.84rem' }}>{c.remindersTitle} ({reminders.filter((r) => !r.completedAt).length})</strong>
                {reminders.filter((r) => !r.completedAt).length === 0 ? (
                  <span className="mf-hint">{c.noActiveReminders}</span>
                ) : (
                  reminders
                    .filter((r) => !r.completedAt)
                    .map((rem) => (
                      <div key={rem.id} className="mf-row-between" style={{ gap: '0.35rem' }}>
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{new Date(rem.remindAt).toLocaleString()}</div>
                          {rem.note && <div className="mf-hint">{rem.note}</div>}
                        </div>
                        <button
                          type="button"
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          onClick={() => onCompleteReminder(rem.id)}
                        >
                          {c.doneBtn}
                        </button>
                      </div>
                    ))
                )}
              </div>

              {/* Saved Drafts */}
              <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem' }}>
                <strong style={{ fontSize: '0.84rem' }}>{c.savedDraftsTitle} ({drafts.length})</strong>
                {drafts.length === 0 ? (
                  <span className="mf-hint">{c.noActiveDrafts}</span>
                ) : (
                  drafts.map((d) => (
                    <div key={d.id} className="mf-row-between">
                      <span style={{ fontSize: '0.8rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {d.payload.body || '(empty)'}
                      </span>
                      <Badge tone="neutral">v{d.version}</Badge>
                    </div>
                  ))
                )}
              </div>

              {/* Revision History Inspector */}
              {revisionPostId && (
                <div className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem' }}>
                  <div className="mf-row-between">
                    <strong style={{ fontSize: '0.84rem' }}>{c.revisionHistoryTitle}</strong>
                    <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setRevisionPostId(null)}>
                      {closeLabel}
                    </button>
                  </div>
                  {revisions.length === 0 ? (
                    <span className="mf-hint">{c.noRevisionsYet}</span>
                  ) : (
                    [...revisions]
                      .sort((a, b) => a.revision - b.revision)
                      .map((rev, idx, sorted) => {
                        const prevRev = idx > 0 ? sorted[idx - 1] : null;
                        return (
                          <div key={rev.id} className="mf-stack-sm" style={{ gap: '0.35rem', borderBottom: '1px solid var(--mf-border)', paddingBottom: '0.45rem' }}>
                            <div className="mf-row-between">
                              <Badge tone="neutral">v{rev.revision}</Badge>
                              <span className="mf-hint">{new Date(rev.editedAt).toLocaleString()}</span>
                            </div>
                            <TextDiffViewer
                              before={prevRev ? prevRev.body : ''}
                              after={rev.body}
                              beforeLabel={prevRev ? `v${prevRev.revision}` : c.emptyRevisionLabel}
                              afterLabel={`v${rev.revision}`}
                              compact
                            />
                            <button
                              type="button"
                              className="mf-btn mf-btn-secondary mf-btn-sm"
                              onClick={() => onRestoreRevision(revisionPostId, rev.revision)}
                            >
                              {c.restorePrefix} v{rev.revision}
                            </button>
                          </div>
                        );
                      })
                  )}
                </div>
              )}
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </aside>
  );
}
