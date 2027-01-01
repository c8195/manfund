"""
Two-browser Chromium Playwright E2E for Milestone M3 (/channels & /messages).
Verifies:
- Two isolated browser contexts (User A and User B)
- Zero raw UUID inputs on /channels, /messages, and modals
- Live WebSocket message delivery without page reload
- Live typing indicator ("@m3usera is typing...")
- Burn-on-read: locked card -> Reveal secret -> countdown -> live WS wipe without reload
- Thread reply, bookmark, reaction, and server draft smoke
- Desktop 1280x800 and mobile 375x812 zero horizontal overflow + axe-core (0 critical/serious)
"""
import json
import pathlib
import sys
from urllib.parse import urlsplit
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
        const els = [...document.querySelectorAll('input, textarea, label')];
        return els
            .map(el => ({
                tag: el.tagName,
                text: (el.innerText || el.getAttribute('placeholder') || el.getAttribute('aria-label') || '').trim(),
            }))
            .filter(item => re.test(item.text));
    }""")
    assert not bad, f'Raw UUID input/prompt found on {label}: {bad}'


def assert_no_overflow(page, label):
    overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
    assert not overflow, f'Horizontal overflow on {label}'


def make_ctx(browser, token, width, height):
    ctx = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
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
    page.on('pageerror', lambda e: errors.append(str(e)))
    return ctx, page, errors


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])

    # 1. Desktop 1280x800: Two isolated browser contexts (User A & User B)
    ctx_a, page_a, err_a = make_ctx(browser, cfg['tokenA'], 1280, 800)
    ctx_b, page_b, err_b = make_ctx(browser, cfg['tokenB'], 1280, 800)

    page_a.goto(f'{base}/channels', wait_until='domcontentloaded')
    page_b.goto(f'{base}/channels', wait_until='domcontentloaded')
    expect(page_a.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
    expect(page_b.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)

    assert_no_uuid_inputs(page_a, '/channels 1280x800')
    assert_no_overflow(page_a, '/channels 1280x800')
    check_a11y(page_a, '/channels 1280x800')

    # User A creates public channel "Stage Live"
    page_a.get_by_role('button', name='Channel', exact=True).click()
    assert_no_uuid_inputs(page_a, 'Create Channel dialog')
    page_a.get_by_label('Display name', exact=True).fill('Stage Live')
    with page_a.expect_response(lambda r: '/api/proxy/community/channels/create' in r.url) as ch_res:
        page_a.get_by_role('button', name='Create channel', exact=True).click()
    assert ch_res.value.status == 201
    expect(page_a.get_by_role('heading', name='# Stage Live')).to_be_visible()

    # User A sends initial message
    composer_a = page_a.get_by_label('Message Stage Live', exact=True)
    composer_a.fill('Initial hello from A')
    page_a.get_by_role('button', name='Send', exact=True).click()
    expect(page_a.get_by_text('Initial hello from A')).to_be_visible()

    # User B selects Stage Live (via live WS channel.created or sidebar refresh) and joins
    sidebar_b = page_b.locator('aside[aria-label="Channels and direct messages"]')
    expect(sidebar_b.get_by_role('button', name='Stage Live')).to_be_visible(timeout=10000)
    sidebar_b.get_by_role('button', name='Stage Live').click()
    with page_b.expect_response(lambda r: '/api/proxy/community/channels/members/invite' in r.url) as join_res:
        page_b.get_by_role('button', name='Join #stage-live', exact=True).click()
    assert join_res.value.status == 200
    expect(page_b.get_by_text('Initial hello from A')).to_be_visible(timeout=10000)

    # Live chat delivery without reload
    composer_a.fill('Live WS message 2026')
    page_a.get_by_role('button', name='Send', exact=True).click()
    expect(page_b.get_by_text('Live WS message 2026')).to_be_visible(timeout=10000)

    # Live typing indicator ("@m3usera is typing...")
    page_a.wait_for_timeout(1650)
    composer_a.click()
    composer_a.press_sequentially('Drafting live update...', delay=25)
    expect(page_b.locator('.mf-typing-bar')).to_contain_text(f"@{cfg['handleA']} is typing", timeout=8000)

    # Clear typing draft cleanly and send Burn-on-Read post (2s TTL)
    composer_a.fill('')
    page_a.get_by_role('button', name='Burn on Read', exact=True).click()
    page_a.get_by_label('Burn countdown seconds', exact=True).select_option('2')
    composer_a.fill('TOP_SECRET_M3_BURN')
    page_a.get_by_role('button', name='Send', exact=True).click()

    # User B sees locked card WITHOUT plaintext
    expect(page_b.get_by_text('Burn on read · 2s countdown')).to_be_visible(timeout=10000)
    assert 'TOP_SECRET_M3_BURN' not in page_b.inner_text('body')

    # User B clicks Reveal secret -> sees secret + countdown -> live WS wipe replaces with [BURNED] without reload!
    page_b.get_by_role('button', name='Reveal secret', exact=True).click()
    expect(page_b.get_by_text('TOP_SECRET_M3_BURN')).to_be_visible(timeout=5000)
    expect(page_b.get_by_text('Wiping in', exact=False)).to_be_visible(timeout=5000)
    expect(page_b.get_by_text('[BURNED] — Message wiped').first).to_be_visible(timeout=10000)
    assert 'TOP_SECRET_M3_BURN' not in page_b.inner_text('body')

    # Thread reply smoke
    msg_a = page_a.locator('article.mf-chat-msg', has_text='Live WS message 2026')
    msg_a.get_by_role('button', name='Reply').click()
    page_a.get_by_label('Reply in thread', exact=True).fill('Thread reply from A')
    page_a.locator('aside[aria-label="Channel inspector"] form button[type="submit"]').click()
    expect(page_a.locator('aside[aria-label="Channel inspector"]').get_by_text('Thread reply from A')).to_be_visible(timeout=10000)

    # Bookmark smoke
    page_a.get_by_role('button', name='+ Bookmark', exact=True).click()
    page_a.get_by_label('Bookmark title', exact=True).fill('Call Sheet')
    page_a.get_by_label('Bookmark HTTPS URL', exact=True).fill('https://example.invalid/call-sheet')
    page_a.locator('.mf-chat-bookmarks').get_by_role('button', name='Save', exact=True).click()
    expect(page_a.locator('.mf-chat-bookmarks').get_by_role('link', name='Call Sheet')).to_be_visible(timeout=10000)

    # Reaction smoke on User B
    msg_b = page_b.locator('article.mf-chat-msg', has_text='Live WS message 2026')
    msg_b.get_by_role('button', name='React', exact=True).click()
    msg_b.get_by_role('button', name='👍 :thumbsup:').click()
    expect(msg_b.get_by_role('button', name='Reaction thumbsup, 1')).to_be_visible(timeout=10000)

    # Draft persistence smoke across reload
    composer_a.fill('Saved draft across reload')
    expect(page_a.get_by_text('Draft saved', exact=True)).to_be_visible(timeout=5000)
    page_a.reload(wait_until='domcontentloaded')
    expect(page_a.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
    page_a.locator('aside[aria-label="Channels and direct messages"]').get_by_role('button', name='Stage Live').click()
    expect(page_a.get_by_label('Message Stage Live', exact=True)).to_have_value('Saved draft across reload', timeout=10000)
    page_a.get_by_label('Message Stage Live', exact=True).fill('')
    page_a.wait_for_timeout(850)

    # /messages (Direct Messages via handle lookup, zero raw UUID inputs)
    page_a.goto(f'{base}/messages', wait_until='domcontentloaded')
    expect(page_a.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
    assert_no_uuid_inputs(page_a, '/messages 1280x800')
    assert_no_overflow(page_a, '/messages 1280x800')
    check_a11y(page_a, '/messages 1280x800')

    page_a.get_by_role('button', name='New DM', exact=True).click()
    assert_no_uuid_inputs(page_a, 'New DM modal')
    page_a.get_by_label('Find collaborators by @handle or name', exact=True).fill(cfg['handleB'])
    page_a.get_by_role('button', name=f"@{cfg['handleB']}").click()
    with page_a.expect_response(lambda r: '/api/proxy/community/channels/dm' in r.url) as dm_res:
        page_a.get_by_role('button', name='Open Direct Message', exact=True).click()
    assert dm_res.value.status == 200

    dm_composer_a = page_a.get_by_label(f"Message @{cfg['handleB']}", exact=True)
    dm_composer_a.fill('Private DM ping from A')
    page_a.get_by_role('button', name='Send', exact=True).click()
    expect(page_a.get_by_text('Private DM ping from A')).to_be_visible(timeout=10000)

    page_b.goto(f'{base}/messages', wait_until='domcontentloaded')
    expect(page_b.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
    expect(page_b.get_by_text('Private DM ping from A')).to_be_visible(timeout=10000)

    assert not err_a, f'User A pageerrors: {err_a}'
    assert not err_b, f'User B pageerrors: {err_b}'
    print('M3 browser E2E PASS 1280x800')
    ctx_a.close()
    ctx_b.close()

    # 2. Mobile 375x812: zero horizontal overflow, pane switcher, axe-core
    ctx_m, page_m, err_m = make_ctx(browser, cfg['tokenA'], 375, 812)
    for route in ('/channels', '/messages'):
        page_m.goto(f'{base}{route}', wait_until='domcontentloaded')
        expect(page_m.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
        assert_no_uuid_inputs(page_m, f'{route} 375x812')
        assert_no_overflow(page_m, f'{route} 375x812')
        check_a11y(page_m, f'{route} 375x812')
        page_m.get_by_role('tab', name='Inspector').click()
        assert_no_overflow(page_m, f'{route} inspector 375x812')
        page_m.get_by_role('tab', name='Chat').click()
    assert not err_m, f'Mobile pageerrors: {err_m}'
    print('M3 browser E2E PASS 375x812')
    ctx_m.close()

    browser.close()
