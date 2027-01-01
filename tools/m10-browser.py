"""
Comprehensive Chromium Playwright E2E for Milestone M10:
- Strict nonce-based Content-Security-Policy verification across HTML pages (script-src 'nonce-...', zero 'unsafe-inline'/'unsafe-eval', zero securitypolicyviolation events)
- Comprehensive route sweep across upgraded existing pages + all M1-M9 routes + /sandbox intact check on BOTH Desktop (1280x800) and Mobile (375x812):
  - 0 horizontal overflow (scrollWidth <= innerWidth + 1)
  - 0 critical / 0 serious axe-core WCAG 2.2 AA violations
  - 0 raw-UUID <input>/<textarea>/<select>/<label> prompts on non-sandbox routes
  - Mobile bottom nav (mf-mobile-bottom-nav) visible on 375x812 when signed in (stage === 'READY') with >= 44px touch targets
- Interactive E2E flows:
  - 4-locale i18n switching (en -> hi -> te -> ta -> en) via #mf-lang on /community, /discover, /credits, /marketplace + /?lang=ta on /
  - Multi-account TanStack Query cache isolation + BroadcastChannel ('manfund-session') cross-tab sync
  - Live WS/SSE RealtimeClient updates ([data-testid="shell-realtime-status"] connected + live post.created reflection without reload)
  - Key journeys (/credits, /marketplace non-transactional, /prodops non-transactional, /community post, /discover search, /sandbox intact)
"""
import base64
import hashlib
import json
import pathlib
import re
import sys
import urllib.error
import urllib.request
from urllib.parse import urlencode, urlsplit
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
base = cfg['base'].rstrip('/')
api_base = cfg['apiBase'].rstrip('/')
rt_http = cfg['rtHttp'].rstrip('/')
rt_ws = cfg['rtWs'].rstrip('/')
assert urlsplit(base).hostname == '127.0.0.1'

