"""
Two-browser Chromium Playwright E2E for Milestone M5 (/articles, /articles/new, /articles/[slug]).
Verifies:
- Unauthenticated redirect: /articles/new -> /login?next=%2Farticles%2Fnew
- Zero raw-UUID <input> controls/placeholders across /articles, /articles/new, /articles/[slug]
- WCAG 2.2 AA split-pane editor on /articles/new:
  - keyboard resize role="separator" (ArrowLeft/ArrowRight updates aria-valuenow)
  - live preview renders Markdown AST (headings, code block, safe links, XSS escaped as text, BIDI stripped)
  - live TOC & reading time update
- Creating series, creating/publishing article in org/space
- Non-member co-author invite shows friendly 403 error; active member co-author invite & accept works
- Series navigation order on /articles/[slug]
- Authenticated member context note submission & author Publish moderation; unauthenticated visitor sees sign-in prompt
- RSS 2.0 & Atom 1.0 feed links return 200 valid XML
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
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: console_errs.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
    page._console_errs = console_errs
    return ctx, page, errors


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])

    # 1. Unauthenticated /articles/new redirect check & /articles browse
    ctx_anon, page_anon, err_anon = make_ctx(browser, None, 1280, 800)
    page_anon.goto(f'{base}/articles/new', wait_until='domcontentloaded')
    expect(page_anon).to_have_url(re.compile(r'/login\?next=%2Farticles%2Fnew'), timeout=15000)

    page_anon.goto(f'{base}/articles', wait_until='domcontentloaded')
    expect(page_anon.get_by_role('heading', name='Articles & craft essays')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_anon, '/articles anon 1280x800')
    assert_no_overflow(page_anon, '/articles anon 1280x800')
    check_a11y(page_anon, '/articles anon 1280x800')

    # 2. Desktop 1280x800: Two isolated authenticated contexts (Author A & Member B)
    ctx_a, page_a, err_a = make_ctx(browser, cfg['tokenA'], 1280, 800)
    ctx_b, page_b, err_b = make_ctx(browser, cfg['tokenB'], 1280, 800)

    page_a.goto(f'{base}/articles', wait_until='domcontentloaded')
    expect(page_a.get_by_role('heading', name='Articles & craft essays')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/articles auth 1280x800')

    # Navigate to /articles/new and wait for hydration + org/space pickers before filling inputs
    page_a.goto(f'{base}/articles/new', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Write an article')).to_be_visible(timeout=15000)
    expect(page_a.locator('#article-org-select option', has_text=cfg['orgName'])).to_be_attached(timeout=10000)
    assert_no_uuid_inputs(page_a, '/articles/new 1280x800')
    assert_no_overflow(page_a, '/articles/new 1280x800')
    check_a11y(page_a, '/articles/new 1280x800')

    # Keyboard resize role="separator"
    separator = page_a.get_by_role('separator', name='Resize editor and preview panes')
    expect(separator).to_be_visible()
    expect(separator).to_have_attribute('aria-valuenow', '50')
    separator.focus()
    separator.press('ArrowLeft')
    expect(separator).to_have_attribute('aria-valuenow', '45')
    separator.press('ArrowRight')
    expect(separator).to_have_attribute('aria-valuenow', '50')
    separator.press('ArrowRight')
    expect(separator).to_have_attribute('aria-valuenow', '55')

    # Live preview AST + XSS escaping + BIDI stripping + TOC + reading time
    editor_input = page_a.locator('#article-markdown-input')
    preview_region = page_a.get_by_role('region', name='Live article preview')
    expect(preview_region).to_be_visible()

    long_words = ' '.join([f'lens{i}' for i in range(300)])
    sample_md = (
        '# Camera\u202E Overview\n\n'
        'Read [Safe Guide](https://example.com/guide) and <script>alert("xss-preview")</script>.\n\n'
        '```js\nconst exposure = 180;\n```\n\n'
        '## Lighting Ratios\n\n'
        + long_words
    )
    editor_input.fill(sample_md)

    expect(preview_region.get_by_text('BIDI stripped', exact=True)).to_be_visible(timeout=5000)
    expect(preview_region.get_by_role('heading', name='Camera Overview')).to_be_visible()
    expect(preview_region.get_by_role('heading', name='Lighting Ratios')).to_be_visible()
    expect(preview_region.get_by_text('const exposure = 180;')).to_be_visible()
    safe_link = preview_region.get_by_role('link', name='Safe Guide')
    expect(safe_link).to_have_attribute('href', 'https://example.com/guide')
    expect(safe_link).to_have_attribute('target', '_blank')
    expect(safe_link).to_have_attribute('rel', 'noopener noreferrer')
    # XSS payload escaped as text, zero <script> elements in preview
    expect(preview_region.get_by_text('<script>alert("xss-preview")</script>')).to_be_visible()
    assert page_a.locator('.mf-article-preview-pane script').count() == 0
    # Live TOC & reading time updated (>275 words -> 2 min read)
    live_toc = preview_region.get_by_role('navigation', name='Live table of contents')
    expect(live_toc.get_by_role('link', name='Camera Overview')).to_be_visible()
    expect(live_toc.get_by_role('link', name='Lighting Ratios')).to_be_visible()
    expect(preview_region.get_by_text(re.compile(r'2 min read'))).to_be_visible()

    # Open scope/series/co-author disclosure and create series + Part 2 first (to prove series_position order)
    page_a.get_by_text('Publishing scope, series, co-authors & canonical URL', exact=True).click()
    page_a.get_by_label('Organization', exact=True).select_option(label=cfg['orgName'])
    page_a.get_by_label('Community space', exact=True).select_option(label=cfg['spaceName'])

    page_a.get_by_role('button', name='New series', exact=True).click()
    page_a.get_by_label('New series title', exact=True).fill('Camera Craft Series')
    page_a.get_by_label('Series description', exact=True).fill('Ordered cinematography guide.')
    with page_a.expect_response(lambda r: '/api/proxy/articles/series/upsert' in r.url) as series_res:
        page_a.get_by_role('button', name='Create series', exact=True).click()
    assert series_res.value.status == 201
    expect(page_a.get_by_text('Series "Camera Craft Series" created and selected.')).to_be_visible(timeout=10000)

    # Publish Part 2 first (seriesPosition = 2)
    page_a.get_by_label('Article title', exact=True).fill('Camera Craft Part Two')
    page_a.get_by_label('URL slug', exact=True).fill('camera-craft-part-two')
    page_a.get_by_label('Order in series', exact=True).fill('2')
    editor_input.fill('# Part Two\n\nSecond chapter in the series.')
    with page_a.expect_response(lambda r: '/api/proxy/articles/create' in r.url) as part2_res:
        page_a.get_by_role('button', name='Publish', exact=True).click()
    assert part2_res.value.status == 201
    expect(page_a).to_have_url(re.compile(r'/articles/camera-craft-part-two'), timeout=15000)

    # Now create Part 1 (seriesPosition = 1), test non-member 403 co-author error, then active member invite
    page_a.goto(f'{base}/articles/new', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Write an article')).to_be_visible(timeout=15000)
    expect(page_a.locator('#article-org-select option', has_text=cfg['orgName'])).to_be_attached(timeout=10000)
    page_a.get_by_label('Article title', exact=True).fill('Camera Craft Part One')
    page_a.get_by_label('URL slug', exact=True).fill('camera-craft-part-one')
    page_a.get_by_label('Summary', exact=True).fill('Opening chapter on camera optics.')
    page_a.locator('#article-tag-input').fill('optics')
    page_a.get_by_role('button', name='Add tag', exact=True).click()
    page_a.locator('#article-markdown-input').fill(sample_md)

    page_a.get_by_text('Publishing scope, series, co-authors & canonical URL', exact=True).click()
    page_a.get_by_label('Organization', exact=True).select_option(label=cfg['orgName'])
    page_a.get_by_label('Community space', exact=True).select_option(label=cfg['spaceName'])
    page_a.get_by_label('Series', exact=True).select_option(label='Camera Craft Series')
    page_a.get_by_label('Order in series', exact=True).fill('1')

    # Attempt non-member co-author invite (@m5outsider) -> expect 403 friendly alert
    page_a.get_by_label('Invite co-author by @handle', exact=True).fill(cfg['handleC'])
    outsider_chip = page_a.get_by_role('button', name=re.compile(f"@{cfg['handleC']}"))
    expect(outsider_chip).to_be_visible(timeout=10000)
    outsider_chip.click()
    try:
        with page_a.expect_response(lambda r: '/api/proxy/articles/create' in r.url) as bad_coauthor_res:
            page_a.get_by_role('button', name='Publish', exact=True).click()
    except Exception as exc:
        alerts = page_a.locator('[role="alert"]').all_inner_texts()
        queued = page_a.locator('.mf-chip').all_inner_texts()
        raise AssertionError(
            f'Publish did not fire articles/create: {exc}; url={page_a.url}; alerts={alerts}; chips={queued}; errs={err_a}; console={getattr(page_a, "_console_errs", [])}'
        ) from exc
    assert bad_coauthor_res.value.status == 403
    expect(page_a.locator('[role="alert"]').filter(has_text='403')).to_be_visible(timeout=10000)

    # Remove non-member and invite active org/space member (@m5memberb)
    page_a.get_by_role('button', name=re.compile(f"Remove co-author {cfg['handleC']}")).click()
    member_chip = page_a.get_by_role('button', name=f"@{cfg['handleB']}", exact=True).first
    expect(member_chip).to_be_visible(timeout=10000)
    member_chip.click()

    with page_a.expect_response(lambda r: '/api/proxy/articles/create' in r.url) as part1_res:
        page_a.get_by_role('button', name='Publish', exact=True).click()
    assert part1_res.value.status == 201
    part1_slug = part1_res.value.json()['article']['slug']
    part1_url = f"{base}/articles/{part1_slug}?author={cfg['handleA']}"
    expect(page_a).to_have_url(re.compile(rf'/articles/{re.escape(part1_slug)}'), timeout=15000)

    # Verify Series navigation order on /articles/[slug]: Part 1 precedes Part 2
    series_nav = page_a.get_by_role('region', name='Series navigation')
    expect(series_nav).to_be_visible(timeout=10000)
    series_links = series_nav.locator('a').all_inner_texts()
    assert len(series_links) == 2, f'Expected 2 series links, got {series_links}'
    assert 'Camera Craft Part One' in series_links[0]
    assert 'Camera Craft Part Two' in series_links[1]
    assert_no_uuid_inputs(page_a, '/articles/[slug] 1280x800')
    assert_no_overflow(page_a, '/articles/[slug] 1280x800')
    check_a11y(page_a, '/articles/[slug] 1280x800')

    # Member B visits /articles/[slug], accepts co-author invite, and submits a context note
    page_b.goto(part1_url, wait_until='domcontentloaded')
    expect(page_b.get_by_text('Co-author invitation:')).to_be_visible(timeout=15000)
    with page_b.expect_response(lambda r: '/api/proxy/articles/coauthors/respond' in r.url) as acc_res:
        page_b.get_by_role('button', name='Accept', exact=True).click()
    assert acc_res.value.status == 200
    expect(page_b.get_by_text('Co-author credit accepted.')).to_be_visible(timeout=10000)
    expect(page_b.get_by_text(f"Co-authors: @{cfg['handleB']}")).to_be_visible(timeout=10000)

    note_text = 'Verified focal length specification from camera production sheet.'
    page_b.get_by_label('Note type', exact=True).select_option('SOURCE')
    page_b.get_by_label('Context note', exact=True).fill(note_text)
    with page_b.expect_response(lambda r: '/api/proxy/articles/context-notes/create' in r.url) as cn_res:
        page_b.get_by_role('button', name='Submit context note', exact=True).click()
    assert cn_res.value.status == 201
    expect(page_b.get_by_text(note_text)).to_be_visible(timeout=10000)

    # Unauthenticated visitor sees sign-in prompt on context notes and does NOT see PROPOSED note
    page_anon.goto(part1_url, wait_until='domcontentloaded')
    expect(page_anon.get_by_role('link', name='Sign in to submit context note')).to_be_visible(timeout=15000)
    expect(page_anon.get_by_text(note_text)).to_be_hidden()

    # Author A reloads, sees PROPOSED note, and clicks Publish note
    page_a.reload(wait_until='domcontentloaded')
    expect(page_a.get_by_text(note_text)).to_be_visible(timeout=15000)
    with page_a.expect_response(lambda r: '/api/proxy/articles/context-notes/moderate' in r.url) as mod_res:
        page_a.get_by_role('button', name='Publish note', exact=True).click()
    assert mod_res.value.status == 200
    expect(page_a.get_by_text('Context note published.')).to_be_visible(timeout=10000)

    # Unauthenticated visitor reloads and now sees PUBLISHED context note
    page_anon.reload(wait_until='domcontentloaded')
    expect(page_anon.get_by_text(note_text)).to_be_visible(timeout=15000)

    # Verify RSS 2.0 and Atom 1.0 feed links on /articles return 200 valid XML
    page_anon.goto(f'{base}/articles', wait_until='domcontentloaded')
    rss_href = page_anon.get_by_role('link', name='RSS 2.0').first.get_attribute('href')
    atom_href = page_anon.get_by_role('link', name='Atom 1.0').first.get_attribute('href')
    assert rss_href and '/api/proxy/articles/feed.rss' in rss_href
    assert atom_href and '/api/proxy/articles/feed.atom' in atom_href

    rss_resp = page_anon.request.get(f'{base}{rss_href}')
    assert rss_resp.status == 200
    assert 'application/rss+xml' in rss_resp.headers.get('content-type', '')
    rss_body = rss_resp.text()
    assert '<rss version="2.0"' in rss_body and 'Camera Craft Part One' in rss_body
    assert '&nbsp;' not in rss_body

    atom_resp = page_anon.request.get(f'{base}{atom_href}')
    assert atom_resp.status == 200
    assert 'application/atom+xml' in atom_resp.headers.get('content-type', '')
    atom_body = atom_resp.text()
    assert '<feed xmlns="http://www.w3.org/2005/Atom"' in atom_body and 'Camera Craft Part One' in atom_body
    assert '&nbsp;' not in atom_body

    assert not err_anon, f'Anon pageerrors: {err_anon}'
    assert not err_a, f'Author A pageerrors: {err_a}'
    assert not err_b, f'Member B pageerrors: {err_b}'
    print('M5 browser E2E PASS 1280x800')
    ctx_anon.close()
    ctx_a.close()
    ctx_b.close()

    # 3. Mobile 375x812: zero horizontal overflow, zero UUID inputs, axe-core across /articles, /articles/new, /articles/[slug]
    ctx_m, page_m, err_m = make_ctx(browser, cfg['tokenA'], 375, 812)
    for route in ('/articles', '/articles/new', f"/articles/{part1_slug}?author={cfg['handleA']}"):
        page_m.goto(f'{base}{route}', wait_until='domcontentloaded')
        page_m.wait_for_load_state('networkidle')
        assert_no_uuid_inputs(page_m, f'{route} 375x812')
        assert_no_overflow(page_m, f'{route} 375x812')
        check_a11y(page_m, f'{route} 375x812')
    assert not err_m, f'Mobile pageerrors: {err_m}'
    print('M5 browser E2E PASS 375x812')
    ctx_m.close()

    browser.close()
