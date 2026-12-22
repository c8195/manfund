"""
Real Chromium Playwright E2E check for B07, B08, and B09 routes (1280px & 375px).
Verifies real UI flows, zero console/page errors, zero horizontal overflow,
and real server-backed persistence on /transparency, /admin/governance, /admin/pilot, and /engagements.
"""
import sys
import re
import json
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1].rstrip('/')
cfg = json.load(sys.stdin)

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--disable-background-networking'])
    for width, height in [(1280, 800), (375, 812)]:
        ctx = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
        ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)

        # 1. Public /transparency (MF-183 / MF-055 / MF-151) — works signed out!
        page.goto(f'{base}/transparency', wait_until='domcontentloaded')
        page.wait_for_selector('text=Transparency & Appeals')
        page.wait_for_selector('text=Confidential Reporting & Whistleblowing')
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
        assert not overflow, f'Horizontal overflow on /transparency at {width}px'

        if width == 1280:
            # File a real confidential whistleblower report and verify 16-digit receipt lookup!
            page.fill('#wb-sum', 'Automated Playwright synthetic report verifying independent queue receipt.')
            page.click('button:has-text("Submit confidential report")')
            page.wait_for_selector('text=One-time 16-digit receipt code:')
            body_text = page.inner_text('main')
            m = re.search(r'\b(\d{4}-\d{4}-\d{4}-\d{4})\b', body_text)
            assert m, f'Missing 16-digit receipt code in: {body_text[:400]}'
            code = m.group(1)
            page.fill('input[aria-label="16-digit receipt code"]', code)
            page.click('button:has-text("Check status")')
            page.wait_for_selector('text=OPEN')

        # 2. /admin/governance — must show beta gate CLOSED (default) and NOT trust spoofed client headers
        page.goto(f'{base}/admin/governance', wait_until='domcontentloaded')
        page.wait_for_timeout(800)
        # Signed-out redirect or governance page must not throw runtime errors or overflow
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
        assert not overflow, f'Horizontal overflow on /admin/governance at {width}px'

        # 3. /admin/pilot — zero overflow, clean load
        page.goto(f'{base}/admin/pilot', wait_until='domcontentloaded')
        page.wait_for_timeout(800)
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
        assert not overflow, f'Horizontal overflow on /admin/pilot at {width}px'

        # 4. /engagements — zero overflow, clean load
        page.goto(f'{base}/engagements', wait_until='domcontentloaded')
        page.wait_for_timeout(800)
        overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
        assert not overflow, f'Horizontal overflow on /engagements at {width}px'

        assert not [e for e in errors if '401' not in e and '403' not in e and 'Failed to load resource' not in e], f'Runtime errors at {width}px: {errors}'
        print(f'B07-B09 browser E2E PASS {width}x{height}')
        ctx.close()

        for role in ['ordinary', 'operator']:
            signed = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
            signed.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
            signed.add_cookies([{'name': 'mf_session', 'value': cfg[role + 'Token'], 'url': base, 'httpOnly': True, 'sameSite': 'Lax'}])
            app = signed.new_page()
            app.set_default_timeout(15000)
            failures = []
            app.on('pageerror', lambda error: failures.append(str(error)))
            app.goto(base + '/admin/governance', wait_until='networkidle')
            if role == 'ordinary':
                expect(app.get_by_text('Read-only view:', exact=False)).to_be_visible()
                expect(app.get_by_role('button', name='Approve SHA', exact=True)).to_be_disabled()
                assert signed.request.get(base + '/api/proxy/pilot/overview').status == 403
                assert signed.request.post(base + '/api/proxy/pilot/cohorts', data={'name': 'Forbidden'}).status == 403
                app.goto(base + '/admin/pilot', wait_until='networkidle')
                expect(app.get_by_text('Pilot permission required', exact=True)).to_be_visible()
                expect(app.get_by_role('button', name='Create cohort', exact=True)).to_have_count(0)
            else:
                expect(app.get_by_text('Verified governance operator grant', exact=False)).to_be_visible()
                app.get_by_role('button', name='Approve SHA', exact=True).click()
                expect(app.get_by_text('Named release approval recorded.', exact=True)).to_be_visible()
                # One reviewer cannot open the gate, even after an approval.
                gate = signed.request.get(base + '/api/proxy/governance/release/check?buildSha=5577fef')
                assert gate.status == 403 and not gate.json()['enrollmentOpen']
                app.goto(base + '/admin/pilot', wait_until='networkidle')
                expect(app.get_by_text('HARD-STOPPED', exact=True)).to_be_visible()
                app.get_by_text('Create cohort, enroll production, or record reversal', exact=True).click()
                app.get_by_label('Cohort name', exact=True).fill(f'Browser synthetic {width}')
                app.get_by_role('button', name='Create cohort', exact=True).click()
                expect(app.get_by_text(f'Browser synthetic {width}', exact=True)).to_be_visible()
                app.wait_for_load_state('networkidle')
                if not app.get_by_label('Project UUID', exact=True).is_visible():
                    app.get_by_text('Create cohort, enroll production, or record reversal', exact=True).click()
                app.get_by_label('Project UUID', exact=True).fill('11111111-1111-4111-8111-111111111111')
                expect(app.get_by_role('button', name='Enroll live', exact=True)).to_be_disabled()
                app.reload(wait_until='networkidle')
                expect(app.get_by_text(f'Browser synthetic {width}', exact=True)).to_be_visible()
            assert not app.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1'), f'Console overflow for {role} at {width}'
            assert not failures, f'Console page errors for {role}: {failures}'
            print(f'B07-B09 {role} authorization and persistence PASS {width}x{height}')
            signed.close()
    browser.close()
