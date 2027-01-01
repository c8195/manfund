'use client';

import type { ChangeEvent, FormEvent } from 'react';
import { Dialog, DialogContent, Field } from '../ui';
import type { ChannelsCopy } from './copy';

export function CustomEmojiModal({
  open,
  onOpenChange,
  busy,
  copy: c,
  cancelLabel,
  emojiName,
  setEmojiName,
  emojiGlyph,
  setEmojiGlyph,
  onFileChange,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  copy: ChannelsCopy;
  cancelLabel: string;
  emojiName: string;
  setEmojiName: (v: string) => void;
  emojiGlyph: string;
  setEmojiGlyph: (v: string) => void;
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={c.emojiModalTitle} description={c.emojiModalDesc}>
        <form className="mf-stack" onSubmit={onSubmit}>
          <Field htmlFor="emoji-name-input" label={c.shortcodeLabel} hint={c.shortcodeHint}>
            <input
              id="emoji-name-input"
              className="mf-input"
              value={emojiName}
              onChange={(e) => setEmojiName(e.target.value.toLowerCase().replace(/[^a-z0-9_+-]/g, ''))}
              placeholder="slate_ready"
              required
            />
          </Field>
          <Field htmlFor="emoji-glyph-input" label={c.glyphOptLabel}>
            <input
              id="emoji-glyph-input"
              className="mf-input"
              value={emojiGlyph}
              onChange={(e) => setEmojiGlyph(e.target.value)}
              placeholder="🎬"
            />
          </Field>
          <Field htmlFor="emoji-file-input" label={c.pngIconLabel}>
            <input
              id="emoji-file-input"
              type="file"
              accept="image/png"
              className="mf-input"
              onChange={onFileChange}
            />
          </Field>
          <div className="mf-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="mf-btn mf-btn-ghost" onClick={() => onOpenChange(false)}>
              {cancelLabel}
            </button>
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || emojiName.trim().length < 2}>
              {c.saveEmojiBtn}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
