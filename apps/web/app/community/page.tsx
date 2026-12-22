'use client';

import { Mail, MessageSquare, Send, UserPlus, Vote } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface PostRow { id: string; post_kind: string; title: string; body: string; source_attribution: string | null; created_at: string }

export default function CommunityPage() {
  const { account } = useAuth();
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [body, setBody] = useState('');
  const [postKind, setPostKind] = useState<'UPDATE' | 'QUESTION' | 'REVIEW' | 'NEWS_SUBMISSION'>('UPDATE');
  const [sourceAttr, setSourceAttr] = useState('');

  const [commentPostId, setCommentPostId] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [acceptCommentId, setAcceptCommentId] = useState('');

  const [followTarget, setFollowTarget] = useState('');
  const [dmRecipient, setDmRecipient] = useState('');
  const [dmThreadId, setDmThreadId] = useState('');
  const [dmBody, setDmBody] = useState('');

  const [pollQ, setPollQ] = useState('');
  const [pollOpts, setPollOpts] = useState('Cut A, Cut B');
  const [votePollId, setVotePollId] = useState('');
  const [voteIdx, setVoteIdx] = useState(0);

  const [nlOptIn, setNlOptIn] = useState(false);
  const [nlFreq, setNlFreq] = useState<'WEEKLY' | 'MONTHLY'>('WEEKLY');

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch<{ posts: PostRow[] }>('community/feed');
    if (res.ok) setPosts(res.data.posts ?? []);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function callPost(endpoint: string, payload: unknown, okMsg: string, onOk?: (d: Record<string, unknown>) => void) {
    setBusy(true); setNotice(null);
    const res = await apiFetch<Record<string, unknown>>(endpoint, { method: 'POST', body: payload });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    onOk?.(res.data);
    await load();
    setNotice({ tone: 'success', text: okMsg });
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L4 · Creator Community, Q&amp;A, DMs &amp; Polls (MF-041–060)</p>
          <h1 className="mf-h1">Community feed &amp; discussions</h1>
          <p className="mf-lead">Chronological feed with zero engagement manipulation, attributed news editorial hold, Q&amp;A, consent-gated DMs, and non-financial polls.</p>
        </div>
        <Badge tone="info"><MessageSquare size={12} /> Chronological</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <div className="mf-stack">
          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={e => { e.preventDefault(); void callPost('community/posts', { postKind, body, sourceAttribution: sourceAttr || undefined }, postKind === 'NEWS_SUBMISSION' ? 'News submission held in PENDING_EDITORIAL queue.' : 'Posted to chronological feed.', () => { setBody(''); setSourceAttr(''); }); }}>
              <h2 className="mf-h2">Create post</h2>
              <select className="mf-select" value={postKind} onChange={e => setPostKind(e.target.value as typeof postKind)}>
                <option value="UPDATE">Filmmaker update</option>
                <option value="QUESTION">Craft Q&amp;A question</option>
                <option value="REVIEW">Film review / discussion</option>
                <option value="NEWS_SUBMISSION">Industry news submission (editorial queue)</option>
              </select>
              {postKind === 'NEWS_SUBMISSION' && (
                <input className="mf-input" placeholder="Source attribution URL (required)" value={sourceAttr} onChange={e => setSourceAttr(e.target.value)} required />
              )}
              <textarea className="mf-textarea" value={body} onChange={e => setBody(e.target.value)} placeholder="Share a production update, question, or film review…" required />
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Post</button>
            </form>
          )}

          {posts.length === 0 ? <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>No public community posts yet.</p></div> : posts.map(p => (
            <article key={p.id} className="mf-card mf-stack-sm">
              <div className="mf-row-between"><Badge tone="info">{p.post_kind}</Badge><span className="mf-hint">{new Date(p.created_at).toLocaleString()}</span></div>
              <p style={{ margin: 0 }}>{p.body}</p>
              {account && (
                <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setCommentPostId(p.id)}>Reply / answer</button>
              )}
            </article>
          ))}

          {account && commentPostId && (
            <form className="mf-card mf-stack-sm" onSubmit={e => { e.preventDefault(); void callPost('community/comments', { postId: commentPostId, body: commentBody }, 'Comment / answer posted.', d => { setCommentBody(''); setAcceptCommentId(String(d.id ?? '')); }); }}>
              <strong>Reply to post {commentPostId.slice(0, 8)}…</strong>
              <input className="mf-input" placeholder="Write answer or comment" value={commentBody} onChange={e => setCommentBody(e.target.value)} required />
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Post reply</button>
            </form>
          )}
          {account && acceptCommentId && (
            <div className="mf-card mf-row-between">
              <span className="mf-mono" style={{ fontSize: '0.8rem' }}>Comment {acceptCommentId.slice(0, 8)}…</span>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void callPost('community/comments/accept', { commentId: acceptCommentId }, 'Accepted as Q&A solution.')}>Accept answer (author)</button>
            </div>
          )}
        </div>

        {account && (
          <div className="mf-stack">
            <div className="mf-card mf-stack-sm">
              <h2 className="mf-h2"><UserPlus size={16} /> Follow creator (MF-041)</h2>
              <input className="mf-input mf-mono" placeholder="Creator account UUID" value={followTarget} onChange={e => setFollowTarget(e.target.value)} />
              <div className="mf-row" style={{ gap: '0.4rem' }}>
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !followTarget.trim()} onClick={() => void callPost('community/follow', { targetId: followTarget.trim() }, 'Following creator.')}>Follow</button>
                <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" disabled={busy || !followTarget.trim()} onClick={() => void callPost('community/follow', { targetId: followTarget.trim(), unfollow: true }, 'Unfollowed creator.')}>Unfollow</button>
              </div>
            </div>

            <div className="mf-card mf-stack-sm">
              <h2 className="mf-h2"><Send size={16} /> Consent-gated DMs (MF-050/051)</h2>
              <input className="mf-input mf-mono" placeholder="Recipient account UUID" value={dmRecipient} onChange={e => setDmRecipient(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !dmRecipient.trim()} onClick={() => void callPost('community/dm/request', { recipientId: dmRecipient.trim() }, 'DM request sent (blocked until accepted).', d => setDmThreadId(String(d.id ?? '')))}>Request DM</button>
              <input className="mf-input mf-mono" placeholder="Thread ID (UUID)" value={dmThreadId} onChange={e => setDmThreadId(e.target.value)} />
              <div className="mf-row" style={{ gap: '0.4rem' }}>
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !dmThreadId.trim()} onClick={() => void callPost('community/dm/respond', { threadId: dmThreadId.trim(), status: 'ACCEPTED' }, 'DM thread accepted.')}>Accept</button>
                <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" disabled={busy || !dmThreadId.trim()} onClick={() => void callPost('community/dm/respond', { threadId: dmThreadId.trim(), status: 'DECLINED' }, 'DM thread declined.')}>Decline</button>
              </div>
              <input className="mf-input" placeholder="Message body" value={dmBody} onChange={e => setDmBody(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !dmThreadId.trim() || !dmBody.trim()} onClick={() => void callPost('community/dm/send', { threadId: dmThreadId.trim(), body: dmBody }, 'DM sent.', () => setDmBody(''))}>Send message</button>
            </div>

            <div className="mf-card mf-stack-sm">
              <h2 className="mf-h2"><Vote size={16} /> Non-financial creative poll (MF-053)</h2>
              <input className="mf-input" placeholder="Poll question" value={pollQ} onChange={e => setPollQ(e.target.value)} />
              <input className="mf-input" placeholder="Options (comma-separated, 2–6)" value={pollOpts} onChange={e => setPollOpts(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !pollQ.trim()} onClick={() => void callPost('community/polls', { question: pollQ, options: pollOpts.split(',').map(s => s.trim()).filter(Boolean) }, 'Creative poll created (non-financial).', d => setVotePollId(String(d.id ?? '')))}>Create poll</button>
              <div className="mf-row" style={{ gap: '0.4rem' }}>
                <input className="mf-input mf-mono" placeholder="Poll UUID" value={votePollId} onChange={e => setVotePollId(e.target.value)} />
                <input className="mf-input" style={{ width: 70 }} type="number" min={0} max={5} value={voteIdx} onChange={e => setVoteIdx(Number(e.target.value))} />
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !votePollId.trim()} onClick={() => void callPost('community/polls/vote', { pollId: votePollId.trim(), optionIndex: voteIdx }, 'Vote recorded.')}>Vote</button>
              </div>
            </div>

            <div className="mf-card mf-stack-sm">
              <h2 className="mf-h2"><Mail size={16} /> Opt-in digest (MF-059)</h2>
              <ToggleSwitch id="nl-opt" checked={nlOptIn} onCheckedChange={setNlOptIn} label="Opt in to digest notifications" />
              <select className="mf-select" value={nlFreq} onChange={e => setNlFreq(e.target.value as 'WEEKLY' | 'MONTHLY')}>
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </select>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void callPost('community/newsletter', { optedIn: nlOptIn, frequency: nlFreq }, 'Digest preference saved.')}>Save digest preference</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
