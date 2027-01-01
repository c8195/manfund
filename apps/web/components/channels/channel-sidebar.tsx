'use client';

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Hash,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type { FormEvent } from 'react';
import { Badge } from '../ui';
import type { ChannelsCopy } from './copy';
import { formatChannelLabel, type SidebarCategory, type WorkspaceChannel } from './types';

export function ChannelSidebar({
  accountId,
  copy: c,
  mobileHidden,
  searchFilter,
  setSearchFilter,
  onOpenCreateChannel,
  onOpenCreateDm,
  showNewCategoryForm,
  setShowNewCategoryForm,
  newCategoryName,
  setNewCategoryName,
  onCreateCategory,
  busy,
  categories,
  collapsedCategories,
  onToggleCollapseCategory,
  filteredChannels,
  activeChannel,
  selectedChannelId,
  onSelectChannel,
  onAssignChannelToCategory,
  onReorderCategory,
  onDeleteCategory,
  roomChannels,
  dmChannels,
  discoverableChannels,
  myPresence,
  onPresenceChange,
  myPresenceText,
  setMyPresenceText,
}: {
  accountId: string;
  copy: ChannelsCopy;
  mobileHidden: boolean;
  searchFilter: string;
  setSearchFilter: (v: string) => void;
  onOpenCreateChannel: () => void;
  onOpenCreateDm: () => void;
  showNewCategoryForm: boolean;
  setShowNewCategoryForm: (updater: (v: boolean) => boolean) => void;
  newCategoryName: string;
  setNewCategoryName: (v: string) => void;
  onCreateCategory: (e: FormEvent) => void;
  busy: boolean;
  categories: SidebarCategory[];
  collapsedCategories: Record<string, boolean>;
  onToggleCollapseCategory: (catId: string) => void;
  filteredChannels: WorkspaceChannel[];
  activeChannel: WorkspaceChannel | null;
  selectedChannelId: string | null;
  onSelectChannel: (channelId: string) => void;
  onAssignChannelToCategory: (category: SidebarCategory, channelId: string) => void;
  onReorderCategory: (categoryId: string, direction: -1 | 1) => void;
  onDeleteCategory: (categoryId: string) => void;
  roomChannels: WorkspaceChannel[];
  dmChannels: WorkspaceChannel[];
  discoverableChannels: WorkspaceChannel[];
  myPresence: 'online' | 'away' | 'dnd' | 'offline';
  onPresenceChange: (status: 'online' | 'away' | 'dnd' | 'offline') => void;
  myPresenceText: string;
  setMyPresenceText: (v: string) => void;
}) {
  return (
    <aside className="mf-chat-pane" data-mobile-hidden={mobileHidden ? 'true' : 'false'} aria-label="Channels and direct messages">
      <div className="mf-chat-pane-head">
        <div className="mf-row" style={{ gap: '0.35rem', width: '100%' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--mf-ink-muted)' }} />
            <input
              aria-label={c.filterAriaLabel}
              className="mf-input"
              style={{ paddingLeft: '2rem', minHeight: 36, fontSize: '0.84rem' }}
              placeholder={c.filterPlaceholder}
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
            />
          </div>
        </div>
        <div className="mf-row" style={{ width: '100%', justifyContent: 'space-between' }}>
          <button
            type="button"
            className="mf-btn mf-btn-primary mf-btn-sm"
            onClick={onOpenCreateChannel}
          >
            <Plus size={13} /> {c.newChannelBtn}
          </button>
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm"
            onClick={onOpenCreateDm}
          >
            <MessageSquare size={13} /> {c.newDmBtn}
          </button>
          <button
            type="button"
            className="mf-icon-btn"
            aria-label={c.newCategoryLabel}
            title={c.newCategoryLabel}
            onClick={() => setShowNewCategoryForm((v) => !v)}
          >
            <FolderPlus size={14} />
          </button>
        </div>
        {showNewCategoryForm && (
          <form className="mf-row" style={{ width: '100%' }} onSubmit={onCreateCategory}>
            <input
              aria-label={c.categoryNameLabel}
              className="mf-input"
              style={{ flex: 1, minHeight: 34, fontSize: '0.82rem' }}
              placeholder={c.categoryNamePlaceholder}
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
            />
            <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
              {c.addBtn}
            </button>
          </form>
        )}
      </div>

      <div className="mf-chat-scroll">
        {/* Sidebar Categories */}
        {categories.map((cat, idx) => {
          const collapsed = Boolean(collapsedCategories[cat.id]);
          const catChannels = filteredChannels.filter((ch) => cat.channelIds.includes(ch.id));
          return (
            <div key={cat.id} className="mf-stack-sm" style={{ gap: '0.2rem' }}>
              <div className="mf-row-between" style={{ gap: '0.25rem' }}>
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost mf-btn-sm"
                  style={{ padding: '0.15rem 0.35rem', fontSize: '0.75rem', fontWeight: 700 }}
                  onClick={() => onToggleCollapseCategory(cat.id)}
                >
                  {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <span>{cat.displayName}</span>
                </button>
                <div className="mf-row" style={{ gap: '0.15rem' }}>
                  {activeChannel && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      style={{ padding: '0.1rem 0.35rem', fontSize: '0.72rem' }}
                      title="Assign or remove active channel"
                      aria-label={`Toggle ${activeChannel.displayName} in ${cat.displayName}`}
                      onClick={() => onAssignChannelToCategory(cat, activeChannel.id)}
                    >
                      {cat.channelIds.includes(activeChannel.id) ? '−' : '+'}
                    </button>
                  )}
                  {idx > 0 && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      aria-label={`Move ${cat.displayName} up`}
                      style={{ padding: '0.1rem 0.25rem' }}
                      onClick={() => onReorderCategory(cat.id, -1)}
                    >
                      <ArrowUp size={11} />
                    </button>
                  )}
                  {idx < categories.length - 1 && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      aria-label={`Move ${cat.displayName} down`}
                      style={{ padding: '0.1rem 0.25rem' }}
                      onClick={() => onReorderCategory(cat.id, 1)}
                    >
                      <ArrowDown size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="mf-btn mf-btn-ghost mf-btn-sm"
                    aria-label={`Delete category ${cat.displayName}`}
                    style={{ padding: '0.1rem 0.25rem' }}
                    onClick={() => onDeleteCategory(cat.id)}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
              {!collapsed && catChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  className="mf-chat-channel-btn"
                  aria-current={ch.id === selectedChannelId ? 'true' : undefined}
                  onClick={() => onSelectChannel(ch.id)}
                >
                  <span className="mf-row" style={{ gap: '0.35rem', flexWrap: 'nowrap', minWidth: 0 }}>
                    {ch.channelType === 'private' ? <Lock size={13} /> : <Hash size={13} />}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {formatChannelLabel(ch, accountId)}
                    </span>
                  </span>
                  {ch.unreadCount > 0 && <Badge tone="info">{ch.unreadCount}</Badge>}
                </button>
              ))}
            </div>
          );
        })}

        {/* Channels Section */}
        <div className="mf-eyebrow" style={{ margin: '0.35rem 0 0.1rem' }}>{c.channelsSection}</div>
        {roomChannels.length === 0 ? (
          <p className="mf-hint" style={{ margin: 0 }}>{c.noJoinedChannels}</p>
        ) : (
          roomChannels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className="mf-chat-channel-btn"
              aria-current={ch.id === selectedChannelId ? 'true' : undefined}
              onClick={() => onSelectChannel(ch.id)}
            >
              <span className="mf-row" style={{ gap: '0.35rem', flexWrap: 'nowrap', minWidth: 0 }}>
                {ch.channelType === 'private' ? <Lock size={13} /> : <Hash size={13} />}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {ch.displayName}
                </span>
              </span>
              {ch.unreadCount > 0 && <Badge tone="info">{ch.unreadCount}</Badge>}
            </button>
          ))
        )}

        {/* Direct & Group Messages Section */}
        <div className="mf-eyebrow" style={{ margin: '0.55rem 0 0.1rem' }}>{c.dmsSection}</div>
        {dmChannels.length === 0 ? (
          <p className="mf-hint" style={{ margin: 0 }}>{c.noDmsYet}</p>
        ) : (
          dmChannels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className="mf-chat-channel-btn"
              aria-current={ch.id === selectedChannelId ? 'true' : undefined}
              onClick={() => onSelectChannel(ch.id)}
            >
              <span className="mf-row" style={{ gap: '0.35rem', flexWrap: 'nowrap', minWidth: 0 }}>
                <Users size={13} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {formatChannelLabel(ch, accountId)}
                </span>
              </span>
              {ch.unreadCount > 0 && <Badge tone="info">{ch.unreadCount}</Badge>}
            </button>
          ))
        )}

        {/* Discoverable Private Channels */}
        {discoverableChannels.length > 0 && (
          <>
            <div className="mf-eyebrow" style={{ margin: '0.55rem 0 0.1rem' }}>{c.discoverableSection}</div>
            {discoverableChannels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                className="mf-chat-channel-btn"
                aria-current={ch.id === selectedChannelId ? 'true' : undefined}
                onClick={() => onSelectChannel(ch.id)}
              >
                <span className="mf-row" style={{ gap: '0.35rem', flexWrap: 'nowrap', minWidth: 0 }}>
                  <Lock size={13} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {ch.displayName}
                  </span>
                </span>
                <Badge tone="warning">{c.joinBadge}</Badge>
              </button>
            ))}
          </>
        )}
      </div>

      {/* Presence Footer */}
      <div style={{ padding: '0.65rem 0.85rem', borderTop: '1px solid var(--mf-border)', background: 'var(--mf-surface-subtle)' }}>
        <div className="mf-row" style={{ gap: '0.4rem' }}>
          <span className="mf-presence-dot" data-status={myPresence} />
          <select
            aria-label={c.presenceStatusLabel}
            className="mf-select"
            style={{ flex: 1, minHeight: 32, padding: '0.2rem 0.5rem', fontSize: '0.8rem' }}
            value={myPresence}
            onChange={(e) => onPresenceChange(e.target.value as typeof myPresence)}
          >
            <option value="online">{c.presenceOnline}</option>
            <option value="away">{c.presenceAway}</option>
            <option value="dnd">{c.presenceDnd}</option>
            <option value="offline">{c.presenceOffline}</option>
          </select>
        </div>
        <input
          aria-label={c.customPresenceLabel}
          className="mf-input"
          style={{ marginTop: '0.35rem', minHeight: 30, padding: '0.25rem 0.55rem', fontSize: '0.78rem' }}
          placeholder={c.presencePlaceholder}
          value={myPresenceText}
          onChange={(e) => setMyPresenceText(e.target.value)}
          onBlur={() => onPresenceChange(myPresence)}
        />
      </div>
    </aside>
  );
}
