"""
Two-browser Chromium Playwright E2E for Milestone M4 (/community, /post/[id], /bookmarks).
Verifies:
- Two isolated browser contexts (User A and User B)
- Zero raw UUID inputs/prompts on /community, /post/[id], and /bookmarks
- User A creates a 3-post thread + poll + threadgate (NONE) -> User B visits /post/[id] and gets 403 on disallowed reply
- User A creates a quote-enabled post -> User B quotes it -> both see quote embed live -> User A clicks Detach quote -> User B's open browser hides quoted embed live without reload
- User B votes poll, bookmarks post, and visits /bookmarks
- Desktop 1280x800 and mobile 375x812 zero horizontal overflow + axe-core (0 critical/serious)
"""
import json
import pathlib
import re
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

    page_a.goto(f'{base}/community', wait_until='domcontentloaded')
    page_b.goto(f'{base}/community', wait_until='domcontentloaded')
    expect(page_a.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
    expect(page_b.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)

    assert_no_uuid_inputs(page_a, '/community 1280x800')
    assert_no_overflow(page_a, '/community 1280x800')
    check_a11y(page_a, '/community 1280x800')

    # Flow A: User A creates a 3-post thread + inline poll + threadgate (NONE)
    composer = page_a.locator('form').filter(has=page_a.get_by_role('button', name=re.compile(r'^Publish', re.I))).first

    add_part_btn = composer.get_by_role('button', name='Add post to thread', exact=True)
    add_part_btn.click()
    add_part_btn.click()

    textareas = composer.locator('textarea')
    expect(textareas).to_have_count(3)
    textareas.nth(0).fill('M4 Thread Part 1: Camera test #IndieFilm')
    textareas.nth(1).fill('M4 Thread Part 2: Lens notes')
    textareas.nth(2).fill('M4 Thread Part 3: Wrap schedule')

    # Add inline poll to post 1
    composer.get_by_role('button', name='Add poll', exact=True).first.click()
    composer.get_by_label('Poll question', exact=True).fill('Preferred lens package for night exterior?')
    composer.get_by_placeholder('Option 1', exact=True).fill('Anamorphic')
    composer.get_by_placeholder('Option 2', exact=True).fill('Spherical')

    # Open Threadgate disclosure and set Who can reply = NONE
    composer.get_by_text('Threadgate, visibility & content warning settings', exact=True).click()
    composer.get_by_label('Who can reply', exact=True).select_option('NONE')

    with page_a.expect_response(lambda r: '/api/proxy/community/feed/posts/create' in r.url and r.request.method == 'POST') as thread_res:
        composer.get_by_role('button', name='Publish 3-post thread', exact=True).click()
    assert thread_res.value.status == 201, f'Expected 201 thread create, got {thread_res.value.status}'
    thread_json = thread_res.value.json()
    thread_root_id = thread_json['post']['id']
    assert len(thread_json.get('posts', [])) == 3

    expect(page_a.get_by_text('M4 Thread Part 1: Camera test #IndieFilm')).to_be_visible(timeout=10000)

    # Flow B: User B visits /post/[id], verifies 3-post thread + poll, and receives 403 on disallowed reply
    page_b.goto(f'{base}/post/{thread_root_id}', wait_until='domcontentloaded')
    expect(page_b.get_by_text('M4 Thread Part 1: Camera test #IndieFilm')).to_be_visible(timeout=15000)
    expect(page_b.get_by_text('M4 Thread Part 2: Lens notes')).to_be_visible(timeout=10000)
    expect(page_b.get_by_text('M4 Thread Part 3: Wrap schedule')).to_be_visible(timeout=10000)
    expect(page_b.get_by_text('Preferred lens package for night exterior?')).to_be_visible(timeout=10000)

    assert_no_uuid_inputs(page_b, '/post/[id] 1280x800')
    assert_no_overflow(page_b, '/post/[id] 1280x800')
    check_a11y(page_b, '/post/[id] 1280x800')

    # User B votes on the poll & bookmarks the thread root
    with page_b.expect_response(lambda r: '/api/proxy/community/feed/polls/vote' in r.url) as vote_res:
        page_b.get_by_role('radio', name=re.compile(r'Anamorphic', re.I)).first.click()
    assert vote_res.value.status == 200
    expect(page_b.get_by_text(re.compile(r'1 vote', re.I))).to_be_visible(timeout=10000)

    with page_b.expect_response(lambda r: '/api/proxy/community/feed/bookmarks/toggle' in r.url) as bm_res:
        page_b.get_by_role('button', name=re.compile(r'^(Save|Bookmark)', re.I)).first.click()
    assert bm_res.value.status == 200

    # User B attempts a disallowed reply on the NONE-gated thread -> 403 + friendly error banner
    reply_box = page_b.get_by_label('Message', exact=True).first
    reply_box.fill('Disallowed reply from User B')
    with page_b.expect_response(lambda r: '/api/proxy/community/feed/posts/create' in r.url and r.request.method == 'POST') as deny_res:
        page_b.get_by_role('button', name='Post reply', exact=True).click()
    assert deny_res.value.status == 403
    expect(page_b.locator('[role="alert"]').last).to_be_visible(timeout=10000)

    # Flow C: User B visits /bookmarks and verifies saved post renders cleanly
    page_b.goto(f'{base}/bookmarks', wait_until='domcontentloaded')
    expect(page_b.get_by_text('M4 Thread Part 1: Camera test #IndieFilm')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_b, '/bookmarks 1280x800')
    assert_no_overflow(page_b, '/bookmarks 1280x800')
    check_a11y(page_b, '/bookmarks 1280x800')

    # Flow D: Quote post + live Detach quote without reload
    page_b.goto(f'{base}/community', wait_until='domcontentloaded')
    expect(page_b.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)

    # User A creates a quote-allowed post
    page_a.goto(f'{base}/community', wait_until='domcontentloaded')
    expect(page_a.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
    composer_a = page_a.locator('form').filter(has=page_a.get_by_role('button', name='Publish', exact=True)).first
    composer_a.locator('textarea').first.fill('Quoteable call-sheet note from Alpha')
    with page_a.expect_response(lambda r: '/api/proxy/community/feed/posts/create' in r.url and r.request.method == 'POST') as q_target_res:
        composer_a.get_by_role('button', name='Publish', exact=True).click()
    assert q_target_res.value.status == 201
    quoted_post_id = q_target_res.value.json()['post']['id']

    # User B sees the post live via WS and clicks Quote
    target_card_b = page_b.locator('article').filter(has_text='Quoteable call-sheet note from Alpha').first
    expect(target_card_b).to_be_visible(timeout=10000)
    target_card_b.get_by_role('button', name=re.compile(r'^Quote post', re.I)).click()

    quote_dialog = page_b.get_by_role('dialog', name='Quote post')
    quote_dialog.locator('textarea').first.fill('Bravo quoting Alpha live on feed')
    with page_b.expect_response(lambda r: '/api/proxy/community/feed/posts/create' in r.url and r.request.method == 'POST') as quote_res:
        quote_dialog.get_by_role('button', name='Publish quote', exact=True).click()
    assert quote_res.value.status == 201

    # Both User A and User B see the quoting post and its embedded quote live
    quote_card_a = page_a.locator('article').filter(has_text='Bravo quoting Alpha live on feed').first
    quote_card_b = page_b.locator('article').filter(has_text='Bravo quoting Alpha live on feed').first
    expect(quote_card_a).to_be_visible(timeout=10000)
    expect(quote_card_b).to_be_visible(timeout=10000)
    expect(quote_card_a.get_by_test_id('quoted-embed')).to_contain_text('Quoteable call-sheet note from Alpha', timeout=10000)
    expect(quote_card_b.get_by_test_id('quoted-embed')).to_contain_text('Quoteable call-sheet note from Alpha', timeout=10000)

    # User A opens /post/[quoted_post_id] and clicks Detach quote -> User B's open /community browser hides the quoted embed LIVE without reload!
    page_a.goto(f'{base}/post/{quoted_post_id}', wait_until='domcontentloaded')
    quotes_section = page_a.locator('section[aria-label="Quotes referencing this post"]')
    expect(quotes_section).to_be_visible(timeout=10000)
    with page_a.expect_response(lambda r: '/api/proxy/community/feed/quotes/detach' in r.url) as detach_res:
        quotes_section.get_by_role('button', name='Detach quote', exact=True).first.click()
    assert detach_res.value.status == 200

    expect(quote_card_b.get_by_test_id('quoted-embed')).to_be_hidden(timeout=10000)
    expect(quote_card_b.get_by_test_id('quote-detached-notice')).to_be_visible(timeout=10000)

    assert not err_a, f'User A pageerrors: {err_a}'
    assert not err_b, f'User B pageerrors: {err_b}'
    print('M4 browser E2E PASS 1280x800')
    ctx_a.close()
    ctx_b.close()

    # 2. Mobile 375x812: zero horizontal overflow, zero UUID inputs, axe-core
    ctx_m, page_m, err_m = make_ctx(browser, cfg['tokenB'], 375, 812)
    for route in ('/community', '/bookmarks', f'/post/{thread_root_id}'):
        page_m.goto(f'{base}{route}', wait_until='domcontentloaded')
        expect(page_m.get_by_text('Realtime: connected', exact=True)).to_be_visible(timeout=20000)
        assert_no_uuid_inputs(page_m, f'{route} 375x812')
        assert_no_overflow(page_m, f'{route} 375x812')
        check_a11y(page_m, f'{route} 375x812')
    assert not err_m, f'Mobile pageerrors: {err_m}'
    print('M4 browser E2E PASS 375x812')
    ctx_m.close()

    browser.close()
