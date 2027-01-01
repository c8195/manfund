import json
import sys
from playwright.sync_api import sync_playwright


def run():
    payload = json.loads(sys.stdin.read())
    base_url = sys.argv[1].rstrip('/')
    owner_token = payload['ownerToken']
    project_id = payload['projectId']

    with sync_playwright() as p:
        browser = p.chromium.launch()
        for width, height in [(1280, 800), (375, 812)]:
            context = browser.new_context(viewport={'width': width, 'height': height})
            page = context.new_page()
            console_errors = []
            page_errors = []
            csp_violations = []
            page.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: page_errors.append(str(e)))
            page.add_init_script("""
                window.__mfCspViolations = [];
                document.addEventListener('securitypolicyviolation', (e) => {
                    window.__mfCspViolations.push(`${e.violatedDirective}:${e.blockedURI}`);
                });
            """)

            context.add_cookies([{
                'name': 'mf_session',
                'value': owner_token,
                'url': base_url,
                'httpOnly': True,
                'sameSite': 'Lax',
            }])

            page.goto(f'{base_url}/vault?step=manage&project={project_id}', wait_until='networkidle')
            page.wait_for_selector('text=Your Vaults', timeout=15000)

            # 1. Policy & Sessions tab
            page.get_by_role('button', name='Policy & Sessions').click()
            page.wait_for_selector('text=Two-Mode Lockdown Status', timeout=10000)
            if width == 1280:
                page.wait_for_selector("text=Pre-Entry Do's & Don'ts Gate", timeout=10000)
                checkboxes = page.locator("form input[type='checkbox']")
                for i in range(3):
                    checkboxes.nth(i).check()
                page.get_by_role('button', name='Accept & Record Consent').click()
                page.wait_for_selector('text=Consent Recorded', timeout=10000)
                page.get_by_role('button', name='Start / Sync Session').click()
                page.wait_for_selector('text=Vault lockdown session started', timeout=10000)
            else:
                page.wait_for_selector('text=Consent Recorded', timeout=10000)

            # 2. Assets & NSFW tab
            page.get_by_role('button', name='Assets & NSFW').click()
            page.wait_for_selector('text=Encrypted Asset Upload', timeout=10000)
            page.wait_for_selector('text=NSFW Quarantine Review Queue', timeout=10000)

            # 3. Node Board tab (default ENTITY_GRAPH must accept adding a node cleanly)
            page.get_by_role('button', name='Node Board').click()
            page.wait_for_selector('text=Entity Graph', timeout=10000)
            if width == 1280:
                page.fill(f'#bn-label-{project_id}', 'Core Feature Project')
                page.get_by_role('button', name='Add Node').click()
                page.wait_for_selector('text=Core Feature Project', timeout=10000)
                page.get_by_role('button', name='Freeform Storyboard').click()
                page.fill(f'#bn-label-{project_id}', 'Scene 01 Harbor')
                page.get_by_role('button', name='Add Node').click()
                page.wait_for_selector('text=Scene 01 Harbor', timeout=10000)

            # 4. Workflow & Ops tab (verify search renders actual matched items!)
            page.get_by_role('button', name='Workflow & Ops').click()
            page.wait_for_selector('text=Universal Project-Scoped Vault Search', timeout=10000)
            page.wait_for_selector('text=Owner Dashboard Analytics', timeout=10000)
            page.wait_for_selector('text=Advisory Hiring Summary (MF-098)', timeout=10000)
            if width == 1280:
                page.get_by_role('button', name='Initialize Workflow').click()
                page.wait_for_selector('text=1. Script & Rights Lock', timeout=10000)
                page.get_by_label('Search Studio Vault').fill('Script')
                page.get_by_role('button', name='Search').click()
                page.wait_for_selector('text=[Workflow]', timeout=10000)

            # Check no CSP violations & no horizontal overflow
            csp_violations = page.evaluate('window.__mfCspViolations')
            overflow = page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth + 2')
            assert not page_errors, f'{width}x{height} page errors: {page_errors}'
            assert not csp_violations, f'{width}x{height} CSP violations: {csp_violations}'
            assert not overflow, f'{width}x{height} horizontal overflow detected'

            # Ignore harmless favicon/network 404 warnings only if none from app APIs
            serious_console = [e for e in console_errors if 'favicon' not in e.lower()]
            assert not serious_console, f'{width}x{height} console errors: {serious_console}'

            print(f'Studio Vault browser E2E PASS {width}x{height}')
            context.close()
        browser.close()


if __name__ == '__main__':
    run()
