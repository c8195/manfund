'use client';

import { MessageSquare } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface PostRow { id: string; post_kind: string; title: string; body: string; source_attribution: string | null; created_at: string }

export default function CommunityPage() {
  const { account } = useAuth();
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [body, setBody] = useState('');
  const [postKind, setPostKind] = useState<'UPDATE' | 'QUESTION' | 'REVIEW'>('UPDATE');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch<{ posts: PostRow[] }>('community/feed');
    if (res.ok) setPosts(res.data.posts ?? []);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setNotice(null);
    const res = await apiFetch('community/posts', { method: 'POST', body: { postKind, body } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setBody('');
    await load();
    setNotice({ tone: 'success', text: 'Posted to chronological community feed.' });
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L4 · Creator Community &amp; Q&amp;A</p>
          <h1 className="mf-h1">Community feed &amp; discussions</h1>
          <p className="mf-lead">Chronological feed with zero engagement manipulation, attributed news queue, Q&amp;A, consent-gated DMs, and non-financial polls.</p>
        </div>
        <Badge tone="info"><MessageSquare size={12} /> Chronological</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {account && (
        <form className="mf-card mf-stack" onSubmit={publish}>
          <Field htmlFor="cm-kind" label="Post type">
            <select id="cm-kind" className="mf-select" value={postKind} onChange={e => setPostKind(e.target.value as 'UPDATE' | 'QUESTION' | 'REVIEW')}>
              <option value="UPDATE">Filmmaker update</option>
              <option value="QUESTION">Craft Q&amp;A question</option>
              <option value="REVIEW">Film review / discussion</option>
            </select>
          </Field>
          <Field htmlFor="cm-body" label="Message"><textarea id="cm-body" className="mf-textarea" value={body} onChange={e => setBody(e.target.value)} required /></Field>
          <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Post</button>
        </form>
      )}
      <div className="mf-stack">
        {posts.length === 0 ? <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>No public community posts yet.</p></div> : posts.map(p => (
          <article key={p.id} className="mf-card mf-stack-sm">
            <div className="mf-row-between"><Badge tone="info">{p.post_kind}</Badge><span className="mf-hint">{new Date(p.created_at).toLocaleString()}</span></div>
            <p style={{ margin: 0 }}>{p.body}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
