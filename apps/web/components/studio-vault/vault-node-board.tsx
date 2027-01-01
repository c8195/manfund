'use client';

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Link2, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Badge, Field } from '../ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';

interface BoardNode {
  id: string;
  boardMode: 'ENTITY_GRAPH' | 'STORYBOARD';
  nodeType: string;
  entityRefId?: string | null;
  label: string;
  summary: string;
  statusBadge: string;
  colorToken: string;
  x: number;
  y: number;
}

interface BoardEdge {
  id: string;
  boardMode: string;
  sourceNodeId: string;
  targetNodeId: string;
  label: string;
}

const NODE_COLORS: Record<string, string> = {
  neutral: 'var(--mf-border)',
  accent: 'var(--mf-accent)',
  success: '#1f8a5b',
  warning: '#b7791f',
  danger: '#b83227',
  info: '#2b6cb0',
};

export function VaultNodeBoard({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const [mode, setMode] = useState<'ENTITY_GRAPH' | 'STORYBOARD'>('ENTITY_GRAPH');
  const [nodes, setNodes] = useState<BoardNode[]>([]);
  const [edges, setEdges] = useState<BoardEdge[]>([]);
  const [selected, setSelected] = useState<BoardNode | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragMovedRef = useRef(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState('PROJECT');
  const [newSummary, setNewSummary] = useState('');
  const [edgeSource, setEdgeSource] = useState('');
  const [edgeTarget, setEdgeTarget] = useState('');
  const [edgeLabel, setEdgeLabel] = useState('connects');

  const load = useCallback(async () => {
    const res = await apiGet<'engagements/vault/board', { nodes: BoardNode[]; edges: BoardEdge[] }>('engagements/vault/board', { projectId, mode });
    if (res.ok) {
      setNodes(res.data.nodes ?? []);
      setEdges(res.data.edges ?? []);
    } else {
      setNotice({ tone: 'danger', text: `Could not load visual board: ${formatApiError(res.error, res.status)}` });
    }
  }, [projectId, mode]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setNewType(mode === 'ENTITY_GRAPH' ? 'PROJECT' : 'SCENE');
    setSelected(null);
    setEdgeSource('');
    setEdgeTarget('');
  }, [mode]);

  async function addNode(e: FormEvent) {
    e.preventDefault();
    if (!newLabel.trim()) return;
    setNotice(null);
    const res = await apiPost<'engagements/vault/board/nodes', BoardNode>('engagements/vault/board/nodes', {
      projectId,
      boardMode: mode,
      nodeType: newType,
      label: newLabel.trim(),
      summary: newSummary.trim(),
      colorToken: newType === 'BUDGET' ? 'warning' : newType === 'PROJECT' ? 'accent' : newType === 'CREW' ? 'info' : 'neutral',
      x: 60 + ((nodes.length * 48) % 480),
      y: 60 + ((nodes.length * 36) % 240),
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNewLabel('');
    setNewSummary('');
    setNotice({ tone: 'success', text: 'Node added to visual board.' });
    await load();
  }

  async function saveNodePos(node: BoardNode, x: number, y: number) {
    const boundedX = Math.max(0, Math.min(720, Math.round(x)));
    const boundedY = Math.max(0, Math.min(340, Math.round(y)));
    setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, x: boundedX, y: boundedY } : n)));
    const res = await apiPost('engagements/vault/board/nodes', {
      ...node,
      projectId,
      x: boundedX,
      y: boundedY,
    });
    if (!res.ok) setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
  }

  async function addEdge(e: FormEvent) {
    e.preventDefault();
    if (!edgeSource || !edgeTarget || edgeSource === edgeTarget) return;
    const res = await apiPost('engagements/vault/board/edges', {
      projectId,
      boardMode: mode,
      sourceNodeId: edgeSource,
      targetNodeId: edgeTarget,
      label: edgeLabel,
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Edge linked between nodes.' });
    await load();
  }

  async function deleteNode(nodeId: string) {
    const res = await apiPost('engagements/vault/board/nodes/delete', { nodeId });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setSelected(null);
    await load();
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div className="mf-stack">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div className="mf-row">
          <button type="button" className={`mf-btn mf-btn-sm ${mode === 'ENTITY_GRAPH' ? 'mf-btn-primary' : 'mf-btn-secondary'}`} onClick={() => setMode('ENTITY_GRAPH')}>
            Entity Graph
          </button>
          <button type="button" className={`mf-btn mf-btn-sm ${mode === 'STORYBOARD' ? 'mf-btn-primary' : 'mf-btn-secondary'}`} onClick={() => setMode('STORYBOARD')}>
            Freeform Storyboard
          </button>
        </div>
        <span className="mf-hint">Drag nodes or use arrow controls in the detail drawer (XYFlow-style board pattern).</span>
      </div>

      <div style={{ overflowX: 'auto', borderRadius: 12, border: '1px solid var(--mf-border)', background: 'var(--mf-surface)' }}>
      <div
        role="region"
        aria-label={`Studio Vault ${mode} board`}
        onPointerMove={(e) => {
          if (!draggingId) return;
          dragMovedRef.current = true;
          const rect = e.currentTarget.getBoundingClientRect();
          const target = nodes.find((n) => n.id === draggingId);
          if (!target) return;
          const nextX = Math.max(0, Math.min(rect.width - 150, e.clientX - rect.left - 70));
          const nextY = Math.max(0, Math.min(rect.height - 64, e.clientY - rect.top - 28));
          setNodes((prev) => prev.map((n) => (n.id === draggingId ? { ...n, x: Math.round(nextX), y: Math.round(nextY) } : n)));
        }}
        onPointerUp={() => {
          if (!draggingId) return;
          const moved = dragMovedRef.current;
          dragMovedRef.current = false;
          const n = nodes.find((item) => item.id === draggingId);
          setDraggingId(null);
          if (moved && n) void saveNodePos(n, n.x, n.y);
        }}
        onPointerCancel={() => {
          dragMovedRef.current = false;
          setDraggingId(null);
        }}
        style={{
          position: 'relative',
          minWidth: 720,
          height: 410,
          overflow: 'hidden',
          touchAction: 'none',
        }}
      >
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden="true">
          {edges.map((ed) => {
            const s = nodeMap.get(ed.sourceNodeId);
            const t = nodeMap.get(ed.targetNodeId);
            if (!s || !t) return null;
            return (
              <g key={ed.id}>
                <line x1={s.x + 75} y1={s.y + 28} x2={t.x + 75} y2={t.y + 28} stroke="var(--mf-accent)" strokeWidth={2} strokeDasharray="5 3" />
                {ed.label && (
                  <text x={(s.x + t.x) / 2 + 75} y={(s.y + t.y) / 2 + 22} fontSize="11" textAnchor="middle" fill="var(--mf-text-muted)">
                    {ed.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {nodes.map((node) => (
          <button
            key={node.id}
            type="button"
            onPointerDown={() => setDraggingId(node.id)}
            onClick={() => setSelected(node)}
            style={{
              position: 'absolute',
              left: node.x,
              top: node.y,
              width: 150,
              padding: '0.45rem 0.6rem',
              textAlign: 'left',
              background: 'var(--mf-bg)',
              color: 'var(--mf-text)',
              border: `2px solid ${NODE_COLORS[node.colorToken] || NODE_COLORS.neutral}`,
              borderRadius: 10,
              cursor: 'grab',
              boxShadow: selected?.id === node.id ? '0 0 0 2px var(--mf-accent)' : 'none',
            }}
          >
            <div style={{ fontSize: '0.68rem', fontWeight: 700, opacity: 0.7 }}>{node.nodeType}</div>
            <div style={{ fontSize: '0.82rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{node.label}</div>
          </button>
        ))}

        {nodes.length === 0 && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }} className="mf-hint">
            Add nodes below to map your project graph or storyboard.
          </div>
        )}
      </div>
      </div>

      {selected && (
        <div className="mf-card-subtle mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <div>
              <Badge tone="info">{selected.nodeType}</Badge> <strong>{selected.label}</strong>
            </div>
            <div className="mf-row" style={{ gap: '0.25rem' }}>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" aria-label="Move node left" onClick={() => void saveNodePos(selected, selected.x - 24, selected.y)}><ArrowLeft size={13} /></button>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" aria-label="Move node up" onClick={() => void saveNodePos(selected, selected.x, selected.y - 24)}><ArrowUp size={13} /></button>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" aria-label="Move node down" onClick={() => void saveNodePos(selected, selected.x, selected.y + 24)}><ArrowDown size={13} /></button>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" aria-label="Move node right" onClick={() => void saveNodePos(selected, selected.x + 24, selected.y)}><ArrowRight size={13} /></button>
              {isOwner && (
                <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" aria-label="Delete node" onClick={() => void deleteNode(selected.id)}><Trash2 size={13} /></button>
              )}
            </div>
          </div>
          {selected.summary && <p className="mf-muted" style={{ margin: 0, fontSize: '0.88rem' }}>{selected.summary}</p>}
        </div>
      )}

      <div className="mf-grid-2">
        <form onSubmit={addNode} className="mf-card-subtle mf-stack-sm">
          <h4 className="mf-h3" style={{ margin: 0 }}><Plus size={14} style={{ verticalAlign: '-2px' }} /> Add Board Node</h4>
          <Field htmlFor={`bn-type-${projectId}`} label="Node type">
            <select id={`bn-type-${projectId}`} className="mf-select" value={newType} onChange={(e) => setNewType(e.target.value)}>
              {mode === 'ENTITY_GRAPH'
                ? ['PROJECT', 'CREW', 'TASK', 'DOC', ...(isOwner ? ['BUDGET'] : [])].map((t) => <option key={t} value={t}>{t}</option>)
                : ['SCENE', 'STICKY', 'DOC', 'TASK'].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field htmlFor={`bn-label-${projectId}`} label="Label">
            <input id={`bn-label-${projectId}`} className="mf-input" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="e.g. Scene 04 Rooftop" required />
          </Field>
          <Field htmlFor={`bn-summary-${projectId}`} label="Details">
            <input id={`bn-summary-${projectId}`} className="mf-input" value={newSummary} onChange={(e) => setNewSummary(e.target.value)} placeholder="Notes or linked deliverable" />
          </Field>
          <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm">Add Node</button>
        </form>

        <form onSubmit={addEdge} className="mf-card-subtle mf-stack-sm">
          <h4 className="mf-h3" style={{ margin: 0 }}><Link2 size={14} style={{ verticalAlign: '-2px' }} /> Connect Nodes</h4>
          <Field htmlFor={`be-src-${projectId}`} label="From node">
            <select id={`be-src-${projectId}`} className="mf-select" value={edgeSource} onChange={(e) => setEdgeSource(e.target.value)}>
              <option value="">Select source…</option>
              {nodes.map((n) => <option key={n.id} value={n.id}>{n.nodeType}: {n.label}</option>)}
            </select>
          </Field>
          <Field htmlFor={`be-tgt-${projectId}`} label="To node">
            <select id={`be-tgt-${projectId}`} className="mf-select" value={edgeTarget} onChange={(e) => setEdgeTarget(e.target.value)}>
              <option value="">Select target…</option>
              {nodes.map((n) => <option key={n.id} value={n.id}>{n.nodeType}: {n.label}</option>)}
            </select>
          </Field>
          <Field htmlFor={`be-lbl-${projectId}`} label="Edge label">
            <input id={`be-lbl-${projectId}`} className="mf-input" value={edgeLabel} onChange={(e) => setEdgeLabel(e.target.value)} />
          </Field>
          <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={!edgeSource || !edgeTarget || edgeSource === edgeTarget}>Link Nodes</button>
        </form>
      </div>
    </div>
  );
}