root = pathlib.Path(__file__).resolve().parent.parent
axe_source = (root / 'node_modules' / 'axe-core' / 'axe.min.js').read_text(encoding='utf-8')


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
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, json.loads(resp.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode('utf-8', errors='replace')
        raise RuntimeError(f'POST {path} failed HTTP {e.code}: {err_body}') from e


def api_get(path, token):
    req = urllib.request.Request(
        f'{api_base}/api/v1/{path}',
        headers={'authorization': f'Bearer {token}'},
        method='GET',
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return resp.status, json.loads(resp.read().decode('utf-8'))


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


def assert_strict_csp_header(resp, label, is_embed=False):
    assert resp is not None, f'No response for {label}'
    csp = resp.headers.get('content-security-policy', '')
    assert csp, f'Missing Content-Security-Policy header on {label}'
    directives = {}
    for part in csp.split(';'):
        tokens = part.strip().split()
        if tokens:
            directives[tokens[0].lower()] = tokens[1:]
    script_src = ' '.join(directives.get('script-src', []))
    assert re.search(r"'nonce-[A-Za-z0-9+/=_-]+'", script_src), f"Missing nonce in script-src on {label}: {csp}"
    assert "'unsafe-inline'" not in script_src, f"Forbidden 'unsafe-inline' in script-src on {label}: {csp}"
    assert "'unsafe-eval'" not in script_src, f"Forbidden 'unsafe-eval' in script-src on {label}: {csp}"
    frame_ancestors = ' '.join(directives.get('frame-ancestors', []))
    if is_embed:
        assert "'self'" in frame_ancestors, f"Expected frame-ancestors 'self' on {label}: {csp}"
    else:
        assert "'none'" in frame_ancestors, f"Expected frame-ancestors 'none' on {label}: {csp}"


def assert_mobile_bottom_nav(page, label):
    nav = page.locator('nav.mf-mobile-bottom-nav')
    expect(nav).to_be_visible(timeout=10000)
    links = nav.locator('a.mf-mobile-bottom-link')
    count = links.count()
    assert count >= 4, f'Expected >=4 mobile bottom nav links on {label}, got {count}'
    for i in range(count):
        box = links.nth(i).bounding_box()
        assert box is not None, f'Missing bounding box for mobile bottom link {i} on {label}'
        assert box['height'] >= 44 and box['width'] >= 44, (
            f'Mobile bottom link {i} touch target < 44px on {label}: {box}'
        )


def make_ctx(browser, token, width, height, device_group_id=None, expected_http_4xx=()):
    ctx = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
    cookies = []
    if token:
        cookies.append({'name': 'mf_session', 'value': token, 'url': base, 'httpOnly': True, 'sameSite': 'Lax'})
    if device_group_id:
        cookies.append({'name': 'mf_device_group', 'value': device_group_id, 'url': base, 'httpOnly': True, 'sameSite': 'Lax'})
    if cookies:
        ctx.add_cookies(cookies)

    def allow_loopback(route):
        u = route.request.url
        if (
            u.startswith(base + '/')
            or u.startswith(rt_http + '/')
            or u.startswith(rt_ws + '/')
            or u.startswith('blob:')
            or u.startswith('data:')
        ):
            route.continue_()
        else:
            route.abort()

    ctx.route('**/*', allow_loopback)
    ctx.add_init_script("""
        window.__mfCspViolations = [];
        window.addEventListener('securitypolicyviolation', (e) => {
            window.__mfCspViolations.push({
                violatedDirective: e.violatedDirective,
                effectiveDirective: e.effectiveDirective,
                blockedURI: e.blockedURI,
            });
        });
    """)

    def attach_listeners(page):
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
        page._errors = errors
        page._console_errs = console_errs
        page._unexpected_http = unexpected_http
        return page

    page = attach_listeners(ctx.new_page())
    ctx._attach_listeners = attach_listeners
    return ctx, page


def assert_clean_page_health(page, label):
    csp_violations = page.evaluate('window.__mfCspViolations || []')
    assert not csp_violations, f'CSP violations on {label}: {csp_violations}'
    assert not page._errors, f'Pageerrors on {label}: {page._errors}'
    assert not page._console_errs, f'Console errors on {label}: {page._console_errs}'
    assert not page._unexpected_http, f'Unexpected HTTP >=400 on {label}: {page._unexpected_http}'


def assert_no_raw_i18n_keys(page, label):
    body_text = page.locator('body').inner_text()
    for raw_key in ('common.emptyBody', 'common.emptyTitle'):
        assert raw_key not in body_text, f'Raw i18n key {raw_key!r} rendered on {label}'


def visit_and_audit(page, path, label, *, check_uuid=True, check_csp=False, is_embed=False, check_bottom_nav=False):
    resp = page.goto(f'{base}{path}', wait_until='networkidle')
    page.wait_for_timeout(200)
    if check_csp:
        assert_strict_csp_header(resp, label, is_embed=is_embed)
    assert_no_raw_i18n_keys(page, label)
    assert_no_overflow(page, label)
    if check_uuid:
        assert_no_uuid_inputs(page, label)
    if check_bottom_nav:
        assert_mobile_bottom_nav(page, label)
    check_a11y(page, label)


def audit_vault_disclosures(page, vw, vh):
    is_mobile = vw == 375
    visit_and_audit(
        page,
        '/vault?step=manage',
        f'/vault?step=manage {vw}x{vh}',
        check_uuid=True,
        check_bottom_nav=is_mobile,
    )
    # Expand all <details>/<Disclosure> on Dashboard & Tasks tab (e.g. task dependency DAG)
    page.evaluate("""() => {
        for (const d of document.querySelectorAll('details')) {
            d.open = true;
        }
    }""")
    page.wait_for_timeout(150)
    assert_no_overflow(page, f'/vault?step=manage#dashboard-disclosures {vw}x{vh}')
    assert_no_uuid_inputs(page, f'/vault?step=manage#dashboard-disclosures {vw}x{vh}')
    check_a11y(page, f'/vault?step=manage#dashboard-disclosures {vw}x{vh}')

    # Switch to Folders & Previews tab in VaultB07Workspace and expand all <details>/<Disclosure>
    folders_tab = page.get_by_role('button', name=re.compile(r'Folders\s*&\s*Previews', re.I))
    if folders_tab.count() > 0:
        folders_tab.first.click()
        page.wait_for_timeout(200)
        page.evaluate("""() => {
            for (const d of document.querySelectorAll('details')) {
                d.open = true;
            }
        }""")
        page.wait_for_timeout(150)
        assert_no_overflow(page, f'/vault?step=manage#docs-disclosures {vw}x{vh}')
        assert_no_uuid_inputs(page, f'/vault?step=manage#docs-disclosures {vw}x{vh}')
        check_a11y(page, f'/vault?step=manage#docs-disclosures {vw}x{vh}')


# ── Seed representative data via API ──────────────────────────────────────────
_, post_res = api_post('community/feed/posts/create', cfg['tokenA'], {
    'title': 'M10 Seed Showcase Post',
    'body': 'M10 seeded public post for #cinematography verification.',
    'visibility': 'PUBLIC',
    'tags': ['cinematography'],
})
post_id = post_res['post']['id']

_, ch_res = api_post('community/channels/create', cfg['tokenA'], {
    'slug': 'm10-e2e-stage',
    'displayName': 'M10 E2E Stage',
    'channelType': 'public',
    'purpose': 'M10 channel sweep verification',
})
assert ch_res['channel']['id']

_, sp_res = api_post('community/spaces/upsert', cfg['tokenA'], {
    'slug': 'm10-craft-space',
    'displayName': 'M10 Craft Space',
    'description': 'M10 responsive space verification.',
    'visibility': 'PUBLIC',
    'discoverable': True,
})
space_slug = sp_res['space']['slug']

_, art_res = api_post('articles/create', cfg['tokenA'], {
    'title': 'M10 Lighting Craft Guide',
    'summary': 'Production lighting workflow guide for M10 verification.',
    'bodyMarkdown': '# Lighting Setup\n\nBalanced soft key ratios for indoor dialogue.',
    'tags': ['lighting'],
    'status': 'PUBLISHED',
})
article_slug = art_res['article']['slug']

_, proj_res = api_post('opportunities/projects', cfg['tokenA'], {
    'title': 'M10 Feature Film',
    'format': 'film',
    'region': 'Hyderabad',
    'primaryLanguage': 'te',
    'summary': 'M10 verification feature project.',
})
project_id = proj_res['id']

_, opp_res = api_post('opportunities/create', cfg['tokenA'], {
    'projectId': project_id,
    'craftId': 'sound',
    'title': 'M10 Production Sound Mixer',
    'duties': 'Sync sound recording and boom coordination.',
    'language': 'te',
    'region': 'Hyderabad',
    'engagementType': 'FREELANCE',
    'payStatus': 'PAID',
    'currency': 'INR',
    'amountMin': 2500,
    'amountMax': 4000,
    'payBasis': 'DAY',
    'compensationPeriod': 'DAILY',
    'expensesNote': 'Meals and travel covered.',
})
opp_id = opp_res['id']

_, pack_res = api_post('discovery/starter-packs/upsert', cfg['tokenA'], {
    'slug': 'm10-starter-pack',
    'title': 'M10 Sound & Camera Pack',
    'description': 'Seeded starter pack for M10 verification.',
    'memberAccountIds': [cfg['accountIdB']],
})
pack_slug = pack_res['starterPack']['slug']

_, col_res = api_post('discovery/collections/upsert', cfg['tokenA'], {
    'slug': 'm10-curated-collection',
    'title': 'M10 Curated References',
    'description': 'Seeded collection for M10 verification.',
    'visibility': 'public',
    'itemKind': 'mixed',
    'items': [{'type': 'post', 'id': post_id}],
})
col_id = col_res['collection']['id']

_, org_res = api_post('credits/orgs', cfg['tokenA'], {
    'displayName': 'M10 Studio House',
    'orgType': 'COMPANY_STUDIO',
    'region': 'Hyderabad',
})
org_id = org_res['id']

_, showcase_res = api_post('credits/orgs/showcases/upsert', cfg['tokenA'], {
    'orgId': org_id,
    'slug': 'm10-studio-showcase',
    'title': 'M10 Studio Showcase',
    'bodyMarkdown': '## Sound Stage\nSynthetic showcase.',
    'published': True,
})
showcase_id = showcase_res['showcase']['id']

# Seed distinct credits for User A and User B to verify TanStack Query isolation
api_post('credits/credits', cfg['tokenA'], {
    'projectTitle': 'UserA Private Film Credit',
    'roleTitle': 'Director of Photography',
    'department': 'CAMERA',
    'creditYear': 2025,
})
api_post('credits/credits', cfg['tokenB'], {
    'projectTitle': 'UserB Own Film Credit',
    'roleTitle': 'Sound Designer',
    'department': 'SOUND',
    'creditYear': 2025,
})

# Seed PKCE OAuth2 app + consent URL for /oauth/authorize
_, oauth_res = api_post('community/oauth/apps/upsert', cfg['tokenA'], {
    'displayName': 'M10 PKCE App',
    'description': 'M10 OAuth2 consent route check',
    'redirectUris': ['http://127.0.0.1:4999/cb'],
})
oauth_client_id = oauth_res['app']['clientId']
verifier = 'm10_pkce_verifier_secret_value_0123456789'
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode('ascii')).digest()).rstrip(b'=').decode('ascii')
consent_href = '/oauth/authorize?' + urlencode({
    'client_id': oauth_client_id,
    'redirect_uri': 'http://127.0.0.1:4999/cb',
    'response_type': 'code',
    'code_challenge': challenge,
    'code_challenge_method': 'S256',
    'state': 'm10state1',
    'scope': 'read:profile',
})

