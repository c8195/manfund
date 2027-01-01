'use client';

import { X } from 'lucide-react';
import type { Dispatch, FormEvent, SetStateAction } from 'react';
import { Badge, Dialog, DialogContent, Field } from '../ui';
import type { ChannelsCopy } from './copy';
import type { LookupAccount } from './types';

export function CreateDmModal({
  open,
  onOpenChange,
  busy,
  copy: c,
  cancelLabel,
  dmLookupQuery,
  setDmLookupQuery,
  dmLookupResults,
  selectedDmPeers,
  setSelectedDmPeers,
  dmTitle,
  setDmTitle,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  copy: ChannelsCopy;
  cancelLabel: string;
  dmLookupQuery: string;
  setDmLookupQuery: (v: string) => void;
  dmLookupResults: LookupAccount[];
  selectedDmPeers: LookupAccount[];
  setSelectedDmPeers: Dispatch<SetStateAction<LookupAccount[]>>;
  dmTitle: string;
  setDmTitle: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={c.createDmTitle} description={c.createDmDesc}>
        <form className="mf-stack" onSubmit={onSubmit}>
          <Field htmlFor="dm-lookup-input" label={c.dmLookupLabel}>
            <input
              id="dm-lookup-input"
              className="mf-input"
              value={dmLookupQuery}
              onChange={(e) => setDmLookupQuery(e.target.value)}
              placeholder={c.dmLookupPlaceholder}
            />
          </Field>

          {selectedDmPeers.length > 0 && (
            <div className="mf-row" style={{ gap: '0.35rem' }}>
              {selectedDmPeers.map((peer) => (
                <button
                  key={peer.accountId}
                  type="button"
                  className="mf-chip-btn"
                  data-selected="true"
                  onClick={() => setSelectedDmPeers((p) => p.filter((x) => x.accountId !== peer.accountId))}
                >
                  <span>{peer.handle ? `@${peer.handle}` : peer.stageName || 'Member'}</span>
                  <X size={12} />
                </button>
              ))}
            </div>
          )}

          <div className="mf-stack-sm" style={{ maxHeight: 200, overflowY: 'auto' }}>
            {dmLookupResults.length === 0 ? (
              <p className="mf-hint" style={{ margin: 0 }}>{c.noMatchingHandles}</p>
            ) : (
              dmLookupResults.map((acc) => {
                const isPicked = selectedDmPeers.some((p) => p.accountId === acc.accountId);
                return (
                  <button
                    key={acc.accountId}
                    type="button"
                    className="mf-card-subtle mf-row-between"
                    style={{ padding: '0.5rem 0.75rem', cursor: 'pointer', textAlign: 'left' }}
                    onClick={() => {
                      setSelectedDmPeers((prev) =>
                        isPicked
                          ? prev.filter((x) => x.accountId !== acc.accountId)
                          : prev.length < 7
                            ? [...prev, acc]
                            : prev,
                      );
                    }}
                  >
                    <span>
                      <strong>{acc.handle ? `@${acc.handle}` : 'User'}</strong>{' '}
                      {acc.stageName && <span className="mf-muted">· {acc.stageName}</span>}
                    </span>
                    <Badge tone={isPicked ? 'success' : 'neutral'}>{isPicked ? c.selectedBadge : c.addBadge}</Badge>
                  </button>
                );
              })
            )}
          </div>

          {selectedDmPeers.length > 1 && (
            <Field htmlFor="dm-group-title" label={c.groupDmTitleLabel}>
              <input
                id="dm-group-title"
                className="mf-input"
                value={dmTitle}
                onChange={(e) => setDmTitle(e.target.value)}
                placeholder="Camera & Grip Unit"
              />
            </Field>
          )}

          <div className="mf-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="mf-btn mf-btn-ghost" onClick={() => onOpenChange(false)}>
              {cancelLabel}
            </button>
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || selectedDmPeers.length === 0}>
              {selectedDmPeers.length > 1 ? `${c.startGroupDmPrefix} (${selectedDmPeers.length + 1})` : c.openDmBtn}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
