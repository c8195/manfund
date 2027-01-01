"""
Two-browser Chromium Playwright E2E for Milestone M6:
(/discover, /starter-packs/[slug], /collections/[id], /l/[slug], /embed/post/[id], /oembed, .well-known/*, OG PNG).
"""
import json
import pathlib
import re
import sys
from urllib.parse import quote, urlsplit
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
base = cfg['base'].rstrip('/')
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


def make_ctx(browser, token, width, height):
    ctx = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
    if token:
        ctx.add_cookies([{'name': 'mf_session', 'value': token, 'url': base, 'httpOnly': True, 'sameSite': 'Lax'}])

    def allow_loopback(route):
        u = route.request.url
        if u.startswith(base + '/') or u.startswith(rt_http + '/') or u.startswith(rt_ws + '/'):
            route.continue_()
        else:
            route.abort()

    ctx.route('**/*', allow_loopback)
    page = ctx.new_page()
    page.set_default_timeout(15000)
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
            else None
        ),
    )
    page.on(
        'response',
        lambda r: (
            unexpected_http.append(f'{r.status} {r.url}')
            if r.status >= 400
            and '/api/proxy/discovery/safelink/rules' not in r.url
            and '/api/proxy/auth/me' not in r.url
            else None
        ),
    )
    page._console_errs = console_errs
    page._unexpected_http = unexpected_http
    return ctx, page, errors


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])

    # ── 1. Unauthenticated context: .well-known, /oembed, /embed/post/[id], /l/[slug] ──
    ctx_anon, page_anon, err_anon = make_ctx(browser, None, 1280, 800)

    aasa_resp = page_anon.request.get(f'{base}/.well-known/apple-app-site-association')
    assert aasa_resp.status == 200
    assert 'application/json' in aasa_resp.headers.get('content-type', '')
    aasa_json = aasa_resp.json()
    assert aasa_json['applinks']['details'][0]['paths']

    asset_resp = page_anon.request.get(f'{base}/.well-known/assetlinks.json')
    assert asset_resp.status == 200
    assert 'application/json' in asset_resp.headers.get('content-type', '')
    assert asset_resp.json()[0]['target']['package_name'] == 'app.manfund.synthetic'

    did_resp = page_anon.request.get(f'{base}/.well-known/atproto-did')
    assert did_resp.status == 200
    assert 'text/plain' in did_resp.headers.get('content-type', '')
    assert did_resp.text().strip() == 'did:web:manfund.synthetic.invalid'

    oembed_resp = page_anon.request.get(f"{base}/oembed?url={quote(base + '/post/' + cfg['postAId'], safe='')}")
    assert oembed_resp.status == 200
    oembed_json = oembed_resp.json()
    assert oembed_json['type'] == 'rich'
    assert '<iframe' in oembed_json['html'] and f"/embed/post/{cfg['postAId']}" in oembed_json['html']

    embed_resp = page_anon.goto(f"{base}/embed/post/{cfg['postAId']}", wait_until='networkidle')
    assert embed_resp is not None and embed_resp.status == 200
    embed_csp = embed_resp.headers.get('content-security-policy', '')
    embed_xfo = embed_resp.headers.get('x-frame-options', '')
    assert "frame-ancestors 'self'" in embed_csp, f'Missing frame-ancestors self in {embed_csp}'
    assert embed_xfo.upper() == 'SAMEORIGIN', f'Expected SAMEORIGIN XFO, got {embed_xfo}'
    expect(page_anon.get_by_text('Foley Sound Stage Recording')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_anon, '/embed/post/[id] 1280x800')
    assert_no_overflow(page_anon, '/embed/post/[id] 1280x800')
    check_a11y(page_anon, '/embed/post/[id] 1280x800')

    # SafeLink interstitials: WARN, BLOCK, SAFE (Cache-Control: no-store, no auto-redirect)
    warn_resp = page_anon.goto(f"{base}/l/{cfg['warnSlug']}", wait_until='networkidle')
    assert warn_resp is not None and warn_resp.status == 200
    assert 'no-store' in warn_resp.headers.get('cache-control', '').lower()
    assert page_anon.url.endswith(f"/l/{cfg['warnSlug']}"), 'WARN interstitial must not auto-redirect'
    expect(page_anon.get_by_role('heading', name='Check this external link carefully')).to_be_visible()
    expect(page_anon.get_by_role('link', name='Proceed anyway')).to_have_attribute(
        'href', 'https://caution.example.invalid/review'
    )
    assert_no_overflow(page_anon, '/l/[warn] 1280x800')
    check_a11y(page_anon, '/l/[warn] 1280x800')

    block_resp = page_anon.goto(f"{base}/l/{cfg['blockSlug']}", wait_until='networkidle')
    assert block_resp is not None and block_resp.status == 200
    assert 'no-store' in block_resp.headers.get('cache-control', '').lower()
    expect(page_anon.get_by_role('heading', name='Destination blocked by SafeLink')).to_be_visible()
    assert page_anon.get_by_role('link', name='Proceed anyway').count() == 0
    assert page_anon.get_by_role('link', name='Continue to destination').count() == 0
    check_a11y(page_anon, '/l/[block] 1280x800')

    safe_resp = page_anon.goto(f"{base}/l/{cfg['safeSlug']}", wait_until='networkidle')
    assert safe_resp is not None and safe_resp.status == 200
    assert 'no-store' in safe_resp.headers.get('cache-control', '').lower()
    assert page_anon.url.endswith(f"/l/{cfg['safeSlug']}"), 'SAFE interstitial must not auto-redirect'
    expect(page_anon.get_by_role('heading', name='Leaving MAN-FUND')).to_be_visible()
    expect(page_anon.get_by_role('link', name='Continue to destination')).to_have_attribute(
        'href', 'https://manfund.example/docs/lens'
    )

    # ── 2. Authenticated Two-Browser Contexts (User A & User B) at 1280x800 ──
    ctx_a, page_a, err_a = make_ctx(browser, cfg['tokenA'], 1280, 800)
    ctx_b, page_b, err_b = make_ctx(browser, cfg['tokenB'], 1280, 800)

    # User A opens /discover (Tab 1: Search & Trends)
    page_a.goto(f'{base}/discover', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Discover creators & curated work')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/discover tab=search 1280x800')
    assert_no_overflow(page_a, '/discover tab=search 1280x800')
    check_a11y(page_a, '/discover tab=search 1280x800')

    # Search with operators: from:, tag:, has:media, lang:
    search_input = page_a.locator('#discover-search-input')
    search_input.fill(f"from:{cfg['handleA']} tag:soundcraft has:media lang:te")
    with page_a.expect_response(lambda r: '/api/proxy/discovery/search' in r.url and r.status == 200):
        page_a.get_by_role('button', name='Search', exact=True).click()
    expect(page_a.get_by_text('Foley Sound Stage Recording')).to_be_visible(timeout=10000)

    # Search with since:/until:
    search_input.fill('since:2026-01-01 until:2026-01-31')
    with page_a.expect_response(lambda r: '/api/proxy/discovery/search' in r.url and r.status == 200):
        page_a.get_by_role('button', name='Search', exact=True).click()
    expect(page_a.get_by_text('January Archive Log')).to_be_visible(timeout=10000)

    # Click trending tag pill #m6trend
    trend_btn = page_a.locator('aside[aria-label="Trending hashtags"] button', has_text='#m6trend').first
    expect(trend_btn).to_be_visible(timeout=10000)
    with page_a.expect_response(lambda r: '/api/proxy/discovery/search' in r.url and r.status == 200):
        trend_btn.click()
    expect(search_input).to_have_value('tag:m6trend')
    expect(page_a.get_by_text('Foley Sound Stage Recording')).to_be_visible(timeout=10000)

    # Tab 2: Starter Packs (create pack via @handle lookup, zero raw UUIDs)
    page_a.get_by_role('tab', name='Starter Packs').click()
    expect(page_a.get_by_role('heading', name='Create starter pack')).to_be_visible(timeout=10000)
    assert_no_uuid_inputs(page_a, '/discover tab=packs 1280x800')
    assert_no_overflow(page_a, '/discover tab=packs 1280x800')
    check_a11y(page_a, '/discover tab=packs 1280x800')

    page_a.locator('#pack-create-title').fill('M6 Browser Pack')
    page_a.locator('#pack-create-slug').fill('m6-browser-pack')
    page_a.locator('#pack-create-desc').fill('Curated sound & camera crew.')
    for member_handle in (cfg['handleB'], cfg['handleC']):
        with page_a.expect_response(lambda r: '/api/proxy/superset/accounts/lookup' in r.url and r.status == 200):
            page_a.locator('#pack-member-lookup').fill(member_handle)
        member_opt = page_a.locator('aside[aria-label="Create starter pack"] button', has_text=f'@{member_handle}').first
        expect(member_opt).to_be_visible(timeout=10000)
        member_opt.click()
    with page_a.expect_response(lambda r: '/api/proxy/discovery/starter-packs/upsert' in r.url) as pack_res:
        page_a.get_by_role('button', name='Save starter pack', exact=True).click()
    assert pack_res.value.status == 201
    expect(page_a.get_by_text('Starter pack "M6 Browser Pack" saved.')).to_be_visible(timeout=10000)

    # Tab 3: Collections (create collection with item lookup)
    page_a.get_by_role('tab', name='Collections').click()
    expect(page_a.get_by_role('heading', name='Create collection')).to_be_visible(timeout=10000)
    assert_no_uuid_inputs(page_a, '/discover tab=collections 1280x800')
    assert_no_overflow(page_a, '/discover tab=collections 1280x800')
    check_a11y(page_a, '/discover tab=collections 1280x800')

    page_a.locator('#col-create-title').fill('M6 Browser Collection')
    page_a.locator('#col-create-slug').fill('m6-browser-col')
    page_a.locator('#col-create-visibility').select_option('public')
    page_a.locator('#col-create-desc').fill('Best foley & sound references.')
    page_a.locator('#col-draft-item-query').fill('foley')
    with page_a.expect_response(lambda r: '/api/proxy/discovery/search' in r.url and r.status == 200):
        page_a.get_by_role('button', name='Find items', exact=True).click()
    col_add_btn = page_a.locator('aside[aria-label="Create collection"] button', has_text='Foley Sound Stage Recording').first
    expect(col_add_btn).to_be_visible(timeout=10000)
    col_add_btn.click()
    with page_a.expect_response(lambda r: '/api/proxy/discovery/collections/upsert' in r.url) as col_res:
        page_a.get_by_role('button', name='Save collection', exact=True).click()
    assert col_res.value.status == 201
    expect(page_a.get_by_text('Collection "M6 Browser Collection" saved.')).to_be_visible(timeout=10000)

    # Tab 4: Custom Feeds (create & run)
    page_a.get_by_role('tab', name='Custom Feeds').click()
    expect(page_a.get_by_role('heading', name='Create custom feed')).to_be_visible(timeout=10000)
    assert_no_uuid_inputs(page_a, '/discover tab=feeds 1280x800')
    assert_no_overflow(page_a, '/discover tab=feeds 1280x800')
    check_a11y(page_a, '/discover tab=feeds 1280x800')

    page_a.locator('#feed-cfg-name').fill('M6 Sound Feed')
    page_a.locator('#feed-cfg-slug').fill('m6-sound-feed')
    page_a.locator('#feed-cfg-include-tags').fill('soundcraft')
    with page_a.expect_response(lambda r: '/api/proxy/discovery/feeds/configs/upsert' in r.url) as feed_res:
        page_a.get_by_role('button', name='Save custom feed', exact=True).click()
    assert feed_res.value.status == 201
    expect(page_a.get_by_text('Foley Sound Stage Recording')).to_be_visible(timeout=10000)

    # Tab 5: SafeLink + short link creation + self avatar sensitivity toggle + OG PNG check
    page_a.get_by_role('tab', name='SafeLink').click()
    expect(page_a.get_by_role('heading', name='SafeLink URL checker')).to_be_visible(timeout=10000)
    assert_no_uuid_inputs(page_a, '/discover tab=safelink 1280x800')
    assert_no_overflow(page_a, '/discover tab=safelink 1280x800')
    check_a11y(page_a, '/discover tab=safelink 1280x800')

    page_a.locator('#safelink-check-url').fill('http://127.0.0.1/secret')
    with page_a.expect_response(lambda r: '/api/proxy/discovery/safelink/check' in r.url and r.status == 200):
        page_a.get_by_role('button', name='Check URL safety', exact=True).click()
    expect(page_a.get_by_text('Verdict: BLOCKED')).to_be_visible(timeout=10000)

    page_a.locator('#shortlink-target-url').fill('https://manfund.example/ui-guide')
    page_a.locator('#shortlink-slug').fill('m6uilink')
    with page_a.expect_response(lambda r: '/api/proxy/discovery/links/create' in r.url) as link_res:
        page_a.get_by_role('button', name='Create short link', exact=True).click()
    assert link_res.value.status == 201
    expect(page_a.get_by_text('Short link created: /l/m6uilink')).to_be_visible(timeout=10000)

    with page_a.expect_response(lambda r: '/api/proxy/discovery/og-card/self-sensitivity' in r.url and r.status == 200):
        page_a.locator('#og-self-sensitive-toggle').click()
    expect(page_a.get_by_text('Your avatar is now hidden on generated OpenGraph PNG cards.')).to_be_visible(timeout=10000)

    og_resp = page_a.request.get(f'{base}/api/proxy/discovery/og-card?kind=starter_pack&slug=m6-browser-pack')
    assert og_resp.status == 200
    assert og_resp.headers.get('content-type', '').startswith('image/png')
    assert int(og_resp.headers.get('x-mf-hidden-avatars', '0')) >= 1
    og_bytes = og_resp.body()
    assert og_bytes[:8] == b'\x89PNG\r\n\x1a\n', 'OG card proxy must return intact PNG bytes'

    # ── 3. User B on /starter-packs/m6-browser-pack: SSR og:image, QR SVG, atomic Follow all + reload ──
    pack_ssr = page_b.request.get(f'{base}/starter-packs/m6-browser-pack')
    assert pack_ssr.status == 200
    assert '/api/proxy/discovery/og-card?kind=starter_pack&amp;slug=m6-browser-pack' in pack_ssr.text() or '/api/proxy/discovery/og-card?kind=starter_pack&slug=m6-browser-pack' in pack_ssr.text()

    page_b.goto(f'{base}/starter-packs/m6-browser-pack', wait_until='networkidle')
    expect(page_b.get_by_role('heading', name='M6 Browser Pack')).to_be_visible(timeout=15000)
    qr_svg = page_b.locator('svg[role="img"]')
    expect(qr_svg).to_be_visible(timeout=10000)
    assert qr_svg.locator('rect').count() > 10
    assert_no_uuid_inputs(page_b, '/starter-packs/[slug] 1280x800')
    assert_no_overflow(page_b, '/starter-packs/[slug] 1280x800')
    check_a11y(page_b, '/starter-packs/[slug] 1280x800')

    with page_b.expect_response(lambda r: '/api/proxy/discovery/starter-packs/bulk-follow' in r.url) as bf_res:
        page_b.get_by_role('button', name='Follow all', exact=True).click()
    assert bf_res.value.status == 200
    expect(page_b.get_by_text('Following', exact=True)).to_be_visible(timeout=10000)

    page_b.reload(wait_until='networkidle')
    expect(page_b.get_by_role('button', name='Follow all (synced)', exact=True)).to_be_visible(timeout=10000)
    expect(page_b.get_by_text('Following', exact=True)).to_be_visible(timeout=10000)

    # ── 4. User A on /collections/m6-browser-col: owner item picker without raw UUIDs ──
    page_a.goto(f'{base}/collections/m6-browser-col', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='M6 Browser Collection')).to_be_visible(timeout=15000)
    expect(page_a.get_by_text('Foley Sound Stage Recording')).to_be_visible(timeout=10000)
    assert_no_uuid_inputs(page_a, '/collections/[id] 1280x800')
    assert_no_overflow(page_a, '/collections/[id] 1280x800')
    check_a11y(page_a, '/collections/[id] 1280x800')

    page_a.locator('#collection-picker-type').select_option('article')
    page_a.locator('#collection-picker-query').fill('Sound Essay')
    with page_a.expect_response(lambda r: '/api/proxy/discovery/search' in r.url and r.status == 200):
        page_a.get_by_role('button', name='Find items', exact=True).click()
    add_art_btn = page_a.locator('section[aria-label="Manage collection items"] button', has_text='Add').first
    expect(add_art_btn).to_be_visible(timeout=10000)
    with page_a.expect_response(lambda r: '/api/proxy/discovery/collections/items' in r.url) as add_item_res:
        add_art_btn.click()
    assert add_item_res.value.status == 200
    expect(page_a.get_by_role('link', name='M6 Browser Sound Essay')).to_be_visible(timeout=10000)

    assert not err_anon, f'Anon pageerrors: {err_anon}'
    assert not err_a, f'User A pageerrors: {err_a}'
    assert not err_b, f'User B pageerrors: {err_b}'
    assert not page_anon._console_errs, f'Anon console errors: {page_anon._console_errs}'
    assert not page_a._console_errs, f'User A console errors: {page_a._console_errs}'
    assert not page_b._console_errs, f'User B console errors: {page_b._console_errs}'
    assert not page_anon._unexpected_http, f'Anon unexpected HTTP >=400: {page_anon._unexpected_http}'
    assert not page_a._unexpected_http, f'User A unexpected HTTP >=400: {page_a._unexpected_http}'
    assert not page_b._unexpected_http, f'User B unexpected HTTP >=400: {page_b._unexpected_http}'
    print('M6 browser E2E PASS 1280x800')

    ctx_anon.close()
    ctx_a.close()
    ctx_b.close()

    # ── 5. Mobile 375x812: zero horizontal overflow, zero UUID inputs, axe-core across M6 routes ──
    ctx_m, page_m, err_m = make_ctx(browser, cfg['tokenA'], 375, 812)
    for route in (
        '/discover',
        '/starter-packs/m6-browser-pack',
        '/collections/m6-browser-col',
        f"/l/{cfg['warnSlug']}",
        f"/embed/post/{cfg['postAId']}",
    ):
        page_m.goto(f'{base}{route}', wait_until='networkidle')
        assert_no_uuid_inputs(page_m, f'{route} 375x812')
        assert_no_overflow(page_m, f'{route} 375x812')
        check_a11y(page_m, f'{route} 375x812')
    assert not err_m, f'Mobile pageerrors: {err_m}'
    assert not page_m._console_errs, f'Mobile console errors: {page_m._console_errs}'
    assert not page_m._unexpected_http, f'Mobile unexpected HTTP >=400: {page_m._unexpected_http}'
    print('M6 browser E2E PASS 375x812')
    ctx_m.close()

    browser.close()
