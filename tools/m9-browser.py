"""
Multi-account Chromium Playwright E2E for Milestone M9:
- Unauthenticated redirect checks (/bots, /oauth/authorize -> /login)
- Zero raw-UUID inputs across /spaces, /bots, /oauth/authorize, /podcasts, /events, /orgs
- Spaces: create space (sentinel updates), /spaces/[slug] post & join
- Bots, Bot Badge (/u/<botHandle>, /community, /channels) & Slash Commands (HMAC-SHA256 loopback hook)
- OAuth2 PKCE (S256) registration, interactive consent approval, token exchange & userinfo
- Podcasts: non-monetized ADR-012 badge, loopback RSS ingest & <audio> playback readiness (zero CSP errors)
- Multi-session Events: LIVE_NOW, parent/child hierarchy, .ics export & MF-076 SKIPPED_LICENSE_DISABLED
- Org Showcases: draft isolation, consent-gated lead enquiry & owner-only lead inbox triage
- 1280x800 & 375x812 zero horizontal overflow, axe-core 0 critical/serious violations.
"""
import datetime
import json
import pathlib
import sys
import urllib.request
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
base = cfg['base'].rstrip('/')
api_base = cfg['apiBase'].rstrip('/')
rt_http = cfg['rtHttp'].rstrip('/')
rt_ws = cfg['rtWs'].rstrip('/')
mock_base = cfg['mockBase'].rstrip('/')
assert urlsplit(base).hostname == '127.0.0.1'

root = pathlib.Path(__file__).resolve().parent.parent
axe_source = (root / 'node_modules' / 'axe-core' / 'axe.min.js').read_text(encoding='utf-8')


def check_a11y(page, route_label):
    page.evaluate(axe_source)
    result = page.evaluate("""async () => {
        const res = await axe.run(document);
        return res.violations
            .filter(v => v.impact === 'critical' || v.impact === 'serious')
            .map(v => ({
                id: v.id,
                impact: v.impact,
                nodes: v.nodes.length,
                help: v.help,
                targets: v.nodes.slice(0, 3).map(n => n.target),
            }));
    }""")
    assert not result, f'axe-core serious/critical violations on {route_label}: {result}'


def assert_no_uuid_inputs(page, label):
    bad = page.evaluate("""() => {
        const re = /\\buuid\\b/i;
        const uuidValRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const els = [...document.querySelectorAll('input, textarea, label, select')];
        return els
            .map(el => ({
                tag: el.tagName,
                text: [
                    el.innerText || '',
                    el.getAttribute('placeholder') || '',
                    el.getAttribute('aria-label') || '',
                ].join(' ').trim(),
                val: el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? (el.value || '').trim() : '',
            }))
            .filter(item => re.test(item.text) || uuidValRe.test(item.val));
    }""")
    assert not bad, f'Raw UUID input/prompt found on {label}: {bad}'


def assert_no_overflow(page, label):
    overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
    assert not overflow, f'Horizontal overflow on {label}'


