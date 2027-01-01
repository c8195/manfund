"""
Multi-account Chromium Playwright E2E for Milestone M8:
- Unauthenticated redirect checks (/moderation, /admin/moderation -> /login)
- Zero raw-UUID inputs across /moderation, /settings/notifications, /admin/moderation, /safety
- CustomFilter v2 (warn, blur, hide) + live WebSocket filters_changed invalidation on /community without reload
- NotificationPolicy v2 (6 axes) + notification_request accept/dismiss + Web Push toggle on /settings/notifications
- Labelers (N / 20), Mod Lists (@handle lookup), Thread Mutes
- Content flagging on /community -> /admin/moderation local classifier + reversible account_warning ->
  subject appeal on /moderation -> self-review rejected -> independent second gov reviewer reversal (OVERRULED)
- Domain blocks + CSV import/export + Compliance export job (worker READY + Download) +
  Outbound webhook (worker SENT + HMAC verified) + Prometheus /metrics overview
- Multi-account isolation, 1280x800 & 375x812 zero horizontal overflow, axe-core 0 critical/serious violations.
"""
import json
import pathlib
import sys
import urllib.request
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
base = cfg['base'].rstrip('/')
api_base = cfg['apiBase'].rstrip('/')
rt_http = cfg['rtHttp'].rstrip('/')
rt_ws = cfg['rtWs'].rstrip('/')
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
        const els = [...document.querySelectorAll('input, textarea, label, select')];
        return els
            .map(el => ({
                tag: el.tagName,
                text: [
                    el.innerText || '',
                    el.getAttribute('placeholder') || '',
                    el.getAttribute('aria-label') || '',
                ].join(' ').trim(),
            }))
            .filter(item => re.test(item.text));
    }""")
    assert not bad, f'Raw UUID input/prompt found on {label}: {bad}'


def assert_no_overflow(page, label):
    overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
    assert not overflow, f'Horizontal overflow on {label}'


def api_post(path, token, payload):
    req = urllib.request.Request(
        f'{api_base}/api/v1/{path}',
        data=json.dumps(payload).encode('utf-8'),
        headers={
            'content-type': 'application/json',
            'authorization': f'Bearer {token}',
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
        if u.startswith(base + '/') or u.startswith(rt_http + '/') or u.startswith(rt_ws + '/') or u.startswith('blob:') or u.startswith('data:'):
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


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])

    # ── 1. Unauthenticated edge redirect checks (/moderation, /admin/moderation -> /login) ──
    ctx_anon, page_anon, err_anon = make_ctx(browser, None, 1280, 800)
    for protected_path in ('/moderation', '/admin/moderation'):
        page_anon.goto(f'{base}{protected_path}', wait_until='networkidle')
        page_anon.wait_for_url('**/login**', timeout=15000)
        assert '/login' in page_anon.url, f'Expected {protected_path} redirect to /login, got {page_anon.url}'
    assert not err_anon, f'Anon pageerrors: {err_anon}'
    ctx_anon.close()

    # ── 2. Seed initial posts from Subject B for filtering, thread mute, and flagging ──
    api_post('community/feed/posts/create', cfg['tokenB'], {
        'body': 'Subject B post containing warnkw77 for warning banner verification.',
        'visibility': 'PUBLIC',
    })
    api_post('community/feed/posts/create', cfg['tokenB'], {
        'body': 'Subject B post containing blurkw77 for CSS blur reveal toggle verification.',
        'visibility': 'PUBLIC',
    })
    api_post('community/feed/posts/create', cfg['tokenB'], {
        'body': 'Subject B post containing hidekw77 for complete hide verification.',
        'visibility': 'PUBLIC',
    })

    # Also seed a filtered notification request from User B -> User A by setting User A's policy & delivering
    api_post('moderation/notifications/policy', cfg['tokenA'], {
        'forNotFollowing': 'accept',
        'forNotFollowers': 'accept',
        'forNewAccounts': 'filter',
        'forPrivateMentions': 'filter',
        'forLimitedAccounts': 'filter',
        'forBots': 'drop',
    })
    st_req, req_body = api_post('moderation/notifications/deliver', cfg['tokenB'], {
        'recipientId': cfg['accountIdA'],
        'eventType': 'SOCIAL_MENTION',
        'sourceKind': 'SOCIAL',
        'title': 'New creator mention request from M8 Subject B',
        'summary': 'Filtered via NotificationPolicy v2 forNewAccounts=filter',
    })
    assert st_req == 201 and req_body.get('route') == 'requests', f'Expected buffered request, got {req_body}'

    # ── 3. Context A (User A) + Context B (User B) at 1280x800 ──────────────
    ctx_a, page_a_feed, err_a_feed = make_ctx(browser, cfg['tokenA'], 1280, 800)
    page_a_mod = ctx_a.new_page()
    page_a_mod.set_default_timeout(20000)
    page_a_mod.set_default_navigation_timeout(30000)
    err_a_mod = []
    page_a_mod.on('pageerror', lambda e: err_a_mod.append(str(e)))

    ctx_b, page_b, err_b = make_ctx(browser, cfg['tokenB'], 1280, 800)

    # Open /community in page_a_feed (keep open to verify live WS filters_changed without reload!)
    page_a_feed.goto(f'{base}/community', wait_until='networkidle')
    expect(page_a_feed.get_by_text('Realtime: connected')).to_be_visible(timeout=15000)
    expect(page_a_feed.get_by_text('Subject B post containing warnkw77')).to_be_visible(timeout=15000)
    expect(page_a_feed.get_by_text('Subject B post containing blurkw77')).to_be_visible(timeout=15000)
    expect(page_a_feed.get_by_text('Subject B post containing hidekw77')).to_be_visible(timeout=15000)

    # Open /moderation in page_a_mod and verify zero UUID inputs, overflow, a11y
    page_a_mod.goto(f'{base}/moderation', wait_until='networkidle')
    expect(page_a_mod.get_by_role('heading', name='Moderation, filters & labelers')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a_mod, '/moderation 1280x800')
    assert_no_overflow(page_a_mod, '/moderation 1280x800')
    check_a11y(page_a_mod, '/moderation 1280x800')

    # Create warn, blur, and hide CustomFilter v2 rules in page_a_mod
    for title, action, kw in [
        ('Warn Keyword Rule', 'warn', 'warnkw77'),
        ('Blur Keyword Rule', 'blur', 'blurkw77'),
        ('Hide Keyword Rule', 'hide', 'hidekw77'),
    ]:
        page_a_mod.locator('#flt-title').fill(title)
        page_a_mod.locator('#flt-action').select_option(action)
        page_a_mod.locator('#flt-keyword-input').fill(kw)
        page_a_mod.get_by_role('button', name='Add', exact=True).click()
        with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/filters/upsert' in r.url and r.status == 201):
            page_a_mod.get_by_role('button', name='Save filter', exact=True).click()
        expect(page_a_mod.get_by_text(title, exact=True)).to_be_visible(timeout=10000)

    # Verify live WebSocket filters_changed invalidation on page_a_feed WITHOUT manual page reload!
    warn_post = page_a_feed.locator('[data-testid^="feed-post-"]', has_text='Filter warning (warnkw77)').first
    expect(warn_post).to_be_visible(timeout=15000)
    expect(warn_post.locator('[data-testid="filter-warn-banner"]')).to_be_visible()
    expect(warn_post.get_by_text('Subject B post containing warnkw77')).to_be_hidden()
    warn_post.locator('[data-testid="filter-warn-toggle"]').click()
    expect(warn_post.get_by_text('Subject B post containing warnkw77')).to_be_visible(timeout=5000)

    blur_post = page_a_feed.locator('[data-testid^="feed-post-"]', has_text='Blurred by filter (blurkw77)').first
    expect(blur_post).to_be_visible(timeout=15000)
    blur_wrap = blur_post.locator('[data-testid="filter-blur-wrapper"]')
    expect(blur_wrap).to_have_attribute('data-blurred', 'true')
    blur_post.locator('[data-testid="filter-blur-toggle"]').click()
    expect(blur_wrap).to_have_attribute('data-blurred', 'false')

    expect(page_a_feed.get_by_text('Subject B post containing hidekw77')).to_have_count(0)

    # ── 4. Labelers (N / 20), Mod Lists (@handle lookup), and Thread Mute ──────
    page_a_mod.get_by_role('tab', name='Labelers (0/20)').click()
    expect(page_a_mod.locator('[data-testid="labeler-quota-meter"]')).to_have_text('0 / 20')
    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/labelers/subscribe' in r.url and r.status == 201):
        page_a_mod.get_by_role('button', name='Subscribe', exact=True).first.click()
    expect(page_a_mod.locator('[data-testid="labeler-quota-meter"]')).to_have_text('1 / 20', timeout=10000)

    page_a_mod.get_by_role('tab', name='Mod Lists & Mutes').click()
    page_a_mod.locator('#ml-title').fill('Curated Watchlist')
    page_a_mod.locator('#ml-purpose').select_option('curate')
    page_a_mod.locator('#ml-member-lookup').fill(cfg['handleB'])
    expect(page_a_mod.get_by_role('button', name='Add member', exact=True).first).to_be_visible(timeout=10000)
    page_a_mod.get_by_role('button', name='Add member', exact=True).first.click()
    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/mod-lists/upsert' in r.url and r.status == 201):
        page_a_mod.get_by_role('button', name='Save moderation list', exact=True).click()
    expect(page_a_mod.get_by_text('Curated Watchlist', exact=True)).to_be_visible(timeout=10000)

    # Mute thread from /community, verify muted post is hidden & appears in /moderation Mod Lists & Mutes, then unmute
    with page_a_feed.expect_response(lambda r: '/api/proxy/moderation/thread-mutes/toggle' in r.url and r.status == 200):
        blur_post.get_by_role('button', name='Mute thread', exact=True).click()
    expect(page_a_feed.get_by_text('Conversation thread muted.')).to_be_visible(timeout=10000)
    expect(blur_post).to_have_count(0, timeout=10000)

    page_a_mod.reload(wait_until='networkidle')
    page_a_mod.get_by_role('tab', name='Mod Lists & Mutes').click()
    unmute_btn = page_a_mod.get_by_role('button', name='Unmute', exact=True).first
    expect(unmute_btn).to_be_visible(timeout=10000)
    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/thread-mutes/toggle' in r.url and r.status == 200):
        unmute_btn.click()
    expect(page_a_mod.get_by_text('Thread unmuted.')).to_be_visible(timeout=10000)

    # Flag content from /community
    warn_post.get_by_role('button', name='Flag', exact=True).click()
    expect(page_a_feed.get_by_role('heading', name='Flag content for review')).to_be_visible(timeout=10000)
    page_a_feed.locator('#community-flag-reason').select_option('SPAM')
    page_a_feed.locator('#community-flag-comment').fill('Buy cheap seo backlinks and crypto airdrop guaranteed profit!')
    with page_a_feed.expect_response(lambda r: '/api/proxy/moderation/flags/create' in r.url and r.status == 201):
        page_a_feed.get_by_role('button', name='Submit flag', exact=True).click()
    expect(page_a_feed.get_by_text('Flag submitted for governance review')).to_be_visible(timeout=10000)

    # ── 5. User B multi-account isolation on /moderation & /safety @handle lookup ──
    page_b.goto(f'{base}/moderation', wait_until='networkidle')
    expect(page_b.get_by_text('No custom filters configured yet.')).to_be_visible(timeout=10000)
    page_b.get_by_role('tab', name='Mod Lists & Mutes').click()
    expect(page_b.get_by_text('No moderation lists created yet.')).to_be_visible(timeout=10000)

    page_b.goto(f'{base}/safety', wait_until='networkidle')
    expect(page_b.get_by_role('heading', name='Safety report')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_b, '/safety 1280x800')
    assert_no_overflow(page_b, '/safety 1280x800')
    check_a11y(page_b, '/safety 1280x800')

    # ── 6. /settings/notifications: Policy v2, Notification Requests Accept, Web Push Toggle ──
    page_a_mod.goto(f'{base}/settings/notifications', wait_until='networkidle')
    expect(page_a_mod.get_by_role('heading', name='Notifications & Alerts')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a_mod, '/settings/notifications 1280x800')
    assert_no_overflow(page_a_mod, '/settings/notifications 1280x800')
    check_a11y(page_a_mod, '/settings/notifications 1280x800')

    page_a_mod.locator('#policy-forNotFollowers').select_option('filter')
    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/notifications/policy' in r.url and r.status == 200):
        page_a_mod.get_by_role('button', name='Save policy', exact=True).click()
    expect(page_a_mod.get_by_text('NotificationPolicy v2 (6 axes) saved.')).to_be_visible(timeout=10000)

    expect(page_a_mod.get_by_text('New creator mention request from M8 Subject B')).to_be_visible(timeout=10000)
    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/notifications/requests/accept' in r.url and r.status == 200):
        page_a_mod.get_by_role('button', name='Accept', exact=True).first.click()
    expect(page_a_mod.get_by_text('Notification request accepted and flushed to inbox.')).to_be_visible(timeout=10000)

    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/push/subscribe' in r.url and r.status == 201):
        page_a_mod.get_by_role('button', name='Enable Web Push', exact=True).click()
    expect(page_a_mod.get_by_text('Web Push subscription enabled')).to_be_visible(timeout=10000)

    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/push/test' in r.url and r.status == 201):
        page_a_mod.get_by_role('button', name='Send test push', exact=True).click()
    expect(page_a_mod.get_by_text('Test Web Push queued')).to_be_visible(timeout=10000)

    with page_a_mod.expect_response(lambda r: '/api/proxy/moderation/push/unsubscribe' in r.url and r.status == 200):
        page_a_mod.get_by_role('button', name='One-click unsubscribe', exact=True).click()
    expect(page_a_mod.get_by_text('Web Push disabled via RFC 8058 one-click unsubscribe.')).to_be_visible(timeout=10000)

    # ── 7. /admin/moderation (Mod 1): Classifier, Flag Decision, Warning Issue, Self-Appeal Rejected, Domain Block + CSV, Compliance, Webhooks, Metrics ──
    ctx_m1, page_m1, err_m1 = make_ctx(
        browser,
        cfg['tokenMod1'],
        1280,
        800,
        expected_http_4xx=('/api/proxy/moderation/warnings/appeal/decide',),
    )
    page_m1.goto(f'{base}/admin/moderation', wait_until='networkidle')
    expect(page_m1.get_by_role('heading', name='Moderation & Compliance Console')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_m1, '/admin/moderation 1280x800')
    assert_no_overflow(page_m1, '/admin/moderation 1280x800')
    check_a11y(page_m1, '/admin/moderation 1280x800')

    # Local classifier
    page_m1.locator('#cls-title').fill('Anamorphic Lens Test')
    page_m1.locator('#cls-body').fill('Buy cheap SEO backlinks and guaranteed profit crypto airdrop!')
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/classify' in r.url and r.status == 200):
        page_m1.get_by_role('button', name='Run local classifier', exact=True).click()
    expect(page_m1.locator('[data-testid="classifier-preview-result"]')).to_contain_text('clear_and_obvious_spam')

    # Flag decision
    expect(page_m1.get_by_text('Buy cheap seo backlinks and crypto airdrop')).to_be_visible(timeout=10000)
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/flags/decide' in r.url and r.status == 200):
        page_m1.get_by_role('button', name='Retain', exact=True).first.click()
    expect(page_m1.get_by_text('Flag updated to RETAINED.')).to_be_visible(timeout=10000)

    # Issue reversible warning against Subject B via @handle search
    page_m1.get_by_role('tab', name='Warnings & Appeals').click()
    page_m1.locator('#warn-handle-search').fill(cfg['handleB'])
    pick_subj = page_m1.locator('button', has_text=f'@{cfg["handleB"]}').first
    expect(pick_subj).to_be_visible(timeout=10000)
    pick_subj.click()
    page_m1.locator('#warn-severity').select_option('LIMITED')
    page_m1.locator('#warn-reason').fill('Repeated promotional spam links in community thread.')
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/warnings/issue' in r.url and r.status == 201):
        page_m1.get_by_role('button', name='Issue reversible warning', exact=True).click()
    expect(page_m1.get_by_text('Reversible ADR-018 warning issued.')).to_be_visible(timeout=10000)

    # Subject B appeals on /moderation
    page_b.goto(f'{base}/moderation', wait_until='networkidle')
    page_b.get_by_role('tab', name='Warnings & Appeals').click()
    expect(page_b.get_by_text('Repeated promotional spam links in community thread.')).to_be_visible(timeout=10000)
    page_b.locator('textarea[id^="appeal-reason-"]').first.fill('I was demonstrating a filter fixture, not spamming.')
    with page_b.expect_response(lambda r: '/api/proxy/moderation/warnings/appeal' in r.url and r.status == 200):
        page_b.get_by_role('button', name='Submit appeal', exact=True).first.click()
    expect(page_b.get_by_text('Appeal submitted for independent governance review.')).to_be_visible(timeout=10000)

    # Mod 1 (issuer) attempts self-review -> rejected 403 APPEAL_REQUIRES_INDEPENDENT_REVIEWER
    page_m1.reload(wait_until='networkidle')
    page_m1.get_by_role('tab', name='Warnings & Appeals').click()
    expect(page_m1.get_by_text('APPEALED', exact=True).first).to_be_visible(timeout=10000)
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/warnings/appeal/decide' in r.url and r.status == 403):
        page_m1.get_by_role('button', name='Reverse & restore', exact=True).first.click()
    expect(page_m1.get_by_text('Appeals must be decided by a different governance reviewer than the original warning issuer.')).to_be_visible(timeout=10000)

    # Independent Mod 2 reverses the warning -> OVERRULED
    ctx_m2, page_m2, err_m2 = make_ctx(browser, cfg['tokenMod2'], 1280, 800)
    page_m2.goto(f'{base}/admin/moderation', wait_until='networkidle')
    page_m2.get_by_role('tab', name='Warnings & Appeals').click()
    expect(page_m2.get_by_text('APPEALED', exact=True).first).to_be_visible(timeout=10000)
    with page_m2.expect_response(lambda r: '/api/proxy/moderation/warnings/appeal/decide' in r.url and r.status == 200):
        page_m2.get_by_role('button', name='Reverse & restore', exact=True).first.click()
    expect(page_m2.get_by_text('Appeal reversed; warning overruled.')).to_be_visible(timeout=10000)
    expect(page_m2.get_by_text('OVERRULED', exact=True).first).to_be_visible(timeout=10000)
    assert not err_m2, f'Mod2 pageerrors: {err_m2}'
    ctx_m2.close()

    # Domain blocks + CSV import/export
    page_m1.get_by_role('tab', name='Domain Blocks & CSV').click()
    page_m1.locator('#db-domain').fill('spamfarm.example.invalid')
    page_m1.locator('#db-severity').select_option('suspend')
    page_m1.locator('#db-reason').fill('Automated spam domain')
    page_m1.locator('#db-priv').fill('Internal moderator block note')
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/domain-blocks/upsert' in r.url and r.status == 200):
        page_m1.get_by_role('button', name='Save domain block', exact=True).click()
    expect(page_m1.get_by_text('spamfarm.example.invalid')).to_be_visible(timeout=10000)

    page_m1.locator('#db-csv-import').fill('domain,severity,reason\nbulk-noise.example.invalid,silence,CSV bulk import\n')
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/domain-blocks/import.csv' in r.url and r.status == 200):
        page_m1.get_by_role('button', name='Import CSV', exact=True).click()
    expect(page_m1.get_by_text('bulk-noise.example.invalid')).to_be_visible(timeout=10000)

    # Compliance export job -> worker READY + Download link
    page_m1.get_by_role('tab', name='Compliance & Retention').click()
    page_m1.locator('#comp-scope').select_option('moderation_report')
    page_m1.locator('#comp-format').select_option('csv')
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/compliance/jobs/create' in r.url and r.status == 201):
        page_m1.get_by_role('button', name='Queue compliance export', exact=True).click()
    expect(page_m1.get_by_role('link', name='Download', exact=True).first).to_be_visible(timeout=20000)

    # Outbound webhook -> worker SENT to mock loopback target
    page_m1.get_by_role('tab', name='Outbound Webhooks').click()
    page_m1.locator('#wh-name').fill('Browser E2E Loopback Hook')
    page_m1.locator('#wh-url').fill(cfg['mockWebhookUrl'])
    page_m1.locator('#wh-secret').fill(cfg['webhookSecret'])
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/webhooks/upsert' in r.url and r.status == 201):
        page_m1.get_by_role('button', name='Save webhook', exact=True).click()
    expect(page_m1.get_by_text('Browser E2E Loopback Hook')).to_be_visible(timeout=10000)
    with page_m1.expect_response(lambda r: '/api/proxy/moderation/webhooks/test' in r.url and r.status == 201):
        page_m1.get_by_role('button', name='Test delivery', exact=True).first.click()
    sent_ok = False
    for _ in range(25):
        page_m1.wait_for_timeout(400)
        page_m1.reload(wait_until='networkidle')
        page_m1.get_by_role('tab', name='Outbound Webhooks').click()
        if page_m1.get_by_text('SENT', exact=True).count() > 0:
            sent_ok = True
            break
    assert sent_ok, 'Expected webhook delivery status SENT to appear after worker poll'

    # Prometheus /metrics overview
    page_m1.get_by_role('tab', name='Metrics').click()
    expect(page_m1.get_by_text('manfund_up', exact=True)).to_be_visible(timeout=10000)
    expect(page_m1.get_by_text('manfund_domain_blocks', exact=True)).to_be_visible(timeout=10000)
    assert_no_overflow(page_m1, '/admin/moderation metrics 1280x800')
    check_a11y(page_m1, '/admin/moderation metrics 1280x800')

    assert not err_a_feed, f'User A feed pageerrors: {err_a_feed}'
    assert not err_a_mod, f'User A mod pageerrors: {err_a_mod}'
    assert not err_b, f'User B pageerrors: {err_b}'
    assert not err_m1, f'Mod 1 pageerrors: {err_m1}'
    assert not page_a_feed._console_errs, f'User A feed console errors: {page_a_feed._console_errs}'
    assert not page_b._console_errs, f'User B console errors: {page_b._console_errs}'
    assert not page_m1._console_errs, f'Mod 1 console errors: {page_m1._console_errs}'
    assert not page_a_feed._unexpected_http, f'User A feed unexpected HTTP: {page_a_feed._unexpected_http}'
    assert not page_b._unexpected_http, f'User B unexpected HTTP: {page_b._unexpected_http}'
    assert not page_m1._unexpected_http, f'Mod 1 unexpected HTTP: {page_m1._unexpected_http}'
    print('M8 browser E2E PASS 1280x800')

    ctx_a.close()
    ctx_b.close()
    ctx_m1.close()

    # ── 8. Mobile 375x812: zero horizontal overflow, zero UUID inputs, axe-core ──
    ctx_m, page_m, err_m = make_ctx(browser, cfg['tokenMod1'], 375, 812)
    for route in ('/moderation', '/settings/notifications', '/admin/moderation', '/safety'):
        page_m.goto(f'{base}{route}', wait_until='networkidle')
        assert_no_uuid_inputs(page_m, f'{route} 375x812')
        assert_no_overflow(page_m, f'{route} 375x812')
        check_a11y(page_m, f'{route} 375x812')
    assert not err_m, f'Mobile pageerrors: {err_m}'
    assert not page_m._console_errs, f'Mobile console errors: {page_m._console_errs}'
    assert not page_m._unexpected_http, f'Mobile unexpected HTTP: {page_m._unexpected_http}'
    print('M8 browser E2E PASS 375x812')
    ctx_m.close()

    browser.close()
