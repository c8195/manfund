'use client';

import type { FormEvent } from 'react';
import { Dialog, DialogContent, Field, ToggleSwitch } from '../ui';
import type { ChannelsCopy } from './copy';
import { slugifyChannelName } from './types';

export function CreateChannelModal({
  open,
  onOpenChange,
  busy,
  copy: c,
  cancelLabel,
  newChName,
  setNewChName,
  newChSlug,
  setNewChSlug,
  newChType,
  setNewChType,
  newChDiscoverable,
  setNewChDiscoverable,
  newChPurpose,
  setNewChPurpose,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  copy: ChannelsCopy;
  cancelLabel: string;
  newChName: string;
  setNewChName: (v: string) => void;
  newChSlug: string;
  setNewChSlug: (v: string) => void;
  newChType: 'public' | 'private';
  setNewChType: (v: 'public' | 'private') => void;
  newChDiscoverable: boolean;
  setNewChDiscoverable: (v: boolean) => void;
  newChPurpose: string;
  setNewChPurpose: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={c.createChannelTitle} description={c.createChannelDesc}>
        <form className="mf-stack" onSubmit={onSubmit}>
          <Field htmlFor="ch-create-name" label={c.displayNameLabel}>
            <input
              id="ch-create-name"
              className="mf-input"
              value={newChName}
              onChange={(e) => {
                setNewChName(e.target.value);
                setNewChSlug(slugifyChannelName(e.target.value));
              }}
              placeholder={c.displayNamePlaceholder}
              required
            />
          </Field>
          <Field htmlFor="ch-create-slug" label={c.urlSlugLabel} hint={c.urlSlugHint}>
            <input
              id="ch-create-slug"
              className="mf-input"
              value={newChSlug}
              onChange={(e) => setNewChSlug(slugifyChannelName(e.target.value))}
              placeholder="sound-department"
              required
            />
          </Field>
          <Field htmlFor="ch-create-type" label={c.visibilityLabel}>
            <select
              id="ch-create-type"
              className="mf-select"
              value={newChType}
              onChange={(e) => setNewChType(e.target.value as 'public' | 'private')}
            >
              <option value="public">{c.visPublicOpt}</option>
              <option value="private">{c.visPrivateOpt}</option>
            </select>
          </Field>
          {newChType === 'private' && (
            <ToggleSwitch
              id="ch-create-discoverable"
              checked={newChDiscoverable}
              onCheckedChange={setNewChDiscoverable}
              label={c.discoverableToggleLabel}
              hint={c.discoverableHint}
            />
          )}
          <Field htmlFor="ch-create-purpose" label={c.purposeOptLabel}>
            <input
              id="ch-create-purpose"
              className="mf-input"
              value={newChPurpose}
              onChange={(e) => setNewChPurpose(e.target.value)}
              placeholder={c.purposePlaceholder}
            />
          </Field>
          <div className="mf-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="mf-btn mf-btn-ghost" onClick={() => onOpenChange(false)}>
              {cancelLabel}
            </button>
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
              {c.createChannelBtn}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