def api_post(path, token, payload, scheme='Bearer'):
    req = urllib.request.Request(
        f'{api_base}/api/v1/{path}',
        data=json.dumps(payload).encode('utf-8'),
        headers={
            'content-type': 'application/json',
            'authorization': f'{scheme} {token}',
        },
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.status, json.loads(resp.read().decode('utf-8'))


def make_ctx(browser, token, width, height, expected_http_4xx=()):
    ctx = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
    if token:
        ctx.add_cookies([{'name': 'mf_session', 'value': token, 'url': base, 'httpOnly': True, 'sameSite': 'Lax'}])

    def allow_loopback(route):
        u = route.request.url
        if (
            u.startswith(base + '/')
            or u.startswith(rt_http + '/')
            or u.startswith(rt_ws + '/')
            or u.startswith(mock_base + '/')
            or u.startswith('blob:')
            or u.startswith('data:')
        ):
            route.continue_()
        else:
            route.abort()

    ctx.route('**/*', allow_loopback)
    page = ctx.new_page()
    page.set_default_timeout(20000)
    page.set_default_navigation_timeout(30000)
    errors = []
    console_errs = []
    unexpected_http = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on(
        'console',
        lambda m: (
            console_errs.append(f'console.{m.type}: {m.text}')
            if m.type == 'error'
            and 'status of 401 (Unauthorized)' not in m.text
            and 'status of 403 (Forbidden)' not in m.text
            and 'status of 400 (Bad Request)' not in m.text
            else None
        ),
    )

    def on_response(r):
        if r.status >= 400:
            if any(pat in r.url for pat in expected_http_4xx):
                return
            if '/api/proxy/auth/me' in r.url:
                return
            unexpected_http.append(f'{r.status} {r.url}')

    page.on('response', on_response)
    page._console_errs = console_errs
    page._unexpected_http = unexpected_http
    return ctx, page, errors


def local_dt_str(delta_minutes):
    dt = datetime.datetime.now() + datetime.timedelta(minutes=delta_minutes)
    return dt.strftime('%Y-%m-%dT%H:%M')


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])

    # ── 1. Unauthenticated edge redirect checks (/bots, /oauth/authorize -> /login) ──
    ctx_anon, page_anon, err_anon = make_ctx(browser, None, 1280, 800)
    for protected_path in ('/bots', '/oauth/authorize'):
        page_anon.goto(f'{base}{protected_path}', wait_until='networkidle')
        page_anon.wait_for_url('**/login**', timeout=15000)
        assert '/login' in page_anon.url, f'Expected {protected_path} redirect to /login, got {page_anon.url}'
    assert not err_anon, f'Anon pageerrors: {err_anon}'
    ctx_anon.close()

    # Seed a public channel for slash-command scoping & Bot badge verification
    st_ch, ch_body = api_post('community/channels/create', cfg['tokenA'], {
        'slug': 'm9-e2e-stage',
        'displayName': 'M9 E2E Stage',
        'channelType': 'public',
        'purpose': 'Stage updates and bots',
    })
    assert st_ch == 201
    channel_id = ch_body['channel']['id']

    # ── 2. Desktop 1280x800 Context A & Context B ─────────────────────────────
    ctx_a, page_a, err_a = make_ctx(browser, cfg['tokenA'], 1280, 800)
    ctx_b, page_b, err_b = make_ctx(browser, cfg['tokenB'], 1280, 800)

    # ── 2A. Spaces (/spaces & /spaces/[slug]) ─────────────────────────────────
    page_a.goto(f'{base}/spaces', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Craft Spaces')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/spaces 1280x800')
    assert_no_overflow(page_a, '/spaces 1280x800')
    check_a11y(page_a, '/spaces 1280x800')

    sentinel_before = page_a.locator('[data-testid="spaces-sentinel-badge"]').inner_text()
    page_a.locator('[data-testid="toggle-create-space-btn"]').click()
    page_a.locator('#space-display-name').fill('Sound Craft Collective')
    page_a.locator('#space-slug').fill('sound-craft-collective')
    page_a.locator('#space-description').fill('Independent sound designers & mixers.')
    with page_a.expect_response(lambda r: '/api/proxy/community/spaces/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="create-space-submit"]').click()

    expect(page_a.locator('[data-testid="space-card-sound-craft-collective"]')).to_be_visible(timeout=10000)
    sentinel_after = page_a.locator('[data-testid="spaces-sentinel-badge"]').inner_text()
    assert sentinel_after != sentinel_before, f'Expected sentinel badge to update ({sentinel_before} -> {sentinel_after})'

    page_a.locator('[data-testid="space-card-sound-craft-collective"]').click()
    page_a.wait_for_url('**/spaces/sound-craft-collective**', timeout=15000)
    page_a.wait_for_load_state('networkidle')
    page_a.wait_for_timeout(350)
    expect(page_a.get_by_role('heading', level=1, name='Sound Craft Collective', exact=True)).to_be_visible(timeout=10000)
    page_a.locator('#space-post-body').fill('Welcome to the M9 Sound Craft Collective space!')
    expect(page_a.locator('[data-testid="space-post-submit"]')).to_be_enabled(timeout=10000)
    with page_a.expect_response(lambda r: '/api/proxy/community/feed/posts/create' in r.url and r.status == 201):
        page_a.locator('[data-testid="space-post-submit"]').click()
    expect(page_a.get_by_text('Welcome to the M9 Sound Craft Collective space!')).to_be_visible(timeout=10000)

    # User B joins space on /spaces/sound-craft-collective
    page_b.goto(f'{base}/spaces/sound-craft-collective', wait_until='networkidle')
    expect(page_b.get_by_text('Welcome to the M9 Sound Craft Collective space!')).to_be_visible(timeout=10000)
    with page_b.expect_response(lambda r: '/api/proxy/community/spaces/join' in r.url and r.status == 200):
        page_b.locator('[data-testid="space-join-btn"]').click()
    expect(page_b.locator('[data-testid="space-leave-btn"]')).to_be_visible(timeout=10000)

    # ── 2B. Bots, Bot Badge & Slash Commands (/bots, /u/<bot>, /community, /channels) ──
    page_a.goto(f'{base}/bots', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Bots, Commands & OAuth2')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/bots 1280x800')
    assert_no_overflow(page_a, '/bots 1280x800')
    check_a11y(page_a, '/bots 1280x800')

    page_a.locator('#bot-handle-input').fill('m9_e2e_bot')
    page_a.locator('#bot-display-name').fill('M9 E2E Bot')
    page_a.locator('#bot-description').fill('Synthetic E2E bot account')
    with page_a.expect_response(lambda r: '/api/proxy/community/bots/create' in r.url and r.status == 201):
        page_a.locator('[data-testid="create-bot-submit"]').click()

    expect(page_a.locator('[data-testid="bot-token-banner"]')).to_be_visible(timeout=10000)
    bot_token = page_a.locator('[data-testid="bot-token-value"]').inner_text().strip()
    assert bot_token.startswith('mfb_')

    # Invite bot to channel & post using scoped Bot token via API, then verify Bot badge in UI
    api_post('community/channels/members/invite', cfg['tokenA'], {
        'channelId': channel_id,
        'handles': ['m9_e2e_bot'],
    })
    api_post('community/bots/post', bot_token, {
        'channelId': channel_id,
        'body': 'Bot E2E channel announcement from M9 E2E Bot.',
    }, scheme='Bot')
    api_post('community/bots/post', bot_token, {
        'title': 'Bot Feed Update',
        'body': 'Bot E2E feed post from M9 E2E Bot.',
        'visibility': 'PUBLIC',
    }, scheme='Bot')

    # Verify Bot badge on /u/m9_e2e_bot, /community, and /channels
    page_b.goto(f'{base}/u/m9_e2e_bot', wait_until='networkidle')
    expect(page_b.get_by_role('heading', name='M9 E2E Bot', exact=True)).to_be_visible(timeout=10000)
    expect(page_b.locator('span', has_text='Bot').first).to_be_visible(timeout=10000)

    page_b.goto(f'{base}/community', wait_until='networkidle')
    bot_feed_card = page_b.locator('[data-testid^="feed-post-"]', has_text='Bot E2E feed post from M9 E2E Bot.').first
    expect(bot_feed_card).to_be_visible(timeout=10000)
    expect(bot_feed_card.get_by_text('Bot', exact=True)).to_be_visible(timeout=10000)

    page_a.goto(f'{base}/channels', wait_until='networkidle')
    expect(page_a.get_by_text('M9 E2E Stage').first).to_be_visible(timeout=10000)
    page_a.get_by_text('M9 E2E Stage').first.click()
    expect(page_a.get_by_text('Bot E2E channel announcement from M9 E2E Bot.')).to_be_visible(timeout=10000)

    # Back to /bots -> Slash Commands tab
    page_a.goto(f'{base}/bots', wait_until='networkidle')
    page_a.get_by_role('tab', name='Slash Commands (0)').click()
    assert_no_uuid_inputs(page_a, '/bots#commands 1280x800')
    page_a.locator('#cmd-trigger-word').fill('pinghook')
    page_a.locator('#cmd-target-url').fill(f'{mock_base}/slash-hook')
    page_a.locator('#cmd-channel-select').select_option(channel_id)
    with page_a.expect_response(lambda r: '/api/proxy/community/commands/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="command-upsert-submit"]').click()
    expect(page_a.locator('[data-testid="command-card-pinghook"]')).to_be_visible(timeout=10000)

    with page_a.expect_response(lambda r: '/api/proxy/community/commands/execute' in r.url and r.status == 200):
        page_a.locator('[data-testid="test-cmd-execute-btn"]').click()
    expect(page_a.locator('[data-testid="command-test-result"]')).to_contain_text('Pong from loopback hook', timeout=10000)

    # ── 2C. OAuth2 PKCE (S256) Consent & Token Exchange (/bots -> /oauth/authorize) ──
    page_a.get_by_role('tab', name='OAuth2 PKCE Apps (0)').click()
    assert_no_uuid_inputs(page_a, '/bots#oauth 1280x800')
    page_a.locator('#oauth-app-name').fill('M9 E2E PKCE Companion')
    page_a.locator('#oauth-app-desc').fill('E2E PKCE consent flow test app')
    page_a.locator('#oauth-app-redirects').fill('http://127.0.0.1:4999/cb')
    with page_a.expect_response(lambda r: '/api/proxy/community/oauth/apps/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="oauth-app-submit"]').click()

    launch_link = page_a.locator('[data-testid^="launch-pkce-consent-"]').first
    expect(launch_link).to_be_visible(timeout=10000)
    consent_href = launch_link.get_attribute('href')
    assert consent_href and '/oauth/authorize?' in consent_href
    parsed_qs = parse_qs(urlsplit(consent_href).query)
    pkce_state = parsed_qs['state'][0]
    pkce_bundle_raw = page_a.evaluate(f'window.sessionStorage.getItem({json.dumps("mf_pkce_" + pkce_state)})')
    code_verifier = json.loads(pkce_bundle_raw)['codeVerifier']

    # User B opens consent URL on /oauth/authorize, runs a11y/UUID/overflow checks, approves & exchanges code
    page_b.goto(f'{base}{consent_href}', wait_until='networkidle')
    expect(page_b.locator('[data-testid="oauth-consent-card"]')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_b, '/oauth/authorize 1280x800')
    assert_no_overflow(page_b, '/oauth/authorize 1280x800')
    check_a11y(page_b, '/oauth/authorize 1280x800')

    with page_b.expect_response(lambda r: '/api/proxy/community/oauth/authorize' in r.url and r.status == 201):
        page_b.locator('[data-testid="oauth-approve-btn"]').click()
    expect(page_b.locator('[data-testid="oauth-auth-code"]')).to_be_visible(timeout=10000)
    page_b.locator('#pkce-code-verifier').fill(code_verifier)
    with page_b.expect_response(lambda r: '/api/proxy/community/oauth/userinfo' in r.url and r.status == 200):
        page_b.locator('[data-testid="oauth-exchange-btn"]').click()
    expect(page_b.locator('[data-testid="oauth-exchange-result"]')).to_contain_text(cfg['accountIdB'], timeout=10000)

    # ── 2D. Podcasts & Real Audio Playback Readiness (/podcasts) ─────────────
    page_a.goto(f'{base}/podcasts', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Film craft podcasts')).to_be_visible(timeout=15000)
    expect(page_a.locator('[data-testid="podcast-adr012-badge"]')).to_contain_text('Non-monetized (ADR-012)')
    assert_no_uuid_inputs(page_a, '/podcasts 1280x800')
    assert_no_overflow(page_a, '/podcasts 1280x800')
    check_a11y(page_a, '/podcasts 1280x800')

    page_a.locator('[data-testid="podcast-title-input"]').fill('M9 Craft Audio')
    page_a.locator('[data-testid="podcast-slug-input"]').fill('m9-craft-audio')
    page_a.locator('[data-testid="podcast-feed-url-input"]').fill(f'{mock_base}/rss.xml')
    with page_a.expect_response(lambda r: '/api/proxy/events/podcasts/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="podcast-save-btn"]').click()
    expect(page_a.locator('[data-testid="podcast-show-card-m9-craft-audio"]')).to_be_visible(timeout=10000)

    with page_a.expect_response(lambda r: '/api/proxy/events/podcasts/ingest' in r.url and r.status == 200):
        page_a.locator('[data-testid="podcast-ingest-sync-btn"]').click()
    expect(page_a.get_by_text('Episode 1: M9 Loopback WAV')).to_be_visible(timeout=15000)

    audio_loc = page_a.locator('[data-testid^="podcast-audio-"]').first
    expect(audio_loc).to_be_visible(timeout=10000)
    page_a.wait_for_function(
        """() => {
            const el = document.querySelector('[data-testid^="podcast-audio-"]');
            return Boolean(el && el.readyState >= 1 && el.error === null);
        }""",
        timeout=15000,
    )

    # ── 2E. Multi-Session Events, .ics & MF-076 (/events) ────────────────────
    page_a.goto(f'{base}/events', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Free film meetups & catalog gates')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/events 1280x800')
    assert_no_overflow(page_a, '/events 1280x800')
    check_a11y(page_a, '/events 1280x800')

    # Verify MF-076 panel shows SKIPPED_LICENSE_DISABLED
    expect(page_a.locator('[data-testid="mf076-catalog-panel"]')).to_contain_text('SKIPPED_LICENSE_DISABLED', timeout=15000)

    # Create a LIVE_NOW event
    page_a.locator('#ev-title').fill('M9 E2E Live Summit')
    page_a.locator('#ev-s').fill(local_dt_str(-15))
    page_a.locator('#ev-e').fill(local_dt_str(120))
    with page_a.expect_response(lambda r: '/api/proxy/events/create' in r.url and r.status == 201):
        page_a.locator('[data-testid="event-create-form"] button[type="submit"]').click()

    expect(page_a.locator('[data-testid="event-detail-panel"]')).to_contain_text('M9 E2E Live Summit', timeout=10000)
    expect(page_a.locator('[data-testid="event-detail-panel"]')).to_contain_text('LIVE NOW', timeout=10000)

    # Add parent session
    page_a.locator('[data-testid="session-title-input"]').fill('Main Stage Keynote')
    page_a.locator('[data-testid="session-track-input"]').fill('Directing')
    page_a.locator('[data-testid="session-starts-input"]').fill(local_dt_str(-10))
    page_a.locator('[data-testid="session-ends-input"]').fill(local_dt_str(90))
    with page_a.expect_response(lambda r: '/api/proxy/events/sessions/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="session-save-btn"]').click()
    expect(page_a.locator('[data-testid="event-session-tree"]')).to_contain_text('Main Stage Keynote', timeout=10000)

    # Select parent session by title (zero raw UUIDs!) and add child session
    parent_opt_val = page_a.locator('[data-testid="session-parent-select"] option', has_text='Main Stage Keynote').first.get_attribute('value')
    assert parent_opt_val
    page_a.locator('[data-testid="session-parent-select"]').select_option(parent_opt_val)
    page_a.locator('[data-testid="session-title-input"]').fill('Camera Rigging Breakout')
    page_a.locator('[data-testid="session-starts-input"]').fill(local_dt_str(-5))
    page_a.locator('[data-testid="session-ends-input"]').fill(local_dt_str(45))
    with page_a.expect_response(lambda r: '/api/proxy/events/sessions/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="session-save-btn"]').click()
    expect(page_a.locator('[data-testid="event-session-tree"]')).to_contain_text('Camera Rigging Breakout', timeout=10000)

    # Generate .ics preview containing parent event + parent session + child session VEVENTs
    with page_a.expect_response(lambda r: '/api/proxy/events/ics' in r.url and r.status == 200):
        page_a.locator('[data-testid^="event-ics-btn-"]').first.click()
    ics_text = page_a.locator('[data-testid="events-ics-preview"]').inner_text()
    assert ics_text.count('BEGIN:VEVENT') >= 3, f'Expected >=3 VEVENT blocks in ICS, got:\n{ics_text}'

    # ── 2F. Org Showcases & Owner-Only Lead Inbox (/orgs & /orgs/[id]) ───────
    page_a.goto(f'{base}/orgs', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Organization showcases')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/orgs 1280x800')
    assert_no_overflow(page_a, '/orgs 1280x800')
    check_a11y(page_a, '/orgs 1280x800')

    page_a.locator('[data-testid="toggle-new-org-btn"]').click()
    page_a.locator('[data-testid="quick-org-name-input"]').fill('M9 E2E Studio')
    with page_a.expect_response(lambda r: '/api/proxy/credits/orgs' in r.url and r.status == 201):
        page_a.locator('[data-testid="quick-org-submit-btn"]').click()
    expect(page_a.get_by_text('Organization "M9 E2E Studio" created.')).to_be_visible(timeout=10000)

    # Create unpublished draft showcase
    page_a.locator('[data-testid="showcase-title-input"]').fill('M9 Draft Deck')
    page_a.locator('[data-testid="showcase-slug-input"]').fill('m9-draft-deck')
    page_a.locator('[data-testid="showcase-body-input"]').fill('Draft only capabilities.')
    with page_a.expect_response(lambda r: '/api/proxy/credits/orgs/showcases/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="showcase-save-btn"]').click()
    expect(page_a.locator('[data-testid="showcase-card-m9-draft-deck"]')).to_be_visible(timeout=10000)

    # Create published showcase
    page_a.locator('[data-testid="showcase-title-input"]').fill('M9 Public Showcase')
    page_a.locator('[data-testid="showcase-slug-input"]').fill('m9-public-showcase')
    page_a.locator('[data-testid="showcase-body-input"]').fill('## Sound & Post\nFull Atmos mixing stage.')
    page_a.locator('#showcase-published').click()
    with page_a.expect_response(lambda r: '/api/proxy/credits/orgs/showcases/upsert' in r.url and r.status == 201):
        page_a.locator('[data-testid="showcase-save-btn"]').click()
    expect(page_a.locator('[data-testid="showcase-card-m9-public-showcase"]')).to_be_visible(timeout=10000)

    # User B verifies draft is hidden, opens public showcase, verifies owner-lead-inbox is absent, submits consent-gated lead
    page_b.goto(f'{base}/orgs', wait_until='networkidle')
    expect(page_b.locator('[data-testid="showcase-card-m9-draft-deck"]')).to_have_count(0)
    page_b.locator('[data-testid="showcase-open-m9-public-showcase"]').click()
    page_b.wait_for_url('**/orgs/**', timeout=15000)
    page_b.wait_for_load_state('networkidle')
    page_b.wait_for_timeout(350)
    expect(page_b.locator('[data-testid="showcase-detail-title"]')).to_have_text('M9 Public Showcase', timeout=10000)
    expect(page_b.locator('[data-testid="owner-lead-inbox"]')).to_have_count(0)

    page_b.locator('[data-testid="lead-consent-checkbox"]').check()
    page_b.locator('[data-testid="lead-message-input"]').fill('Available for dialogue editing and Atmos mix in Q1.')
    with page_b.expect_response(lambda r: '/api/proxy/credits/orgs/leads/submit' in r.url and r.status == 201):
        page_b.locator('[data-testid="lead-submit-btn"]').click()
    expect(page_b.get_by_text('Enquiry sent to the organization owner’s private inbox.')).to_be_visible(timeout=10000)

    # User A opens /orgs/[id], sees lead in owner-lead-inbox, and marks REVIEWED
    showcase_url = page_b.url
    page_a.goto(showcase_url, wait_until='networkidle')
    expect(page_a.locator('[data-testid="owner-lead-inbox"]')).to_be_visible(timeout=10000)
    expect(page_a.locator('[data-testid="owner-lead-inbox"]')).to_contain_text('Available for dialogue editing and Atmos mix in Q1.', timeout=10000)
    with page_a.expect_response(lambda r: '/api/proxy/credits/orgs/leads/status' in r.url and r.status == 200):
        page_a.locator('[data-testid^="lead-review-btn-"]').first.click()
    expect(page_a.locator('[data-testid^="lead-inbox-item-"]').first).to_contain_text('REVIEWED', timeout=10000)
    expect(page_a.locator('[data-testid^="lead-reopen-btn-"]').first).to_be_visible(timeout=10000)

    assert not err_a, f'User A pageerrors: {err_a}'
    assert not err_b, f'User B pageerrors: {err_b}'
    assert not page_a._console_errs, f'User A console errors: {page_a._console_errs}'
    assert not page_b._console_errs, f'User B console errors: {page_b._console_errs}'
    assert not page_a._unexpected_http, f'User A unexpected HTTP: {page_a._unexpected_http}'
    assert not page_b._unexpected_http, f'User B unexpected HTTP: {page_b._unexpected_http}'
    print('M9 browser E2E PASS 1280x800')

    ctx_a.close()
    ctx_b.close()

    # ── 3. Mobile 375x812: zero horizontal overflow, zero UUID inputs, axe-core ──
    ctx_m, page_m, err_m = make_ctx(browser, cfg['tokenA'], 375, 812)
    for route in ('/spaces', '/bots', consent_href, '/podcasts', '/events', '/orgs'):
        target_url = route if route.startswith('http') else f'{base}{route}'
        page_m.goto(target_url, wait_until='networkidle')
        assert_no_uuid_inputs(page_m, f'{route} 375x812')
        assert_no_overflow(page_m, f'{route} 375x812')
        check_a11y(page_m, f'{route} 375x812')
    assert not err_m, f'Mobile pageerrors: {err_m}'
    assert not page_m._console_errs, f'Mobile console errors: {page_m._console_errs}'
    assert not page_m._unexpected_http, f'Mobile unexpected HTTP: {page_m._unexpected_http}'
    print('M9 browser E2E PASS 375x812')
    ctx_m.close()

    browser.close()
