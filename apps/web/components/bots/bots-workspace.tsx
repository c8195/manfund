'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  ErrorBoundary,
  Field,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleSwitch,
} from '../ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

import { type BotAccountRow, type SlashCommandRow, type SlashExecutionRow, type OAuthAppRow, type OAuthConsentGrantRow, type ChannelOption, type SpaceOption, type PkceLaunchParams, BOT_SCOPE_OPTIONS, OAUTH_SCOPE_OPTIONS, generatePkceBundle, BOTS_COPY } from './copy-and-types';

export function BotsAndOAuthWorkspace() {
  const { account, stage, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = BOTS_COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'anon';
  const isReady = Boolean(account && stage === 'READY');

  const [activeTab, setActiveTab] = useState<'bots' | 'commands' | 'oauth'>('bots');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Bot creation & one-time token banner
  const [botHandle, setBotHandle] = useState('');
  const [botDisplayName, setBotDisplayName] = useState('');
  const [botDescription, setBotDescription] = useState('');
  const [botScopes, setBotScopes] = useState<string[]>(['post:write', 'channel:read']);
  const [revealedBotToken, setRevealedBotToken] = useState<{ botHandle: string; token: string } | null>(null);

  // Slash command form & test execute state (zero raw UUID inputs!)
  const [editingCmdId, setEditingCmdId] = useState<string | null>(null);
  const [cmdTriggerWord, setCmdTriggerWord] = useState('');
  const [cmdDisplayName, setCmdDisplayName] = useState('');
  const [cmdDescription, setCmdDescription] = useState('');
  const [cmdChannelId, setCmdChannelId] = useState('');
  const [cmdSpaceId, setCmdSpaceId] = useState('');
  const [cmdTargetUrl, setCmdTargetUrl] = useState('');
  const [cmdAutoComplete, setCmdAutoComplete] = useState(true);
  const [cmdAutoCompleteHint, setCmdAutoCompleteHint] = useState('');
  const [cmdEnabled, setCmdEnabled] = useState(true);
  const [revealedCmdSecrets, setRevealedCmdSecrets] = useState<{
    triggerWord: string;
    token?: string;
    hmacSecret?: string;
  } | null>(null);

  // Slash command Test Execute playground
  const [testCmdId, setTestCmdId] = useState('');
  const [testCmdArgs, setTestCmdArgs] = useState('status');
  const [testCmdChannelId, setTestCmdChannelId] = useState('');
  const [testExecResult, setTestExecResult] = useState<{
    ok: boolean;
    error?: string;
    blockedSsrf?: boolean;
    execution?: SlashExecutionRow;
  } | null>(null);

  // OAuth2 PKCE App registration state
  const [oauthDisplayName, setOauthDisplayName] = useState('');
  const [oauthDescription, setOauthDescription] = useState('');
  const [oauthHomepageUrl, setOauthHomepageUrl] = useState('');
  const [oauthRedirectUris, setOauthRedirectUris] = useState('https://app.example.invalid/callback');
  const [oauthScopes, setOauthScopes] = useState<string[]>(['read', 'profile']);
  const [pkceBundles, setPkceBundles] = useState<Record<string, PkceLaunchParams>>({});

  // Queries
  const botsQuery = useQuery<BotAccountRow[]>({
    queryKey: ['community-bots', accountId],
    enabled: isReady,
    queryFn: async () => {
      const res = await apiFetch<{ bots?: BotAccountRow[] }>('community/bots');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.bots ?? [];
    },
  });

  const commandsQuery = useQuery<{ commands: SlashCommandRow[]; executions: SlashExecutionRow[] }>({
    queryKey: ['community-commands', accountId],
    enabled: isReady,
    queryFn: async () => {
      const res = await apiFetch<{ commands?: SlashCommandRow[]; executions?: SlashExecutionRow[] }>('community/commands');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        commands: res.data.commands ?? [],
        executions: res.data.executions ?? [],
      };
    },
  });

  const channelsQuery = useQuery<ChannelOption[]>({
    queryKey: ['community-channels-options', accountId],
    enabled: isReady,
    queryFn: async () => {
      const res = await apiFetch<{ channels?: Array<Record<string, unknown>> }>('community/channels');
      if (!res.ok) return [];
      return (res.data.channels ?? [])
        .map((c) => ({
          id: String(c.id ?? ''),
          slug: String(c.slug ?? ''),
          displayName: String(c.displayName ?? c.display_name ?? 'Channel'),
          channelType: String(c.channelType ?? c.channel_type ?? 'public'),
          isMember: Boolean(c.isMember ?? c.is_member ?? c.myRole ?? c.my_role),
        }))
        .filter((c) => c.id && c.isMember && c.channelType !== 'dm' && c.channelType !== 'group_dm');
    },
  });

  const spacesQuery = useQuery<SpaceOption[]>({
    queryKey: ['community-spaces-options', accountId],
    enabled: isReady,
    queryFn: async () => {
      const res = await apiFetch<{ spaces?: Array<Record<string, unknown>> }>('community/spaces?mine=1');
      if (!res.ok) return [];
      return (res.data.spaces ?? []).map((s) => ({
        id: String(s.id ?? ''),
        slug: String(s.slug ?? ''),
        displayName: String(s.displayName ?? 'Space'),
      }));
    },
  });

  const oauthQuery = useQuery<{ apps: OAuthAppRow[]; grants: OAuthConsentGrantRow[] }>({
    queryKey: ['community-oauth-apps', accountId],
    enabled: isReady,
    queryFn: async () => {
      const res = await apiFetch<{ apps?: OAuthAppRow[]; grants?: OAuthConsentGrantRow[] }>('community/oauth/apps');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        apps: res.data.apps ?? [],
        grants: res.data.grants ?? [],
      };
    },
  });

  const commands = commandsQuery.data?.commands ?? [];
  const executions = commandsQuery.data?.executions ?? [];
  const channels = channelsQuery.data ?? [];
  const spaces = spacesQuery.data ?? [];
  const oauthApps = oauthQuery.data?.apps ?? [];
  const oauthGrants = oauthQuery.data?.grants ?? [];

  // Default test command selection
  useEffect(() => {
    if (!testCmdId && commands.length > 0) {
      setTestCmdId(commands[0].id);
    }
  }, [commands, testCmdId]);

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'command.executed') {
        void queryClient.invalidateQueries({ queryKey: ['community-commands'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  // Generate real S256 PKCE bundles for each registered OAuth app
  useEffect(() => {
    if (oauthApps.length === 0 || typeof window === 'undefined' || !window.crypto?.subtle) return;
    let cancelled = false;
    void (async () => {
      const next: Record<string, PkceLaunchParams> = {};
      for (const app of oauthApps) {
        if (pkceBundles[app.clientId]) {
          next[app.clientId] = pkceBundles[app.clientId];
        } else {
          const bundle = await generatePkceBundle();
          next[app.clientId] = bundle;
          try {
            window.sessionStorage.setItem(
              `mf_pkce_${bundle.state}`,
              JSON.stringify({
                codeVerifier: bundle.codeVerifier,
                clientId: app.clientId,
                redirectUri: app.redirectUris[0] ?? '',
              }),
            );
          } catch {
            // Ignore storage quota errors
          }
        }
      }
      if (!cancelled) {
        setPkceBundles((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [oauthApps]);

  // ── Bot Handlers ────────────────────────────────────────────────────────────
  async function handleCreateBot(e: React.FormEvent) {
    e.preventDefault();
    if (botScopes.length === 0) {
      setNotice({ tone: 'danger', text: 'Select at least one bot scope.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ bot?: BotAccountRow; botToken?: string }>('community/bots/create', {
      method: 'POST',
      body: {
        botHandle: botHandle.trim().replace(/^@+/, '').toLowerCase(),
        displayName: botDisplayName.trim(),
        description: botDescription.trim(),
        scopes: botScopes,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.botToken) {
      setRevealedBotToken({
        botHandle: res.data.bot?.botHandle ?? botHandle.trim(),
        token: res.data.botToken,
      });
    }
    setBotHandle('');
    setBotDisplayName('');
    setBotDescription('');
    setNotice({ tone: 'success', text: `Bot @${res.data.bot?.botHandle ?? 'bot'} created.` });
    await queryClient.invalidateQueries({ queryKey: ['community-bots'] });
  }

  async function handleToggleBot(bot: BotAccountRow) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('community/bots/toggle', {
      method: 'POST',
      body: { botId: bot.id, disabled: bot.active },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: bot.active ? `Disabled @${bot.botHandle}.` : `Re-enabled @${bot.botHandle}.`,
    });
    await queryClient.invalidateQueries({ queryKey: ['community-bots'] });
  }

  async function handleRotateBotToken(bot: BotAccountRow) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ botToken?: string }>('community/bots/rotate-token', {
      method: 'POST',
      body: { botId: bot.id },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.botToken) {
      setRevealedBotToken({ botHandle: bot.botHandle, token: res.data.botToken });
    }
    setNotice({ tone: 'success', text: `Rotated token for @${bot.botHandle}.` });
  }

  // ── Slash Command Handlers ──────────────────────────────────────────────────
  function resetCommandForm() {
    setEditingCmdId(null);
    setCmdTriggerWord('');
    setCmdDisplayName('');
    setCmdDescription('');
    setCmdChannelId('');
    setCmdSpaceId('');
    setCmdTargetUrl('');
    setCmdAutoComplete(true);
    setCmdAutoCompleteHint('');
    setCmdEnabled(true);
  }

  function startEditCommand(cmd: SlashCommandRow) {
    setEditingCmdId(cmd.id);
    setCmdTriggerWord(cmd.triggerWord);
    setCmdDisplayName(cmd.displayName);
    setCmdDescription(cmd.description);
    setCmdChannelId(cmd.channelId ?? '');
    setCmdSpaceId(cmd.subcommunityId ?? '');
    setCmdTargetUrl(cmd.targetUrl);
    setCmdAutoComplete(cmd.autoComplete);
    setCmdAutoCompleteHint(cmd.autoCompleteHint);
    setCmdEnabled(cmd.enabled);
  }

  async function handleUpsertCommand(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const cleanTrigger = cmdTriggerWord.trim().replace(/^\/+/, '').toLowerCase();
    const res = await apiFetch<{ command?: SlashCommandRow; token?: string; hmacSecret?: string }>('community/commands/upsert', {
      method: 'POST',
      body: {
        ...(editingCmdId ? { id: editingCmdId } : {}),
        triggerWord: cleanTrigger,
        displayName: cmdDisplayName.trim() || `/${cleanTrigger}`,
        description: cmdDescription.trim(),
        channelId: cmdChannelId || null,
        subcommunityId: cmdSpaceId || null,
        targetUrl: cmdTargetUrl.trim(),
        autoComplete: cmdAutoComplete,
        autoCompleteHint: cmdAutoCompleteHint.trim(),
        enabled: cmdEnabled,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.token || res.data.hmacSecret) {
      setRevealedCmdSecrets({
        triggerWord: res.data.command?.triggerWord ?? cleanTrigger,
        token: res.data.token,
        hmacSecret: res.data.hmacSecret,
      });
    }
    if (res.data.command?.id) {
      setTestCmdId(res.data.command.id);
    }
    resetCommandForm();
    setNotice({ tone: 'success', text: `Saved slash command /${res.data.command?.triggerWord ?? cleanTrigger}.` });
    await queryClient.invalidateQueries({ queryKey: ['community-commands'] });
  }

  async function handleDeleteCommand(cmd: SlashCommandRow) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('community/commands/delete', {
      method: 'POST',
      body: { commandId: cmd.id },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (editingCmdId === cmd.id) resetCommandForm();
    setNotice({ tone: 'info', text: `Deleted /${cmd.triggerWord}.` });
    await queryClient.invalidateQueries({ queryKey: ['community-commands'] });
  }

  async function handleTestExecuteCommand(e: React.FormEvent) {
    e.preventDefault();
    const cmd = commands.find((c) => c.id === testCmdId);
    if (!cmd) return;
    setBusy(true);
    setNotice(null);
    const commandText = testCmdArgs.trim() ? `/${cmd.triggerWord} ${testCmdArgs.trim()}` : `/${cmd.triggerWord}`;
    const res = await apiFetch<{ ok?: boolean; error?: string; blockedSsrf?: boolean; execution?: SlashExecutionRow }>(
      'community/commands/execute',
      {
        method: 'POST',
        body: {
          commandId: cmd.id,
          triggerWord: cmd.triggerWord,
          channelId: testCmdChannelId || cmd.channelId || undefined,
          commandText,
        },
      },
    );
    setBusy(false);
    setTestExecResult({
      ok: res.ok,
      error: res.error,
      blockedSsrf: res.data?.blockedSsrf ?? res.data?.execution?.blockedSsrf,
      execution: res.data?.execution,
    });
    if (!res.ok) {
      setNotice({
        tone: 'danger',
        text: res.data?.blockedSsrf
          ? 'Blocked by SSRF protection (private/local target denied).'
          : formatApiError(res.error, res.status),
      });
    } else {
      setNotice({ tone: 'success', text: `Executed /${cmd.triggerWord} with HMAC-SHA256 signature.` });
    }
    await queryClient.invalidateQueries({ queryKey: ['community-commands'] });
  }

  // ── OAuth2 PKCE App Handlers ────────────────────────────────────────────────
  async function handleCreateOAuthApp(e: React.FormEvent) {
    e.preventDefault();
    const uris = oauthRedirectUris
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (uris.length === 0) {
      setNotice({ tone: 'danger', text: 'Provide at least one valid redirect URI.' });
      return;
    }
    if (oauthScopes.length === 0) {
      setNotice({ tone: 'danger', text: 'Select at least one OAuth scope.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ app?: OAuthAppRow }>('community/oauth/apps/upsert', {
      method: 'POST',
      body: {
        displayName: oauthDisplayName.trim(),
        description: oauthDescription.trim(),
        homepageUrl: oauthHomepageUrl.trim() || undefined,
        redirectUris: uris,
        scopes: oauthScopes,
        enabled: true,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setOauthDisplayName('');
    setOauthDescription('');
    setOauthHomepageUrl('');
    setNotice({ tone: 'success', text: `Registered PKCE client "${res.data.app?.displayName}".` });
    await queryClient.invalidateQueries({ queryKey: ['community-oauth-apps'] });
  }

  async function handleRevokeConsent(grant: OAuthConsentGrantRow) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('community/oauth/revoke', {
      method: 'POST',
      body: { clientAppId: grant.clientAppId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'info', text: `Revoked consent and tokens for ${grant.displayName}.` });
    await queryClient.invalidateQueries({ queryKey: ['community-oauth-apps'] });
  }

  if (!isReady) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 560, margin: '2rem auto' }}>
        <p className="mf-muted" style={{ margin: 0 }}>{c.signInPrompt}</p>
        <div>
          <Link href="/login?next=%2Fbots" className="mf-btn mf-btn-primary mf-btn-sm">{t('navSignIn')}</Link>
        </div>
      </div>
    );
  }

  const bots = botsQuery.data ?? [];

  return (
    <ErrorBoundary>
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList>
          <TabsTrigger value="bots">
            <Bot size={14} aria-hidden="true" />
            <span>{c.tabBots} ({bots.length})</span>
          </TabsTrigger>
          <TabsTrigger value="commands">
            <Terminal size={14} aria-hidden="true" />
            <span>{c.tabCommands} ({commands.length})</span>
          </TabsTrigger>
          <TabsTrigger value="oauth">
            <KeyRound size={14} aria-hidden="true" />
            <span>{c.tabOauth} ({oauthApps.length})</span>
          </TabsTrigger>
        </TabsList>

        {/* ── TAB 1: BOTS ──────────────────────────────────────────────────────── */}
        <TabsContent value="bots">
          <div className="mf-stack">
            {revealedBotToken && (
              <div data-testid="bot-token-banner">
                <Alert tone="warning">
                  <div className="mf-stack-sm">
                    <strong>{c.oneTimeTokenTitle} @{revealedBotToken.botHandle}</strong>
                    <span className="mf-hint">{c.oneTimeTokenHint}</span>
                    <div className="mf-row" style={{ gap: '0.5rem' }}>
                      <code className="mf-mono" data-testid="bot-token-value" style={{ overflowWrap: 'anywhere' }}>
                        {revealedBotToken.token}
                      </code>
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        onClick={() => void navigator.clipboard?.writeText(revealedBotToken.token)}
                      >
                        <Copy size={13} aria-hidden="true" /> {c.copyBtn}
                      </button>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        onClick={() => setRevealedBotToken(null)}
                      >
                        {c.dismissBtn}
                      </button>
                    </div>
                  </div>
                </Alert>
              </div>
            )}

            <div className="mf-grid-2" style={{ alignItems: 'start' }}>
              <section className="mf-card mf-stack" aria-label="Create bot account">
                <h2 className="mf-h2">{c.createBotHeading}</h2>
                <form className="mf-stack-sm" data-testid="create-bot-form" onSubmit={(e) => void handleCreateBot(e)}>
                  <Field htmlFor="bot-handle-input" label={c.botHandleLabel} hint={c.botHandleHint}>
                    <input
                      id="bot-handle-input"
                      className="mf-input"
                      value={botHandle}
                      onChange={(e) => setBotHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                      placeholder="slate_helper_bot"
                      minLength={3}
                      maxLength={30}
                      required
                    />
                  </Field>
                  <Field htmlFor="bot-display-name" label={c.displayNameLabel}>
                    <input
                      id="bot-display-name"
                      className="mf-input"
                      value={botDisplayName}
                      onChange={(e) => setBotDisplayName(e.target.value)}
                      placeholder="Slate Helper Bot"
                      minLength={2}
                      maxLength={80}
                      required
                    />
                  </Field>
                  <Field htmlFor="bot-description" label={c.descriptionOptLabel}>
                    <input
                      id="bot-description"
                      className="mf-input"
                      value={botDescription}
                      onChange={(e) => setBotDescription(e.target.value)}
                      placeholder="Posts daily call-sheet reminders to crew channels"
                    />
                  </Field>

                  <fieldset style={{ border: 'none', margin: 0, padding: 0 }}>
                    <legend className="mf-label" style={{ marginBottom: '0.35rem' }}>{c.botScopesLegend}</legend>
                    <div className="mf-stack-sm" style={{ gap: '0.35rem' }}>
                      {BOT_SCOPE_OPTIONS.map((sc) => {
                        const checked = botScopes.includes(sc.id);
                        return (
                          <label key={sc.id} htmlFor={`bot-scope-${sc.id}`} className="mf-row" style={{ gap: '0.45rem', cursor: 'pointer' }}>
                            <input
                              id={`bot-scope-${sc.id}`}
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setBotScopes((prev) =>
                                  e.target.checked ? [...prev, sc.id] : prev.filter((x) => x !== sc.id),
                                );
                              }}
                            />
                            <span style={{ fontSize: '0.86rem' }}>{sc.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <button
                    type="submit"
                    className="mf-btn mf-btn-primary"
                    data-testid="create-bot-submit"
                    disabled={busy || botHandle.trim().length < 3 || botDisplayName.trim().length < 2}
                  >
                    <Plus size={15} aria-hidden="true" />
                    <span>{busy ? c.creatingBtn : c.createBotBtn}</span>
                  </button>
                </form>
              </section>

              <section className="mf-card mf-stack-sm" aria-label="Your bots">
                <h2 className="mf-h2">{c.yourBotsHeading}</h2>
                {botsQuery.isLoading ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.loadingBots}</p>
                ) : bots.length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.noBots}</p>
                ) : (
                  bots.map((bot) => (
                    <div key={bot.id} className="mf-card-subtle mf-stack-sm" data-testid={`bot-card-${bot.botHandle}`}>
                      <div className="mf-row-between">
                        <div className="mf-row" style={{ gap: '0.4rem' }}>
                          <strong>{bot.displayName}</strong>
                          <Badge tone="info">
                            <Bot size={11} aria-hidden="true" /> {c.botBadge}
                          </Badge>
                          <Badge tone={bot.active ? 'success' : 'warning'}>
                            {bot.active ? c.activeBadge : c.disabledBadge}
                          </Badge>
                        </div>
                        <Link href={`/u/${encodeURIComponent(bot.botHandle)}`} className="mf-btn mf-btn-ghost mf-btn-sm">
                          @{bot.botHandle}
                        </Link>
                      </div>

                      {bot.description && <p className="mf-muted" style={{ margin: 0 }}>{bot.description}</p>}

                      <div className="mf-row" style={{ gap: '0.3rem' }}>
                        {bot.scopes.map((sc) => (
                          <Badge key={sc} tone="neutral">{sc}</Badge>
                        ))}
                      </div>

                      <div className="mf-row" style={{ gap: '0.4rem' }}>
                        <button
                          type="button"
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          data-testid={`bot-toggle-${bot.botHandle}`}
                          disabled={busy}
                          onClick={() => void handleToggleBot(bot)}
                        >
                          {bot.active ? c.disableBtn : c.enableBtn}
                        </button>
                        <button
                          type="button"
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          data-testid={`bot-rotate-${bot.botHandle}`}
                          disabled={busy}
                          onClick={() => void handleRotateBotToken(bot)}
                        >
                          <RefreshCw size={13} aria-hidden="true" />
                          <span>{c.rotateTokenBtn}</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </section>
            </div>
          </div>
        </TabsContent>

        {/* ── TAB 2: SLASH COMMANDS ────────────────────────────────────────────── */}
        <TabsContent value="commands">
          <div className="mf-stack">
            {revealedCmdSecrets && (
              <div data-testid="command-secret-banner">
                <Alert tone="warning">
                  <div className="mf-stack-sm">
                    <strong>{c.oneTimeCmdTitle} /{revealedCmdSecrets.triggerWord}</strong>
                    {revealedCmdSecrets.token && (
                      <div>
                        <span className="mf-hint">{c.cmdTokenLabel} </span>
                        <code className="mf-mono">{revealedCmdSecrets.token}</code>
                      </div>
                    )}
                    {revealedCmdSecrets.hmacSecret && (
                      <div>
                        <span className="mf-hint">{c.hmacSecretLabel} </span>
                        <code className="mf-mono">{revealedCmdSecrets.hmacSecret}</code>
                      </div>
                    )}
                    <div>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        onClick={() => setRevealedCmdSecrets(null)}
                      >
                        {c.dismissBtn}
                      </button>
                    </div>
                  </div>
                </Alert>
              </div>
            )}

            <div className="mf-grid-2" style={{ alignItems: 'start' }}>
              <section className="mf-card mf-stack" aria-label="Create or edit slash command">
                <div className="mf-row-between">
                  <h2 className="mf-h2" style={{ margin: 0 }}>
                    {editingCmdId ? c.editCmdHeading : c.createCmdHeading}
                  </h2>
                  {editingCmdId && (
                    <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={resetCommandForm}>
                      {c.cancelEditBtn}
                    </button>
                  )}
                </div>

                <form className="mf-stack-sm" data-testid="command-upsert-form" onSubmit={(e) => void handleUpsertCommand(e)}>
                  <div className="mf-grid-2">
                    <Field htmlFor="cmd-trigger-word" label={c.triggerWordLabel} hint={c.triggerWordHint}>
                      <input
                        id="cmd-trigger-word"
                        className="mf-input"
                        value={cmdTriggerWord}
                        onChange={(e) => setCmdTriggerWord(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                        placeholder="callsheet"
                        minLength={2}
                        maxLength={32}
                        required
                      />
                    </Field>
                    <Field htmlFor="cmd-display-name" label={c.displayNameLabel}>
                      <input
                        id="cmd-display-name"
                        className="mf-input"
                        value={cmdDisplayName}
                        onChange={(e) => setCmdDisplayName(e.target.value)}
                        placeholder="/callsheet"
                      />
                    </Field>
                  </div>

                  <Field htmlFor="cmd-target-url" label={c.targetUrlLabel} hint={c.targetUrlHint}>
                    <input
                      id="cmd-target-url"
                      className="mf-input"
                      type="url"
                      value={cmdTargetUrl}
                      onChange={(e) => setCmdTargetUrl(e.target.value)}
                      placeholder="https://hooks.example.invalid/callsheet"
                      required
                    />
                  </Field>

                  <div className="mf-grid-2">
                    <Field htmlFor="cmd-channel-select" label={c.channelScopeLabel}>
                      <select
                        id="cmd-channel-select"
                        className="mf-select"
                        data-testid="cmd-channel-select"
                        value={cmdChannelId}
                        onChange={(e) => setCmdChannelId(e.target.value)}
                      >
                        <option value="">{c.allChannelsOpt}</option>
                        {channels.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            #{ch.slug} — {ch.displayName}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field htmlFor="cmd-space-select" label={c.spaceOptLabel}>
                      <select
                        id="cmd-space-select"
                        className="mf-select"
                        data-testid="cmd-space-select"
                        value={cmdSpaceId}
                        onChange={(e) => setCmdSpaceId(e.target.value)}
                      >
                        <option value="">{c.anySpaceOpt}</option>
                        {spaces.map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            {sp.displayName} (/{sp.slug})
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>

                  <Field htmlFor="cmd-description" label={c.descriptionLabel}>
                    <input
                      id="cmd-description"
                      className="mf-input"
                      value={cmdDescription}
                      onChange={(e) => setCmdDescription(e.target.value)}
                      placeholder="Fetch today's shoot call sheet"
                    />
                  </Field>

                  <Field htmlFor="cmd-autocomplete-hint" label={c.autocompleteHintLabel}>
                    <input
                      id="cmd-autocomplete-hint"
                      className="mf-input"
                      value={cmdAutoCompleteHint}
                      onChange={(e) => setCmdAutoCompleteHint(e.target.value)}
                      placeholder="[unit] [date]"
                    />
                  </Field>

                  <ToggleSwitch
                    id="cmd-autocomplete-toggle"
                    checked={cmdAutoComplete}
                    onCheckedChange={setCmdAutoComplete}
                    label={c.showAutocompleteLabel}
                  />
                  <ToggleSwitch
                    id="cmd-enabled-toggle"
                    checked={cmdEnabled}
                    onCheckedChange={setCmdEnabled}
                    label={c.commandEnabledLabel}
                  />

                  <button
                    type="submit"
                    className="mf-btn mf-btn-primary"
                    data-testid="command-upsert-submit"
                    disabled={busy || cmdTriggerWord.trim().length < 2 || !cmdTargetUrl.trim()}
                  >
                    <Terminal size={15} aria-hidden="true" />
                    <span>{editingCmdId ? c.updateCmdBtn : c.saveCmdBtn}</span>
                  </button>
                </form>
              </section>

              <div className="mf-stack">
                {/* Test Execute Panel */}
                <section className="mf-card mf-stack-sm" data-testid="command-test-execute-panel" aria-label="Test execute slash command">
                  <h2 className="mf-h2" style={{ margin: 0 }}>{c.testExecHeading}</h2>
                  <p className="mf-hint" style={{ margin: 0 }}>
                    {c.testExecHint}
                  </p>
                  <form className="mf-stack-sm" onSubmit={(e) => void handleTestExecuteCommand(e)}>
                    <div className="mf-grid-2">
                      <Field htmlFor="test-cmd-select" label={c.commandLabel}>
                        <select
                          id="test-cmd-select"
                          className="mf-select"
                          data-testid="test-cmd-select"
                          value={testCmdId}
                          onChange={(e) => setTestCmdId(e.target.value)}
                        >
                          {commands.length === 0 && <option value="">{c.noCommandsOpt}</option>}
                          {commands.map((cmd) => (
                            <option key={cmd.id} value={cmd.id}>
                              /{cmd.triggerWord} ({cmd.enabled ? 'enabled' : 'disabled'})
                            </option>
                          ))}
                        </select>
                      </Field>

                      <Field htmlFor="test-cmd-channel" label={c.channelContextLabel}>
                        <select
                          id="test-cmd-channel"
                          className="mf-select"
                          value={testCmdChannelId}
                          onChange={(e) => setTestCmdChannelId(e.target.value)}
                        >
                          <option value="">{c.defaultNoneOpt}</option>
                          {channels.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              #{ch.slug} — {ch.displayName}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>

                    <Field htmlFor="test-cmd-args" label={c.cmdArgsLabel}>
                      <div className="mf-row" style={{ gap: '0.5rem' }}>
                        <input
                          id="test-cmd-args"
                          className="mf-input"
                          style={{ flex: 1 }}
                          value={testCmdArgs}
                          onChange={(e) => setTestCmdArgs(e.target.value)}
                          placeholder="unit-a today"
                        />
                        <button
                          type="submit"
                          className="mf-btn mf-btn-primary mf-btn-sm"
                          data-testid="test-cmd-execute-btn"
                          disabled={busy || !testCmdId}
                        >
                          <Play size={14} aria-hidden="true" />
                          <span>{c.executeBtn}</span>
                        </button>
                      </div>
                    </Field>
                  </form>

                  {testExecResult && (
                    <div
                      className="mf-card-subtle mf-stack-sm"
                      data-testid="command-test-result"
                      role="status"
                    >
                      <div className="mf-row-between">
                        <Badge tone={testExecResult.blockedSsrf ? 'danger' : testExecResult.ok ? 'success' : 'warning'}>
                          {testExecResult.blockedSsrf ? (
                            <><ShieldAlert size={11} /> {c.ssrfBlockedBadge}</>
                          ) : testExecResult.ok ? (
                            <><CheckCircle2 size={11} /> {c.executedBadge} ({testExecResult.execution?.httpStatus ?? 200})</>
                          ) : (
                            <>{testExecResult.error ?? c.execFailed}</>
                          )}
                        </Badge>
                        {testExecResult.execution?.responseType && (
                          <Badge tone="neutral">{testExecResult.execution.responseType}</Badge>
                        )}
                      </div>
                      {testExecResult.execution?.responseText && (
                        <p style={{ margin: 0, fontSize: '0.86rem' }}>{testExecResult.execution.responseText}</p>
                      )}
                      {testExecResult.execution?.signatureHeader && (
                        <div className="mf-hint mf-mono" style={{ fontSize: '0.74rem', overflowWrap: 'anywhere' }}>
                          sig: {testExecResult.execution.signatureHeader}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Registered Commands List */}
                <section className="mf-card mf-stack-sm" aria-label="Registered slash commands">
                  <h2 className="mf-h2" style={{ margin: 0 }}>{c.commandsListHeading} ({commands.length})</h2>
                  {commands.length === 0 ? (
                    <p className="mf-muted" style={{ margin: 0 }}>{c.noCommandsYet}</p>
                  ) : (
                    commands.map((cmd) => {
                      const chName = channels.find((ch) => ch.id === cmd.channelId)?.displayName;
                      return (
                        <div key={cmd.id} className="mf-card-subtle mf-stack-sm" data-testid={`command-card-${cmd.triggerWord}`}>
                          <div className="mf-row-between">
                            <div className="mf-row" style={{ gap: '0.4rem' }}>
                              <strong>/{cmd.triggerWord}</strong>
                              <Badge tone={cmd.enabled ? 'success' : 'warning'}>
                                {cmd.enabled ? c.enabledBadge : c.disabledBadge}
                              </Badge>
                              {chName && <Badge tone="neutral">#{chName}</Badge>}
                            </div>
                            <div className="mf-row" style={{ gap: '0.3rem' }}>
                              <button
                                type="button"
                                className="mf-btn mf-btn-ghost mf-btn-sm"
                                onClick={() => startEditCommand(cmd)}
                              >
                                {t('edit')}
                              </button>
                              <button
                                type="button"
                                className="mf-btn mf-btn-danger mf-btn-sm"
                                onClick={() => void handleDeleteCommand(cmd)}
                              >
                                <Trash2 size={12} aria-hidden="true" /> {t('delete')}
                              </button>
                            </div>
                          </div>
                          <div className="mf-hint mf-mono" style={{ overflowWrap: 'anywhere' }}>{cmd.targetUrl}</div>
                          {cmd.description && <div className="mf-muted">{cmd.description}</div>}
                        </div>
                      );
                    })
                  )}
                </section>

                {/* Recent Executions */}
                <section className="mf-card mf-stack-sm" aria-label="Recent slash command executions">
                  <h2 className="mf-h2" style={{ margin: 0 }}>{c.recentExecHeading} ({executions.length})</h2>
                  {executions.length === 0 ? (
                    <p className="mf-muted" style={{ margin: 0 }}>{c.noExecYet}</p>
                  ) : (
                    executions.slice(0, 8).map((ex) => (
                      <div key={ex.id} className="mf-card-subtle mf-stack-sm" style={{ padding: '0.55rem 0.75rem' }}>
                        <div className="mf-row-between">
                          <code className="mf-mono" style={{ fontSize: '0.82rem' }}>{ex.commandText}</code>
                          <Badge tone={ex.blockedSsrf ? 'danger' : ex.responseType === 'error' ? 'warning' : 'success'}>
                            {ex.blockedSsrf ? c.ssrfBlockedBadge : `${ex.responseType} · ${ex.httpStatus ?? '—'}`}
                          </Badge>
                        </div>
                        {ex.responseText && <div className="mf-muted" style={{ fontSize: '0.82rem' }}>{ex.responseText}</div>}
                      </div>
                    ))
                  )}
                </section>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* ── TAB 3: OAUTH2 PKCE APPS ────────────────────────────────────────── */}
        <TabsContent value="oauth">
          <div className="mf-grid-2" style={{ alignItems: 'start' }}>
            <section className="mf-card mf-stack" aria-label="Register OAuth2 PKCE app">
              <h2 className="mf-h2">{c.registerOauthHeading}</h2>
              <p className="mf-hint" style={{ margin: 0 }}>
                {c.registerOauthHint}
              </p>

              <form className="mf-stack-sm" data-testid="oauth-app-form" onSubmit={(e) => void handleCreateOAuthApp(e)}>
                <Field htmlFor="oauth-app-name" label={c.appNameLabel}>
                  <input
                    id="oauth-app-name"
                    className="mf-input"
                    value={oauthDisplayName}
                    onChange={(e) => setOauthDisplayName(e.target.value)}
                    placeholder="Call Sheet Sync Companion"
                    minLength={2}
                    maxLength={80}
                    required
                  />
                </Field>
                <Field htmlFor="oauth-app-desc" label={c.descriptionLabel}>
                  <input
                    id="oauth-app-desc"
                    className="mf-input"
                    value={oauthDescription}
                    onChange={(e) => setOauthDescription(e.target.value)}
                    placeholder="Reads profile identity and public production updates"
                  />
                </Field>
                <Field htmlFor="oauth-app-homepage" label={c.homepageUrlLabel}>
                  <input
                    id="oauth-app-homepage"
                    className="mf-input"
                    type="url"
                    value={oauthHomepageUrl}
                    onChange={(e) => setOauthHomepageUrl(e.target.value)}
                    placeholder="https://app.example.invalid"
                  />
                </Field>
                <Field htmlFor="oauth-app-redirects" label={c.redirectUrisLabel} hint={c.redirectUrisHint}>
                  <textarea
                    id="oauth-app-redirects"
                    className="mf-textarea"
                    style={{ minHeight: 72 }}
                    value={oauthRedirectUris}
                    onChange={(e) => setOauthRedirectUris(e.target.value)}
                    required
                  />
                </Field>

                <fieldset style={{ border: 'none', margin: 0, padding: 0 }}>
                  <legend className="mf-label" style={{ marginBottom: '0.35rem' }}>{c.allowedScopesLegend}</legend>
                  <div className="mf-row" style={{ gap: '0.65rem' }}>
                    {OAUTH_SCOPE_OPTIONS.map((sc) => {
                      const checked = oauthScopes.includes(sc);
                      return (
                        <label key={sc} htmlFor={`oauth-scope-${sc}`} className="mf-row" style={{ gap: '0.35rem', cursor: 'pointer' }}>
                          <input
                            id={`oauth-scope-${sc}`}
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setOauthScopes((prev) =>
                                e.target.checked ? [...prev, sc] : prev.filter((x) => x !== sc),
                              );
                            }}
                          />
                          <span style={{ fontSize: '0.84rem' }}>{sc}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <button
                  type="submit"
                  className="mf-btn mf-btn-primary"
                  data-testid="oauth-app-submit"
                  disabled={busy || oauthDisplayName.trim().length < 2}
                >
                  <Plus size={15} aria-hidden="true" />
                  <span>{c.registerPkceBtn}</span>
                </button>
              </form>
            </section>

            <div className="mf-stack">
              <section className="mf-card mf-stack-sm" aria-label="Registered OAuth2 PKCE apps">
                <h2 className="mf-h2" style={{ margin: 0 }}>{c.yourOauthHeading}</h2>
                {oauthQuery.isLoading ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.loadingOauth}</p>
                ) : oauthApps.length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.noOauthApps}</p>
                ) : (
                  oauthApps.map((app) => {
                    const bundle = pkceBundles[app.clientId];
                    const defaultRedirect = app.redirectUris[0] ?? '';
                    const authorizeQs = bundle
                      ? new URLSearchParams({
                          client_id: app.clientId,
                          redirect_uri: defaultRedirect,
                          scope: app.scopes.join(' '),
                          code_challenge: bundle.codeChallenge,
                          code_challenge_method: 'S256',
                          state: bundle.state,
                        }).toString()
                      : '';
                    return (
                      <div key={app.id} className="mf-card-subtle mf-stack-sm" data-testid={`oauth-app-card-${app.clientId}`}>
                        <div className="mf-row-between">
                          <strong>{app.displayName}</strong>
                          <div className="mf-row" style={{ gap: '0.3rem' }}>
                            <Badge tone="info">PKCE S256</Badge>
                            <Badge tone={app.enabled ? 'success' : 'warning'}>
                              {app.enabled ? c.enabledBadge : c.disabledBadge}
                            </Badge>
                          </div>
                        </div>
                        <div className="mf-hint mf-mono" style={{ overflowWrap: 'anywhere' }}>
                          client_id: {app.clientId}
                        </div>
                        {app.description && <div className="mf-muted">{app.description}</div>}
                        <div className="mf-row" style={{ gap: '0.3rem' }}>
                          {app.scopes.map((sc) => (
                            <Badge key={sc} tone="neutral">{sc}</Badge>
                          ))}
                        </div>
                        <div className="mf-hint" style={{ overflowWrap: 'anywhere' }}>
                          {c.redirectsPrefix} {app.redirectUris.join(', ')}
                        </div>
                        {bundle && defaultRedirect && (
                          <div>
                            <Link
                              href={`/oauth/authorize?${authorizeQs}`}
                              className="mf-btn mf-btn-secondary mf-btn-sm"
                              data-testid={`launch-pkce-consent-${app.clientId}`}
                            >
                              <ExternalLink size={13} aria-hidden="true" />
                              <span>{c.launchPkceBtn}</span>
                            </Link>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </section>

              {/* Consent Grants & Revocation */}
              <section className="mf-card mf-stack-sm" data-testid="oauth-grants-panel" aria-label="Authorized OAuth2 consent grants">
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  <ShieldCheck size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} aria-hidden="true" />
                  {c.grantsHeading} ({oauthGrants.length})
                </h2>
                {oauthGrants.length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.noGrants}</p>
                ) : (
                  oauthGrants.map((grant) => (
                    <div key={grant.id} className="mf-card-subtle mf-row-between" data-testid={`oauth-grant-${grant.clientId}`}>
                      <div className="mf-stack-sm" style={{ gap: '0.2rem' }}>
                        <div className="mf-row" style={{ gap: '0.4rem' }}>
                          <strong>{grant.displayName}</strong>
                          <Badge tone={grant.active ? 'success' : 'neutral'}>
                            {grant.active ? c.activeBadge : c.revokedBadge}
                          </Badge>
                        </div>
                        <div className="mf-hint">{c.scopesPrefix} {grant.grantedScopes.join(', ')}</div>
                      </div>
                      {grant.active && (
                        <button
                          type="button"
                          className="mf-btn mf-btn-danger mf-btn-sm"
                          data-testid={`oauth-revoke-${grant.clientId}`}
                          disabled={busy}
                          onClick={() => void handleRevokeConsent(grant)}
                        >
                          {c.revokeBtn}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </section>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
    </ErrorBoundary>
  );
}

