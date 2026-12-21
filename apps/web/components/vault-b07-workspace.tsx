'use client';

import { Eye, FileText, FolderPlus, ShieldCheck, Users } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Field } from './ui';
import { apiFetch, formatApiError } from '../lib/api';

interface FolderRow {
  id: string;
  vault_id: string;
  name: string;
  visibility: string;
  department: string | null;
  requires_lockdown: boolean;
}

interface DocRow {
  id: string;
  folder_id: string;
  title: string;
  doc_kind: string;
  current_version_id: string;
  revision_label: string;
  version_number: number;
  page_count: number;
}

interface RosterRow {
  memberId: string;
  displayName: string;
  roleTitle: string;
  department: string;
  status: string;
  contactPreference: string;
}

interface AuditRow {
  seq: number;
  id: string;
  actorId: string;
  action: string;
  result: string;
  reason: string;
  createdAt: string;
  entryHash: string;
}

export function VaultB07Workspace({ vaultId, projectId, isOwner }: { vaultId: string; projectId: string; isOwner: boolean }) {
  const [tab, setTab] = useState<'dashboard' | 'docs' | 'roster' | 'audit'>('dashboard');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [dashboard, setDashboard] = useState<{ view?: string; leadName?: string; department?: string; roleTitle?: string; memberCount?: number; onboardingState?: string; tasks?: Array<{ id: string; title: string; department: string; status: string; due_date?: string; dueDate?: string; is_first_responsibility?: boolean; isFirstResponsibility?: boolean }> } | null>(null);
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);

  const [folderName, setFolderName] = useState('');
  const [folderVis, setFolderVis] = useState('ALL_ACTIVE_MEMBERS');
  const [folderDept, setFolderDept] = useState('');
  const [folderLockdown, setFolderLockdown] = useState(false);

  const [docFolderId, setDocFolderId] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [docKind, setDocKind] = useState('SCRIPT');
  const [docBody, setDocBody] = useState('');

  const [previewState, setPreviewState] = useState<{ token: string; page: number; pageCount: number; imageDataUrl?: string; viewerAlias?: string; title?: string; revisionLabel?: string } | null>(null);

  const [taskTitle, setTaskTitle] = useState('');
  const [taskDept, setTaskDept] = useState('Camera');
  const [taskDue, setTaskDue] = useState('');

  const loadAll = useCallback(async () => {
    const [dRes, docRes, rRes] = await Promise.all([
      apiFetch<typeof dashboard>(`engagements/dashboard?projectId=${encodeURIComponent(projectId)}`),
      apiFetch<{ folders: FolderRow[]; documents: DocRow[] }>(`engagements/docs?projectId=${encodeURIComponent(projectId)}`),
      apiFetch<{ roster: RosterRow[] }>(`engagements/roster?projectId=${encodeURIComponent(projectId)}`),
    ]);
    if (dRes.ok) setDashboard(dRes.data);
    if (docRes.ok) {
      setFolders(docRes.data.folders ?? []);
      setDocs(docRes.data.documents ?? []);
      setDocFolderId((prev) => prev || docRes.data.folders?.[0]?.id || '');
    }
    if (rRes.ok) setRoster(rRes.data.roster ?? []);
    if (isOwner) {
      const aRes = await apiFetch<{ events: AuditRow[] }>(`engagements/audit?projectId=${encodeURIComponent(projectId)}`);
      if (aRes.ok) setAudit(aRes.data.events ?? []);
    }
  }, [projectId, isOwner]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (!folderName.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('engagements/docs/folder', {
      method: 'POST',
      body: { vaultId, name: folderName.trim(), visibility: folderVis, department: folderVis === 'DEPARTMENT_ONLY' ? folderDept.trim() : null, requiresLockdown: folderLockdown },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setFolderName('');
    setNotice({ tone: 'success', text: 'Vault folder created.' });
    await loadAll();
  }

  async function handleCreateDoc(e: FormEvent) {
    e.preventDefault();
    if (!docFolderId || !docTitle.trim()) return;
    setBusy(true);
    setNotice(null);
    const pages = docBody.trim() ? docBody.split('\n---\n').map((s) => s.trim()).filter(Boolean) : [`${docTitle.trim()} — Page 1`];
    const res = await apiFetch('engagements/docs/create', {
      method: 'POST',
      body: { folderId: docFolderId, title: docTitle.trim(), docKind, revisionLabel: 'Rev 1', pages },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setDocTitle('');
    setDocBody('');
    setNotice({ tone: 'success', text: 'Document saved with immutable revision 1.' });
    await loadAll();
  }

  async function handleOpenPreview(versionId: string) {
    setBusy(true);
    setNotice(null);
    const tokRes = await apiFetch<{ previewToken: string; pageCount: number; title: string; revisionLabel: string }>('engagements/docs/preview-token', {
      method: 'POST',
      body: { documentVersionId: versionId, ttlSeconds: 120 },
    });
    if (!tokRes.ok) {
      setBusy(false);
      return setNotice({ tone: 'warning', text: formatApiError(tokRes.error, tokRes.status) });
    }
    const pageRes = await apiFetch<{ imageDataUrl: string; viewerAlias: string; page: number; pageCount: number; title: string; revisionLabel: string }>('engagements/docs/preview-page', {
      method: 'POST',
      body: { previewToken: tokRes.data.previewToken, page: 1 },
    });
    setBusy(false);
    if (!pageRes.ok) return setNotice({ tone: 'warning', text: formatApiError(pageRes.error, pageRes.status) });
    setPreviewState({
      token: tokRes.data.previewToken,
      page: pageRes.data.page,
      pageCount: pageRes.data.pageCount,
      imageDataUrl: pageRes.data.imageDataUrl,
      viewerAlias: pageRes.data.viewerAlias,
      title: pageRes.data.title,
      revisionLabel: pageRes.data.revisionLabel,
    });
  }

  async function handleChangePage(nextPage: number) {
    if (!previewState) return;
    setBusy(true);
    setNotice(null);
    const pageRes = await apiFetch<{ imageDataUrl: string; viewerAlias: string; page: number; pageCount: number }>('engagements/docs/preview-page', {
      method: 'POST',
      body: { previewToken: previewState.token, page: nextPage },
    });
    setBusy(false);
    if (!pageRes.ok) {
      setPreviewState(null);
      return setNotice({ tone: 'danger', text: formatApiError(pageRes.error, pageRes.status) });
    }
    setPreviewState((prev) => prev ? { ...prev, page: pageRes.data.page, imageDataUrl: pageRes.data.imageDataUrl, viewerAlias: pageRes.data.viewerAlias } : null);
  }

  async function handleCreateTask(e: FormEvent) {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('engagements/tasks', {
      method: 'POST',
      body: { projectId, department: taskDept.trim() || 'Camera', title: taskTitle.trim(), dueDate: taskDue || null },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setTaskTitle('');
    setNotice({ tone: 'success', text: 'Task added to project board.' });
    await loadAll();
  }

  return (
    <div className="mf-card mf-stack" style={{ marginTop: '0.5rem' }}>
      <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'dashboard' ? 'mf-btn-primary' : 'mf-btn-secondary'}`} onClick={() => setTab('dashboard')}>
          <ShieldCheck size={14} /> Dashboard &amp; Tasks
        </button>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'docs' ? 'mf-btn-primary' : 'mf-btn-secondary'}`} onClick={() => setTab('docs')}>
          <FileText size={14} /> Folders &amp; Previews ({docs.length})
        </button>
        <button type="button" className={`mf-btn mf-btn-sm ${tab === 'roster' ? 'mf-btn-primary' : 'mf-btn-secondary'}`} onClick={() => setTab('roster')}>
          <Users size={14} /> Roster ({roster.length})
        </button>
        {isOwner && (
          <button type="button" className={`mf-btn mf-btn-sm ${tab === 'audit' ? 'mf-btn-primary' : 'mf-btn-secondary'}`} onClick={() => setTab('audit')}>
            <Eye size={14} /> Audit Log ({audit.length})
          </button>
        )}
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {tab === 'dashboard' && (
        <div className="mf-stack">
          <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
            <div>
              <strong>{dashboard?.view === 'OWNER' ? 'Owner workspace' : `Crew dashboard · ${dashboard?.department ?? ''}`}</strong>
              <div className="mf-hint">Lead: {dashboard?.leadName ?? 'Project lead'}{dashboard?.memberCount != null ? ` · ${dashboard.memberCount} active crew` : ''}</div>
            </div>
            {dashboard?.onboardingState && <Badge tone="info">{dashboard.onboardingState.replaceAll('_', ' ')}</Badge>}
          </div>
          {isOwner && (
            <form onSubmit={handleCreateTask} className="mf-grid-2">
              <Field htmlFor={`task-title-${projectId}`} label="New task">
                <input id={`task-title-${projectId}`} className="mf-input" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="e.g. Lock camera test schedule" />
              </Field>
              <Field htmlFor={`task-dept-${projectId}`} label="Department & optional due date">
                <div className="mf-row">
                  <input id={`task-dept-${projectId}`} className="mf-input" value={taskDept} onChange={(e) => setTaskDept(e.target.value)} />
                  <input type="date" aria-label="Due date" className="mf-input" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>Add</button>
                </div>
              </Field>
            </form>
          )}
          <div className="mf-stack-sm">
            {(dashboard?.tasks ?? []).length === 0 ? (
              <p className="mf-hint">No tasks assigned yet.</p>
            ) : (
              (dashboard?.tasks ?? []).map((t) => (
                <div key={t.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <strong>{t.title}</strong>
                    <div className="mf-hint">{t.department}{(t.due_date || t.dueDate) ? ` · Due ${t.due_date ?? t.dueDate}` : ''}</div>
                  </div>
                  <div className="mf-row">
                    {(t.is_first_responsibility || t.isFirstResponsibility) && <Badge tone="info">First responsibility</Badge>}
                    <Badge tone="neutral">{t.status}</Badge>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'docs' && (
        <div className="mf-stack">
          {previewState && (
            <div className="mf-card-subtle mf-stack-sm">
              <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
                <strong>{previewState.title} ({previewState.revisionLabel}) — Page {previewState.page} / {previewState.pageCount}</strong>
                <div className="mf-row">
                  <Badge tone="info">Trace {previewState.viewerAlias}</Badge>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || previewState.page <= 1} onClick={() => void handleChangePage(previewState.page - 1)}>Prev</button>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || previewState.page >= previewState.pageCount} onClick={() => void handleChangePage(previewState.page + 1)}>Next</button>
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setPreviewState(null)}>Close</button>
                </div>
              </div>
              {previewState.imageDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewState.imageDataUrl} alt={`Watermarked preview page ${previewState.page}`} style={{ width: '100%', borderRadius: 12, border: '1px solid var(--border-hairline, #e5e5ea)' }} />
              )}
            </div>
          )}

          {isOwner && (
            <form onSubmit={handleCreateFolder} className="mf-card-subtle mf-stack-sm">
              <strong><FolderPlus size={14} style={{ verticalAlign: '-2px' }} /> Create folder</strong>
              <div className="mf-grid-2">
                <input className="mf-input" placeholder="Folder name (e.g. Production Scripts)" value={folderName} onChange={(e) => setFolderName(e.target.value)} />
                <select className="mf-select" value={folderVis} onChange={(e) => setFolderVis(e.target.value)}>
                  <option value="ALL_ACTIVE_MEMBERS">All active members</option>
                  <option value="DEPARTMENT_ONLY">Department only</option>
                  <option value="OWNER_ONLY">Owner only</option>
                </select>
              </div>
              <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                {folderVis === 'DEPARTMENT_ONLY' && (
                  <input className="mf-input" style={{ maxWidth: 220 }} placeholder="Department (e.g. Camera)" value={folderDept} onChange={(e) => setFolderDept(e.target.value)} />
                )}
                <label className="mf-row" style={{ gap: '0.4rem', fontSize: '0.85rem' }}>
                  <input type="checkbox" checked={folderLockdown} onChange={(e) => setFolderLockdown(e.target.checked)} />
                  Require lockdown browser proof
                </label>
                <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>Create folder</button>
              </div>
            </form>
          )}

          {isOwner && folders.length > 0 && (
            <form onSubmit={handleCreateDoc} className="mf-card-subtle mf-stack-sm">
              <strong>Add document (immutable Rev 1)</strong>
              <div className="mf-grid-2">
                <select className="mf-select" value={docFolderId} onChange={(e) => setDocFolderId(e.target.value)}>
                  {folders.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.visibility})</option>)}
                </select>
                <select className="mf-select" value={docKind} onChange={(e) => setDocKind(e.target.value)}>
                  <option value="SCRIPT">Script</option>
                  <option value="CALL_SHEET">Call sheet</option>
                  <option value="SCHEDULE">Schedule</option>
                  <option value="BRIEF">Brief</option>
                </select>
              </div>
              <input className="mf-input" placeholder="Document title" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
              <textarea className="mf-input" rows={2} placeholder="Synthetic preview text (separate pages with --- on its own line)" value={docBody} onChange={(e) => setDocBody(e.target.value)} />
              <div><button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Save document</button></div>
            </form>
          )}

          <div className="mf-stack-sm">
            {docs.length === 0 ? (
              <p className="mf-hint">No accessible documents in this Vault yet.</p>
            ) : docs.map((d) => (
              <div key={d.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <strong>{d.title}</strong> <span className="mf-hint">({d.doc_kind} · {d.revision_label} · {d.page_count}p)</span>
                </div>
                <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void handleOpenPreview(d.current_version_id)}>
                  <Eye size={14} /> Watermarked preview
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'roster' && (
        <div className="mf-stack-sm">
          {roster.length === 0 ? (
            <p className="mf-hint">No active crew members in your visible department scope yet.</p>
          ) : roster.map((r) => (
            <div key={r.memberId} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap' }}>
              <div>
                <strong>{r.displayName}</strong>
                <div className="mf-hint">{r.roleTitle} · {r.department} · {r.contactPreference.replaceAll('_', ' ')}</div>
              </div>
              <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status}</Badge>
            </div>
          ))}
        </div>
      )}

      {tab === 'audit' && isOwner && (
        <div className="mf-stack-sm">
          {audit.length === 0 ? (
            <p className="mf-hint">No audit events recorded for this project yet.</p>
          ) : audit.map((a) => (
            <div key={a.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <strong>{a.action}</strong> <span className="mf-hint">{a.reason}</span>
                <div className="mf-hint">#{a.seq} · {new Date(a.createdAt).toLocaleString()} · <code>{a.entryHash.slice(0, 12)}…</code></div>
              </div>
              <Badge tone={a.result === 'ALLOW' ? 'success' : a.result === 'HOLD' ? 'warning' : 'danger'}>{a.result}</Badge>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