# Link User A & User B into a shared deviceGroupId for multi-account switching
_, link_a = api_post('superset/sessions/link', cfg['tokenA'], {})
device_group_id = link_a['deviceGroupId']
api_post('superset/sessions/link', cfg['tokenB'], {'deviceGroupId': device_group_id})


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])

    # ── 1. Strict CSP + Anon Routes (1280x800 & 375x812) ──────────────────────
    anon_csp_routes = [
        ('/', False),
        ('/login', False),
        ('/signup', False),
        (f"/l/{cfg['safeSlug']}", False),
        (f'/embed/post/{post_id}', True),
    ]
    for vw, vh in ((1280, 800), (375, 812)):
        ctx_anon, page_anon = make_ctx(browser, None, vw, vh)
        for route_path, is_embed in anon_csp_routes:
            visit_and_audit(page_anon, route_path, f'anon {route_path} {vw}x{vh}', check_csp=True, is_embed=is_embed)
        # Also verify /?lang=ta SSR localization on /
        resp_ta = page_anon.goto(f'{base}/?lang=ta', wait_until='networkidle')
        assert_strict_csp_header(resp_ta, f'/?lang=ta {vw}x{vh}')
        expect(page_anon.locator('h1')).to_contain_text('சரிபார்க்கப்பட்ட', timeout=10000)
        assert_clean_page_health(page_anon, f'anon {vw}x{vh}')
        ctx_anon.close()

    # Onboarding route (/onboarding) with NEEDS_ONBOARDING account
    for vw, vh in ((1280, 800), (375, 812)):
        ctx_onb, page_onb = make_ctx(browser, cfg['tokenOnb'], vw, vh)
        visit_and_audit(page_onb, '/onboarding', f'/onboarding {vw}x{vh}', check_csp=True)
        assert_clean_page_health(page_onb, f'onboarding {vw}x{vh}')
        ctx_onb.close()

    # OAuth2 consent route (/oauth/authorize) with User B
    for vw, vh in ((1280, 800), (375, 812)):
        ctx_b, page_b = make_ctx(browser, cfg['tokenB'], vw, vh)
        visit_and_audit(page_b, consent_href, f'/oauth/authorize {vw}x{vh}', check_csp=True, check_bottom_nav=(vw == 375))
        expect(page_b.locator('[data-testid="oauth-consent-card"]')).to_be_visible(timeout=10000)
        assert_clean_page_health(page_b, f'oauth {vw}x{vh}')
        ctx_b.close()

    print('M10 browser E2E PASS CSP')

    # ── 2. Interactive E2E Flows (1280x800) ───────────────────────────────────
    ctx_int, page_int = make_ctx(browser, cfg['tokenA'], 1280, 800)

    # 2A. 4-locale i18n switching (en -> hi -> te -> ta -> en) across core & M1-M9 routes
    # Check both <h1> AND interactive UI strings (buttons, tabs, labels) across all 4 locales,
    # and check /events while empty (verifying zero raw "common.emptyBody" keys).
    for route_path in ('/community', '/discover', '/credits', '/marketplace', '/channels', '/events', '/bots'):
        page_int.goto(f'{base}{route_path}', wait_until='networkidle')
        headings = {}
        interactive_snapshots = {}
        for loc in ('en', 'hi', 'te', 'ta'):
            page_int.locator('#mf-lang').select_option(loc)
            page_int.wait_for_timeout(180)
            assert_no_raw_i18n_keys(page_int, f'{route_path} locale={loc}')
            h1_text = page_int.locator('h1').first.inner_text().strip()
            assert h1_text, f'Empty h1 for locale {loc} on {route_path}'
            headings[loc] = h1_text
            ui_snap = page_int.evaluate("""() => {
                const main = document.querySelector('#main-content') || document.body;
                const els = [...main.querySelectorAll('button, [role="tab"], label')];
                return els.map(el => (el.innerText || '').trim()).filter(Boolean).join(' | ');
            }""")
            assert ui_snap, f'Empty interactive UI text for locale {loc} on {route_path}'
            interactive_snapshots[loc] = ui_snap
        assert len(set(headings.values())) == 4, (
            f'Expected 4 distinct translated h1 headings across en/hi/te/ta on {route_path}, got {headings}'
        )
        assert len(set(interactive_snapshots.values())) == 4, (
            f'Expected 4 distinct translated interactive UI strings (buttons/tabs/labels) across en/hi/te/ta on {route_path}, got {interactive_snapshots}'
        )
        page_int.locator('#mf-lang').select_option('en')
        page_int.wait_for_timeout(100)

    # 2B. Live WS/SSE RealtimeClient updates on /community
    page_int.goto(f'{base}/community', wait_until='networkidle')
    status_pill = page_int.locator('[data-testid="shell-realtime-status"]')
    expect(status_pill).to_be_visible(timeout=15000)
    expect(status_pill).to_have_attribute('data-status', 'connected', timeout=15000)

    api_post('community/feed/posts/create', cfg['tokenB'], {
        'body': 'M10 Live Realtime WS/SSE Update from User B',
        'visibility': 'PUBLIC',
        'tags': ['m10live'],
    })
    expect(page_int.get_by_text('M10 Live Realtime WS/SSE Update from User B')).to_be_visible(timeout=15000)

    # 2C. Key journeys (/community post, /discover search, /credits, /marketplace, /prodops, /sandbox)
    # /community post creation
    composer = page_int.locator('form').filter(has=page_int.get_by_role('button', name=re.compile(r'^Publish', re.I))).first
    composer.locator('textarea').first.fill('M10 UI Post from Creator A #m10journey')
    with page_int.expect_response(lambda r: '/api/proxy/community/feed/posts/create' in r.url and r.status == 201):
        composer.get_by_role('button', name=re.compile(r'^Publish', re.I)).click()
    expect(page_int.get_by_text('M10 UI Post from Creator A #m10journey')).to_be_visible(timeout=10000)

    # /discover search
    page_int.goto(f'{base}/discover', wait_until='networkidle')
    page_int.locator('#discover-search-input').fill('cinematography')
    with page_int.expect_response(lambda r: '/api/proxy/discovery/search' in r.url and r.status == 200):
        page_int.get_by_role('button', name='Search', exact=True).click()
    expect(page_int.get_by_text('M10 seeded public post for #cinematography verification.')).to_be_visible(timeout=10000)

    # /marketplace non-transactional badge intact
    page_int.goto(f'{base}/marketplace', wait_until='networkidle')
    expect(page_int.get_by_text('Off-platform terms only')).to_be_visible(timeout=10000)

    # /prodops non-transactional badge intact + zero raw UUID inputs
    page_int.goto(f'{base}/prodops', wait_until='networkidle')
    expect(page_int.get_by_text('Non-transactional', exact=True)).to_be_visible(timeout=10000)
    assert_no_uuid_inputs(page_int, '/prodops interactive')

    # /sandbox intact check
    page_int.goto(f'{base}/sandbox', wait_until='networkidle')
    expect(page_int.locator('h1').first).to_be_visible(timeout=10000)

    assert_clean_page_health(page_int, 'interactive 1280x800')
    ctx_int.close()

    # 2D. Multi-account TanStack Query cache isolation + BroadcastChannel ('manfund-session')
    ctx_switch, tab1 = make_ctx(browser, cfg['tokenA'], 1280, 800, device_group_id=device_group_id)
    tab2 = ctx_switch._attach_listeners(ctx_switch.new_page())

    tab1.goto(f'{base}/credits', wait_until='networkidle')
    tab2.goto(f'{base}/credits', wait_until='networkidle')
    expect(tab1.locator('header').get_by_text(f"@{cfg['handleA']}")).to_be_visible(timeout=10000)
    expect(tab2.locator('header').get_by_text(f"@{cfg['handleA']}")).to_be_visible(timeout=10000)
    expect(tab1.get_by_text('UserA Private Film Credit')).to_be_visible(timeout=10000)
    expect(tab2.get_by_text('UserA Private Film Credit')).to_be_visible(timeout=10000)

    # Switch tab1 from User A -> User B via AccountSwitcher
    tab1.get_by_role('button', name='Switch account').click()
    switch_btn = tab1.get_by_role('button', name='Switch', exact=True).first
    expect(switch_btn).to_be_visible(timeout=10000)
    with tab1.expect_response(lambda r: '/api/proxy/superset/sessions/switch' in r.url and r.status == 200):
        switch_btn.click()

    # Verify tab1 cleared User A's handle and cached data and loaded User B's
    expect(tab1.locator('header').get_by_text(f"@{cfg['handleB']}")).to_be_visible(timeout=15000)
    expect(tab1.locator('header').get_by_text(f"@{cfg['handleA']}")).to_have_count(0)
    expect(tab1.get_by_text('UserB Own Film Credit')).to_be_visible(timeout=15000)
    expect(tab1.get_by_text('UserA Private Film Credit')).to_have_count(0)

    # Verify tab2 updated automatically via BroadcastChannel('manfund-session') without full reload
    expect(tab2.locator('header').get_by_text(f"@{cfg['handleB']}")).to_be_visible(timeout=15000)
    expect(tab2.locator('header').get_by_text(f"@{cfg['handleA']}")).to_have_count(0)
    expect(tab2.get_by_text('UserB Own Film Credit')).to_be_visible(timeout=15000)
    expect(tab2.get_by_text('UserA Private Film Credit')).to_have_count(0)

    assert_clean_page_health(tab1, 'multi-account tab1')
    assert_clean_page_health(tab2, 'multi-account tab2')
    ctx_switch.close()

    print('M10 browser E2E PASS INTERACTIVE')

    # ── 3. Comprehensive Route-Level Sweep (Desktop 1280x800 & Mobile 375x812) ──
    user_routes = [
        ('/', True),
        ('/profile/edit', False),
        ('/portfolio', False),
        (f"/u/{cfg['handleA']}", False),
        ('/projects', False),
        ('/opportunities', False),
        (f'/opportunities/{opp_id}', False),
        ('/assessments', False),
        ('/applications', False),
        ('/engagements', False),
        (f"/engagements/{cfg['engagementId']}", False),
        (f"/offers/{cfg['offerId']}", False),
        ('/vault', False),
        ('/search', False),
        ('/help', False),
        ('/safety', False),
        ('/transparency', False),
        ('/credits', False),
        ('/marketplace', True),
        ('/prodops', True),
        ('/studio', False),
        ('/settings/security', False),
        ('/settings/notifications', False),
        ('/channels', True),
        ('/messages', False),
        ('/community', True),
        (f'/post/{post_id}', False),
        ('/bookmarks', False),
        ('/articles', False),
        ('/articles/new', False),
        (f'/articles/{article_slug}', False),
        ('/discover', True),
        (f'/starter-packs/{pack_slug}', False),
        (f'/collections/{col_id}', False),
        ('/media', False),
        ('/moderation', False),
        ('/spaces', False),
        (f'/spaces/{space_slug}', False),
        ('/bots', False),
        ('/podcasts', False),
        ('/events', False),
        ('/orgs', False),
        (f'/orgs/{showcase_id}', False),
    ]

    admin_routes = [
        '/admin/governance',
        '/admin/pilot',
        '/admin/profile',
        '/admin/review',
        '/reviews',
        '/reviews/profile',
        '/admin/moderation',
    ]

    sweep_failures = []

    def try_audit(page, route_path, label, **kwargs):
        try:
            visit_and_audit(page, route_path, label, **kwargs)
        except Exception as exc:
            sweep_failures.append(f'{label}: {exc}')

    for vw, vh in ((1280, 800), (375, 812)):
        is_mobile = vw == 375
        ctx_u, page_u = make_ctx(browser, cfg['tokenA'], vw, vh)
        for route_path, must_check_csp in user_routes:
            try_audit(
                page_u,
                route_path,
                f'{route_path} {vw}x{vh}',
                check_uuid=True,
                check_csp=must_check_csp,
                check_bottom_nav=is_mobile,
            )

        # /vault expanded <Disclosure> / <details> controls audit (VaultB07Workspace)
        try:
            audit_vault_disclosures(page_u, vw, vh)
        except Exception as exc:
            sweep_failures.append(f'/vault disclosures {vw}x{vh}: {exc}')

        # /sandbox intact check (CSP + overflow + a11y, exempt from zero-UUID check)
        try_audit(
            page_u,
            '/sandbox',
            f'/sandbox {vw}x{vh}',
            check_uuid=False,
            check_csp=True,
            check_bottom_nav=is_mobile,
        )
        try:
            assert_clean_page_health(page_u, f'user sweep {vw}x{vh}')
        except Exception as exc:
            sweep_failures.append(f'user sweep {vw}x{vh} health: {exc}')
        ctx_u.close()

        ctx_adm, page_adm = make_ctx(
            browser,
            cfg['tokenAdmin'],
            vw,
            vh,
            expected_http_4xx=('/api/proxy/governance/release/check',),
        )
        for route_path in admin_routes:
            try_audit(
                page_adm,
                route_path,
                f'{route_path} {vw}x{vh}',
                check_uuid=True,
                check_csp=False,
                check_bottom_nav=is_mobile,
            )
        try:
            assert_clean_page_health(page_adm, f'admin sweep {vw}x{vh}')
        except Exception as exc:
            sweep_failures.append(f'admin sweep {vw}x{vh} health: {exc}')
        ctx_adm.close()

        if not sweep_failures:
            print(f'M10 browser E2E PASS {vw}x{vh}')

    assert not sweep_failures, 'Sweep failures:\n' + '\n'.join(sweep_failures)

    browser.close()
