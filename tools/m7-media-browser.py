"""
Two-browser Chromium Playwright E2E for Milestone M7:
(/media chunked upload + Pause/Resume + ALT/focal picker + BlurHash + FlateDecode PDF + EICAR/HEIC/SHA-256 errors,
 /community attachment rendering, /articles/new cover media attachment).
"""
import base64
import json
import pathlib
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit
import sys
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
base = cfg['base'].rstrip('/')
rt_http = cfg['rtHttp'].rstrip('/')
rt_ws = cfg['rtWs'].rstrip('/')
assert urlsplit(base).hostname == '127.0.0.1'

root = pathlib.Path(__file__).resolve().parent.parent
axe_source = (root / 'node_modules' / 'axe-core' / 'axe.min.js').read_text(encoding='utf-8')

PNG_BYTES = base64.b64decode(cfg['pngBase64'])
PDF_BYTES = base64.b64decode(cfg['pdfBase64'])

# Construct EICAR bytes strictly in memory from split base64 segments (never stored verbatim on disk).
EICAR_PARTS = [
    'WDVPIVAlQEFQWzRc',
    'UFpYNTQoUF4pN0ND',
    'KTd9JEVJQ0FSLVNU',
    'QU5EQVJELUFOVElW',
    'SVJVUy1URVNULUZJ',
    'TEUhJEgrSCo=',
]
EICAR_BYTES = base64.b64decode(''.join(EICAR_PARTS))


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

    # ── 1. Unauthenticated redirect check (/media -> /login) ──────────────────
    ctx_anon, page_anon, err_anon = make_ctx(browser, None, 1280, 800)
    page_anon.goto(f'{base}/media', wait_until='networkidle')
    page_anon.wait_for_url('**/login**', timeout=15000)
    assert '/login' in page_anon.url, f'Expected /media unauthenticated redirect to /login, got {page_anon.url}'
    assert not err_anon, f'Anon pageerrors: {err_anon}'
    ctx_anon.close()

    # ── 2. Authenticated Contexts (User A & User B at 1280x800) ───────────────
    ctx_a, page_a, err_a = make_ctx(
        browser,
        cfg['tokenA'],
        1280,
        800,
        expected_http_4xx=('/api/proxy/media/uploads/chunk',),
    )
    ctx_b, page_b, err_b = make_ctx(browser, cfg['tokenB'], 1280, 800)

    page_a.goto(f'{base}/media', wait_until='networkidle')
    expect(page_a.get_by_role('heading', name='Media library')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/media 1280x800')
    assert_no_overflow(page_a, '/media 1280x800')
    check_a11y(page_a, '/media 1280x800')

    # 2a. Multi-chunk PNG upload (4 KiB chunks) + interactive FocalPointPicker + Pause & Resume
    uploader = page_a.locator('[data-testid="media-uploader"]')
    uploader.locator('input[type="file"]').set_input_files({
        'name': 'camera-bench-still.png',
        'mimeType': 'image/png',
        'buffer': PNG_BYTES,
    })
    expect(page_a.locator('[data-testid="media-selected-file"]')).to_be_visible(timeout=10000)

    # Set ALT text
    uploader.locator('textarea').fill('Optical bench anamorphic still')

    # Interactive FocalPointPicker: click stage off-center + keyboard ArrowRight/ArrowUp nudge
    stage = uploader.locator('[data-testid="focal-point-stage"]')
    box = stage.bounding_box()
    assert box is not None and box['width'] > 20 and box['height'] > 20
    stage.click(position={'x': box['width'] * 0.75, 'y': box['height'] * 0.25})
    stage.focus()
    page_a.keyboard.press('ArrowRight')
    page_a.keyboard.press('ArrowUp')
    coords_text = uploader.locator('[data-testid="focal-coords"]').inner_text()
    assert coords_text != 'X: +0.00, Y: +0.00', f'Expected focal coords to update, got {coords_text}'

    # Choose 4 KiB chunk size for deterministic multi-chunk Pause/Resume
    uploader.locator('summary', has_text='Chunking & integrity options').click()
    uploader.locator('select').select_option('4096')

    held_routes = []

    def hold_chunk_1(route):
        if 'chunkIndex=1' in route.request.url and not held_routes:
            held_routes.append(route)
            return
        route.continue_()

    page_a.route('**/api/proxy/media/uploads/chunk*', hold_chunk_1)
    uploader.get_by_role('button', name='Upload & scan', exact=True).click()

    for _ in range(200):
        if held_routes:
            break
        page_a.wait_for_timeout(50)
    assert held_routes, 'Expected chunkIndex=1 request to fire'

    uploader.get_by_role('button', name='Pause', exact=True).click()
    held_routes[0].continue_()
    page_a.unroute('**/api/proxy/media/uploads/chunk*')

    resume_btn = uploader.get_by_role('button', name='Resume upload', exact=True)
    expect(resume_btn).to_be_visible(timeout=10000)
    resume_btn.click()

    # Wait for worker + realtime/poll transition to CLEARED with BlurHash canvas & dominant swatch
    png_card = page_a.locator('[data-testid^="media-card-"]', has_text='camera-bench-still.png').first
    expect(png_card).to_be_visible(timeout=15000)
    expect(png_card.get_by_text('CLEARED', exact=True)).to_be_visible(timeout=20000)
    expect(png_card.locator('[data-testid="blurhash-canvas"]')).to_be_visible(timeout=10000)
    dominant = png_card.locator('[data-dominant-color]').first.get_attribute('data-dominant-color')
    assert dominant and dominant.startswith('#') and len(dominant) == 7, f'Invalid dominant color: {dominant}'
    png_img = png_card.locator('img.mf-blurhash-img')
    expect(png_img).to_be_visible(timeout=10000)
    assert png_img.evaluate('el => el.complete && el.naturalWidth > 0'), 'Cleared PNG preview failed to load'
    expect(png_card.get_by_text('160 × 100 px')).to_be_visible()

    # 2b. Compressed FlateDecode PDF upload & extracted text preview
    uploader.locator('input[type="file"]').set_input_files({
        'name': 'stage-two-callsheet.pdf',
        'mimeType': 'application/pdf',
        'buffer': PDF_BYTES,
    })
    expect(page_a.locator('[data-testid="media-selected-file"]')).to_be_visible(timeout=10000)
    uploader.locator('textarea').fill('Stage Two Lighting Call Sheet')
    uploader.get_by_role('button', name='Upload & scan', exact=True).click()

    pdf_card = page_a.locator('[data-testid^="media-card-"]', has_text='stage-two-callsheet.pdf').first
    expect(pdf_card).to_be_visible(timeout=15000)
    expect(pdf_card.get_by_text('CLEARED', exact=True)).to_be_visible(timeout=20000)
    expect(pdf_card.get_by_text('EXTRACTED', exact=True)).to_be_visible(timeout=10000)
    expect(pdf_card.get_by_text('2 page(s)', exact=True)).to_be_visible()
    expect(pdf_card.get_by_text('M7 Call Sheet: Stage Two Lighting')).to_be_visible()

    # 2c. ADR-020 HEIC rejection banner
    uploader.locator('input[type="file"]').set_input_files({
        'name': 'iphone-still.heic',
        'mimeType': 'image/heic',
        'buffer': b'heic-placeholder',
    })
    expect(uploader.get_by_text('HEIC, HEIF, and AVIF formats are disabled (ADR-020)')).to_be_visible(timeout=5000)

    # 2d. Bad chunk SHA-256 rejection banner via tampered query param to real API
    uploader.locator('input[type="file"]').set_input_files({
        'name': 'tampered-sha-check.txt',
        'mimeType': 'text/plain',
        'buffer': b'Plain text checksum verification fixture.',
    })
    expect(page_a.locator('[data-testid="media-selected-file"]')).to_be_visible(timeout=10000)

    def tamper_chunk_sha(route):
        parsed = urlsplit(route.request.url)
        qs = parse_qs(parsed.query)
        qs['chunkSha256'] = ['0' * 64]
        bad_url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urlencode(qs, doseq=True), parsed.fragment))
        route.continue_(url=bad_url)

    page_a.route('**/api/proxy/media/uploads/chunk*', tamper_chunk_sha)
    uploader.get_by_role('button', name='Upload & scan', exact=True).click()
    expect(uploader.get_by_text('Chunk SHA-256 checksum mismatch detected. Retry uploading the chunk.')).to_be_visible(timeout=10000)
    page_a.unroute('**/api/proxy/media/uploads/chunk*')
    uploader.get_by_role('button', name='Abort', exact=True).click()

    # 2e. Dynamic EICAR upload -> QUARANTINED_MALWARE blocked in UI
    uploader.locator('input[type="file"]').set_input_files({
        'name': 'eicar-probe.txt',
        'mimeType': 'text/plain',
        'buffer': EICAR_BYTES,
    })
    expect(page_a.locator('[data-testid="media-selected-file"]')).to_be_visible(timeout=10000)
    uploader.get_by_role('button', name='Upload & scan', exact=True).click()

    eicar_card = page_a.locator('[data-testid^="media-card-"]', has_text='eicar-probe.txt').first
    expect(eicar_card).to_be_visible(timeout=15000)
    expect(eicar_card.get_by_text('QUARANTINED_MALWARE', exact=True)).to_be_visible(timeout=20000)
    expect(eicar_card.get_by_text('Blocked: QUARANTINED_MALWARE', exact=True)).to_be_visible()
    expect(eicar_card.get_by_text('BLOCKED_MALWARE', exact=True)).to_be_visible()
    expect(eicar_card.get_by_role('alert')).to_contain_text('malware detected')

    assert_no_uuid_inputs(page_a, '/media populated 1280x800')
    assert_no_overflow(page_a, '/media populated 1280x800')
    check_a11y(page_a, '/media populated 1280x800')

    # ── 3. User B isolation on /media ─────────────────────────────────────────
    page_b.goto(f'{base}/media', wait_until='networkidle')
    expect(page_b.get_by_role('heading', name='Media library')).to_be_visible(timeout=15000)
    expect(page_b.get_by_text('No media items yet.')).to_be_visible(timeout=10000)
    assert page_b.locator('[data-testid^="media-card-"]').count() == 0

    # ── 4. User A attaches cleared PNG & PDF in /community feed post ──────────
    page_a.goto(f'{base}/community', wait_until='networkidle')
    composer = page_a.locator('[data-testid="feed-composer"]')
    expect(composer).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/community 1280x800')

    composer.locator('textarea').first.fill('M7 showcase post with BlurHash still and extracted PDF call sheet.')
    composer.locator('summary', has_text='Media gallery & link cards').click()

    media_select = composer.locator('select[id^="media-pick-"]')
    expect(media_select).to_be_visible(timeout=10000)
    png_opt_val = media_select.locator('option', has_text='camera-bench-still.png').get_attribute('value')
    pdf_opt_val = media_select.locator('option', has_text='stage-two-callsheet.pdf').get_attribute('value')
    assert png_opt_val and pdf_opt_val

    media_select.select_option(png_opt_val)
    composer.get_by_role('button', name='Attach media', exact=True).click()
    media_select.select_option(pdf_opt_val)
    composer.get_by_role('button', name='Attach media', exact=True).click()

    with page_a.expect_response(lambda r: '/api/proxy/community/feed/posts/create' in r.url and r.status == 201):
        composer.get_by_role('button', name='Publish', exact=True).click()

    post_card = page_a.locator('[data-testid^="feed-post-"]', has_text='M7 showcase post with BlurHash still').first
    expect(post_card).to_be_visible(timeout=15000)
    expect(post_card.locator('[data-testid="blurhash-canvas"]').first).to_be_visible(timeout=10000)
    expect(post_card.get_by_text('ALT', exact=True).first).to_be_visible()
    expect(post_card.get_by_text('Doc extracted', exact=True)).to_be_visible()

    # ── 5. User A attaches cleared PNG as cover on /articles/new ──────────────
    page_a.goto(f'{base}/articles/new', wait_until='networkidle')
    expect(page_a.locator('#article-title')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/articles/new 1280x800')

    page_a.locator('#article-title').fill('M7 Cover Media Essay')
    page_a.locator('#article-summary').fill('Verifying BlurHash focal-point cover attachment.')
    page_a.locator('summary', has_text='Publishing scope, series, co-authors & canonical URL').click()

    cover_select = page_a.locator('#article-cover-media-select')
    expect(cover_select).to_be_visible(timeout=10000)
    cover_val = cover_select.locator('option', has_text='camera-bench-still.png').get_attribute('value')
    assert cover_val
    cover_select.select_option(cover_val)

    with page_a.expect_response(lambda r: '/api/proxy/articles/create' in r.url and r.status == 201) as art_res:
        page_a.get_by_role('button', name='Publish', exact=True).click()
    art_json = art_res.value.json()
    assert art_json['article']['coverMediaId'] == cover_val
    assert art_json['article']['coverMedia']['scanStatus'] == 'CLEARED'

    page_a.wait_for_url('**/articles/m7-cover-media-essay**', timeout=15000)
    expect(page_a.get_by_role('heading', name='M7 Cover Media Essay')).to_be_visible(timeout=15000)
    assert_no_uuid_inputs(page_a, '/articles/m7-cover-media-essay 1280x800')
    assert_no_overflow(page_a, '/articles/m7-cover-media-essay 1280x800')
    check_a11y(page_a, '/articles/m7-cover-media-essay 1280x800')

    cover_wrap = page_a.locator('[data-testid="article-cover-media"]')
    expect(cover_wrap).to_be_visible(timeout=15000)
    expect(cover_wrap.locator('[data-testid="blurhash-canvas"]')).to_be_visible(timeout=10000)
    cover_dominant = cover_wrap.get_attribute('data-dominant-color')
    assert cover_dominant and cover_dominant.startswith('#') and len(cover_dominant) == 7, f'Invalid cover dominant color: {cover_dominant}'
    cover_img = cover_wrap.locator('img.mf-blurhash-img')
    expect(cover_img).to_be_visible(timeout=10000)
    assert cover_img.get_attribute('alt') == 'Optical bench anamorphic still', f"Unexpected cover alt: {cover_img.get_attribute('alt')}"
    assert cover_img.evaluate('el => el.complete && el.naturalWidth > 0'), 'Article cover media preview failed to load'

    assert not err_a, f'User A pageerrors: {err_a}'
    assert not err_b, f'User B pageerrors: {err_b}'
    assert not page_a._console_errs, f'User A console errors: {page_a._console_errs}'
    assert not page_b._console_errs, f'User B console errors: {page_b._console_errs}'
    assert not page_a._unexpected_http, f'User A unexpected HTTP >=400: {page_a._unexpected_http}'
    assert not page_b._unexpected_http, f'User B unexpected HTTP >=400: {page_b._unexpected_http}'
    print('M7 browser E2E PASS 1280x800')

    ctx_a.close()
    ctx_b.close()

    # ── 6. Mobile 375x812: zero horizontal overflow, zero UUID inputs, axe-core ──
    ctx_m, page_m, err_m = make_ctx(browser, cfg['tokenA'], 375, 812)
    for route in ('/media', '/community'):
        page_m.goto(f'{base}{route}', wait_until='networkidle')
        assert_no_uuid_inputs(page_m, f'{route} 375x812')
        assert_no_overflow(page_m, f'{route} 375x812')
        check_a11y(page_m, f'{route} 375x812')
    assert not err_m, f'Mobile pageerrors: {err_m}'
    assert not page_m._console_errs, f'Mobile console errors: {page_m._console_errs}'
    assert not page_m._unexpected_http, f'Mobile unexpected HTTP >=400: {page_m._unexpected_http}'
    print('M7 browser E2E PASS 375x812')
    ctx_m.close()

    browser.close()
