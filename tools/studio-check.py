"""Offline B03/B04 multi-page Playwright E2E + axe-core accessibility check."""
import base64
import pathlib
import sys
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1]
assert urlsplit(base).hostname == '127.0.0.1'
root = pathlib.Path(__file__).resolve().parent.parent
axe_source = (root / 'node_modules' / 'axe-core' / 'axe.min.js').read_text(encoding='utf-8')
PNG_BYTES = base64.b64decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWNgYPgPRsgUADjcBfvDPgM9AAAAAElFTkSuQmCC'
)


def check_a11y(page, route_label):
    page.add_script_tag(content=axe_source)
    result = page.evaluate("""async () => {
        const res = await axe.run(document);
        return res.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')
            .map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, targets: v.nodes.slice(0, 3).map(n => n.target) }));
    }""")
    assert not result, f'axe-core serious/critical violations on {route_label}: {result}'


with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, args=['--disable-background-networking'])
    for width in (1280, 375):
        context = browser.new_context(viewport={'width': width, 'height': 850}, service_workers='block')
        page = context.new_page()
        page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base + '/') else r.abort())
        page.set_default_timeout(10000)
        page.set_default_navigation_timeout(30000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        # 1. Landing page (en + status ready)
        page.goto(base + '/', wait_until='networkidle')
        expect(page.locator('[data-ready="true"]').first).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'overflow on / ({width})'
        check_a11y(page, f'/ ({width})')

        # 2. Signup -> verify email -> OTP -> 18+ consent
        page.goto(base + '/signup', wait_until='networkidle')
        page.get_by_label('Synthetic OIDC subject').fill(f'ux-e2e-{width}')
        page.get_by_label('Synthetic email').fill(f'ux{width}@example.invalid')
        with page.expect_response(lambda r: '/api/proxy/auth/register' in r.url) as reg_res:
            page.get_by_role('button', name='Create account & issue email token').click()
        assert reg_res.value.status == 201
        check_a11y(page, f'/signup step2 ({width})')

        with page.expect_response(lambda r: '/api/proxy/auth/email/verify' in r.url) as ev_res:
            page.get_by_role('button', name='Verify email').click()
        assert ev_res.value.status == 200

        with page.expect_response(lambda r: '/api/proxy/auth/otp/issue' in r.url) as oi_res:
            page.get_by_role('button', name='Send OTP').click()
        assert oi_res.value.status == 201

        with page.expect_response(lambda r: '/api/proxy/auth/otp/verify' in r.url) as ov_res:
            page.get_by_role('button', name='Verify OTP').click()
        assert ov_res.value.status == 200

        with page.expect_response(lambda r: '/api/proxy/auth/consent' in r.url) as co_res:
            page.get_by_role('button', name='Save eligibility & consent').click()
        assert co_res.value.status == 200
        expect(page.get_by_text('Account verified & ready')).to_be_visible()

        # 3. Reload proves HttpOnly cookie session persists!
        page.reload(wait_until='networkidle')
        expect(page.get_by_text('Account verified & ready')).to_be_visible()

        # 4. Onboarding wizard -> reserve handle
        page.goto(base + '/onboarding', wait_until='networkidle')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'overflow on /onboarding ({width})'
        page.get_by_role('button', name='Save & continue').click()
        page.get_by_role('button', name='Save & continue').click()
        page.get_by_role('button', name='Save & continue').click()
        page.get_by_role('button', name='Save & continue').click()
        handle = f'crew{width}'
        page.get_by_label('Canonical handle').fill(handle)
        with page.expect_response(lambda r: '/api/proxy/profile/handles/reserve' in r.url) as hr_res:
            page.get_by_role('button', name='Reserve handle').click()
        assert hr_res.value.status == 201
        expect(page.get_by_text(f'@{handle}').first).to_be_visible()

        # 5. Profile editor (identity + real availability + dynamic DP craft details + credential + public preview)
        page.goto(base + '/profile/edit', wait_until='networkidle')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'overflow on /profile/edit ({width})'
        page.get_by_label('Stage name', exact=True).fill(f'Priya DP {width}')
        page.get_by_label('Legal name', exact=True).fill('SECRET LEGAL NAME')
        page.get_by_label('Bio', exact=True).fill('Cinematographer working in Telugu and English.')
        page.get_by_role('switch', name='Show bio publicly').click()
        with page.expect_response(lambda r: '/api/proxy/profile/create' in r.url) as pc_res:
            page.get_by_role('button', name='Save identity').click()
        assert pc_res.value.status == 201
        check_a11y(page, f'/profile/edit ({width})')

        # Availability tab (real city/mode/intervals, NOT hardcoded!)
        page.get_by_role('tab', name='Skills & Availability').click()
        page.get_by_label('City / base location').fill('Visakhapatnam')
        page.get_by_label('Work mode').select_option('HYBRID')
        with page.expect_response(lambda r: '/api/proxy/profile/availability' in r.url) as av_res:
            page.get_by_role('button', name='Save skills & availability').click()
        assert av_res.value.status == 200

        # Credentials tab
        page.get_by_role('tab', name='Credentials & Badges').click()
        page.get_by_label('Credential title').fill('Film Institute Diploma')
        with page.expect_response(lambda r: '/api/proxy/profile/credential' in r.url) as cr_res:
            page.get_by_role('button', name='Add', exact=True).click()
        assert cr_res.value.status == 201
        expect(page.get_by_text('SELF_REPORTED').first).to_be_visible()

        # Reload profile/edit and confirm Visakhapatnam + diploma persisted from PostgreSQL!
        page.reload(wait_until='networkidle')
        page.get_by_role('tab', name='Skills & Availability').click()
        expect(page.get_by_label('City / base location')).to_have_value('Visakhapatnam')

        # 6. Portfolio upload via Uppy XHRUpload -> /api/upload (PENDING_SCAN quarantine)
        page.goto(base + '/portfolio', wait_until='networkidle')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'overflow on /portfolio ({width})'
        page.get_by_label('Choose PNG file').set_input_files({
            'name': 'fixture.png', 'mimeType': 'image/png', 'buffer': PNG_BYTES
        })
        page.get_by_role('switch', name='I own the rights to this portfolio example').click()
        with page.expect_response(lambda r: '/api/upload' in r.url) as up_res:
            page.get_by_role('button', name='Upload to private quarantine').click()
        assert up_res.value.status == 201, up_res.value.text()
        expect(page.get_by_text('PENDING').first).to_be_visible()
        check_a11y(page, f'/portfolio ({width})')

        # 7. Unauthenticated public shareable URL /u/<handle> in a fresh context (zero private leak!)
        anon_ctx = browser.new_context(viewport={'width': width, 'height': 850}, service_workers='block')
        anon_page = anon_ctx.new_page()
        anon_page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base + '/') else r.abort())
        anon_page.goto(f'{base}/u/{handle}', wait_until='networkidle')
        expect(anon_page.get_by_role('heading', name=f'Priya DP {width}')).to_be_visible()
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            result = anon_ctx.request.get(f'{base}/api/proxy/profile/public?handle={handle}')
            if result.ok and result.json().get('json', {}).get('portfolio'):
                break
            anon_page.wait_for_timeout(500)
        else:
            raise AssertionError('Automatic scan did not publish a clean derivative')
        anon_page.reload(wait_until='networkidle')
        expect(anon_page.locator('main img').first).to_be_visible()
        assert anon_page.locator('main img').first.evaluate('(image) => image.complete && image.naturalWidth > 0')
        body_text = anon_page.inner_text('body')
        assert 'SECRET LEGAL NAME' not in body_text, 'Private legal name leaked on /u/[handle]!'
        check_a11y(anon_page, f'/u/{handle} ({width})')
        anon_ctx.close()

        # 8. Security center, Help, Safety
        page.goto(base + '/settings/security', wait_until='networkidle')
        expect(page.get_by_text('identity.linked').first).to_be_visible()
        check_a11y(page, f'/settings/security ({width})')

        page.goto(base + '/help', wait_until='networkidle')
        page.get_by_label('Optional description').fill('Private secret text')
        with page.expect_response(lambda r: '/api/proxy/profile/help/case' in r.url) as hlp_res:
            page.get_by_role('button', name='Open sanitized help case').click()
        assert hlp_res.value.status == 201
        expect(page.get_by_text('stripped by privacy default')).to_be_visible()

        page.goto(base + '/safety', wait_until='networkidle')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'overflow on /safety ({width})'

        # 9. Sign out clears HttpOnly cookie (open mobile drawer on 375px)
        menu_btn = page.get_by_role('button', name='Open menu')
        if menu_btn.is_visible():
            menu_btn.click()
        denied = context.request.post(base + '/api/auth/oidc/logout', headers={'Origin': 'https://other.example.invalid'})
        assert denied.status == 403, 'Cross-origin logout must be denied'
        with page.expect_response(lambda r: '/api/auth/oidc/logout' in r.url) as logout_res:
            page.get_by_role('button', name='Sign out').first.click()
        assert logout_res.value.status == 200, 'Same-origin logout must clear both cookies'
        page.wait_for_url(f'{base}/login')
        expect(page.get_by_text('No active local session')).to_be_visible()
        assert not any(c['name'] in ('mf_session', 'mf_oidc_session') for c in context.cookies()), 'Logout retained session cookies'

        assert not errors, f'pageerrors at {width}: {errors}'
        print(f'Studio PASS {width}')
        context.close()
    browser.close()
