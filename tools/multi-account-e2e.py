"""True 3-account Chromium E2E: cross-account public feed, formal B06 apply, URL step guards, privacy & isolation."""
from datetime import datetime, timedelta
import json
import sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
base = cfg['base']
assert urlsplit(base).hostname == '127.0.0.1'

def make_ctx(browser, token, width=1280):
    ctx = browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block')
    ctx.add_cookies([{'name': 'mf_session', 'value': token, 'url': base, 'httpOnly': True, 'sameSite': 'Lax'}])
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base + '/') else r.abort())
    page = ctx.new_page()
    page.set_default_timeout(12000)
    return ctx, page

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--disable-background-networking'])
    ctx_a, page_a = make_ctx(browser, cfg['ownerToken'])
    ctx_b, page_b = make_ctx(browser, cfg['candidateToken'])
    ctx_c, page_c = make_ctx(browser, cfg['strangerToken'])

    # 1. Account B opens / Home Feed -> IMMEDIATELY sees Account A's public role call & public profile!
    page_b.goto(base + '/', wait_until='networkidle')
    expect(page_b.get_by_text('Night Shoot DP')).to_be_visible()
    expect(page_b.get_by_text('Producer Anika')).to_be_visible()

    # 2. Account B opens Account A's public profile card directly (/u/<handleA>)
    page_b.goto(f"{base}/u/{cfg['ownerHandle']}", wait_until='networkidle')
    expect(page_b.get_by_role('heading', name='Producer Anika')).to_be_visible()

    # 3. Account B has 0 projects -> typing /opportunities redirects to /projects?reason=create_project_first
    page_b.goto(base + '/opportunities', wait_until='networkidle')
    page_b.wait_for_url(f"{base}/projects?reason=create_project_first")

    # 4. Account B opens Account A's /opportunities/[id] -> 2-step progressive Apply wizard (draft -> consent & formal submit)
    page_b.goto(f"{base}/opportunities/{cfg['opportunityId']}", wait_until='networkidle')
    page_b.get_by_label('Assessment submission').fill('Lighting study for expert review')
    page_b.get_by_role('button', name='Submit for expert review').click()
    expect(page_b.get_by_text('Submitted for expert review.')).to_be_visible()
    page_b.get_by_label('Cover note / relevant reel context').fill('Excited for the night exterior shoot.')
    page_b.route('**/api/proxy/auth/me',lambda route:route.fulfill(status=503,content_type='application/json',body='{"error":"AUTH_UNAVAILABLE"}'))
    page_b.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(page_b.get_by_text('Account temporarily unavailable.',exact=False)).to_be_visible()
    expect(page_b.get_by_label('Cover note / relevant reel context')).to_have_value('Excited for the night exterior shoot.')
    page_b.unroute('**/api/proxy/auth/me')
    page_b.get_by_role('button',name='Retry connection',exact=True).click()
    expect(page_b.get_by_role('button',name='Retry connection',exact=True)).to_have_count(0)
    with page_b.expect_response(lambda r: '/api/proxy/opportunities/drafts' in r.url) as d_res:
        page_b.get_by_role('button', name='Save draft & continue').click()
    assert d_res.value.status in (200, 201), d_res.value.status
    page_b.reload(wait_until='networkidle')
    expect(page_b.get_by_text('Saved draft (PROVISIONAL_PENDING_REVIEW)')).to_be_visible()
    expect(page_b.get_by_role('button', name='Submit formal application')).to_be_visible()
    with page_b.expect_response(lambda r: '/api/proxy/hiring/applications/submit' in r.url) as s_res:
        page_b.get_by_role('button', name='Submit formal application').click()
    assert s_res.value.status == 201
    app_id = s_res.value.json()['id']
    expect(page_b.get_by_text('Application submitted (SUBMITTED)')).to_be_visible()

    # 5. URL skip guard: Account B tries jumping to &step=interviews while status is SUBMITTED -> bounced back to &step=review!
    page_b.goto(f"{base}/applications?tab=candidate&app={app_id}&step=interviews", wait_until='networkidle')
    page_b.wait_for_url(f"{base}/applications?tab=candidate&app={app_id}&step=review")

    # 6. Account A checks /settings/notifications -> sees unread alert from Account B!
    page_a.goto(base + '/settings/notifications', wait_until='networkidle')
    expect(page_a.get_by_text('New application for Night Shoot DP')).to_be_visible()

    # 7. Account A opens Incoming candidates -> email HIDDEN until consent -> shortlists B (unlocks Interviews!)
    page_a.goto(f"{base}/applications?tab=owner&app={app_id}&step=review", wait_until='networkidle')
    expect(page_a.get_by_text('Email hidden until applicant consents')).to_be_visible()
    page_a.get_by_label('Next status').select_option('SHORTLISTED')
    page_a.get_by_label('Respectful candidate message').fill('Great work, moving to round 1.')
    page_a.get_by_label('Private owner notes (never shown to applicant or delegates)').fill('OWNER_SECRET_RATE_NOTE')
    with page_a.expect_response(lambda r: '/api/proxy/hiring/applications/decide' in r.url) as dec_res:
        page_a.get_by_role('button', name='Record human decision').click()
    assert dec_res.value.status == 200
    expect(page_a.get_by_role('link', name='2. Interviews (0)')).to_be_visible()

    # 8. Account A schedules Round 1 & sends an inquiry message
    page_a.get_by_role('link', name='2. Interviews (0)').click()
    page_a.get_by_label('Schedule round 1 title').fill('Director Chemistry Call')
    chosen = (datetime.now() + timedelta(days=3)).replace(hour=14, minute=15, second=0, microsecond=0)
    page_a.locator('#round-time').fill(chosen.isoformat(timespec='minutes'))
    page_a.get_by_label('Approved HTTPS meeting link').fill('https://meet.google.com/abc-defg-hij')
    with page_a.expect_response(lambda r: '/api/proxy/hiring/interviews/schedule' in r.url) as ir_res:
        page_a.get_by_role('button', name='Schedule round 1').click()
    assert ir_res.value.status == 201
    assert ir_res.value.json()['scheduledAt'] == int(chosen.timestamp() * 1000)
    expect(page_a.get_by_text('Director Chemistry Call')).to_be_visible()

    page_a.get_by_role('link', name='3. Messages (0)').click()
    page_a.get_by_label('Inquiry message').fill('Are night dates flexible?')
    with page_a.expect_response(lambda r: '/api/proxy/hiring/messages/send' in r.url) as ms_res:
        page_a.get_by_role('button', name='Send').click()
    assert ms_res.value.status == 201
    assert ms_res.value.request.post_data_json['requestId'] == ms_res.value.json()['id']
    expect(page_a.get_by_text('Are night dates flexible?')).to_be_visible()

    # 9. Account B sees SHORTLISTED (ZERO leaked OWNER_SECRET_RATE_NOTE!), toggles email consent ON, sees Round 1 & replies!
    page_b.goto(f"{base}/applications?tab=candidate&app={app_id}&step=review", wait_until='networkidle')
    expect(page_b.get_by_text('SHORTLISTED').first).to_be_visible()
    assert 'OWNER_SECRET_RATE_NOTE' not in page_b.inner_text('body')
    with page_b.expect_response(lambda r: '/api/proxy/hiring/applications/consent' in r.url) as co_res:
        page_b.get_by_role('switch', name='Share my verified email with this project owner').click()
    assert co_res.value.status == 200
    page_b.goto(f"{base}/applications?tab=candidate&app={app_id}&step=interviews", wait_until='networkidle')
    expect(page_b.get_by_text('Director Chemistry Call')).to_be_visible()
    expect(page_b.locator('main time[datetime]')).to_have_count(1)
    page_b.goto(f"{base}/applications?tab=candidate&app={app_id}&step=messages", wait_until='networkidle')
    expect(page_b.get_by_text('Are night dates flexible?')).to_be_visible()

    # 10. Account A now sees Account B's consented email!
    page_a.goto(f"{base}/applications?tab=owner&app={app_id}&step=review", wait_until='networkidle')
    expect(page_a.get_by_text(cfg['candidateEmail'])).to_be_visible()

    # 11. Account A tries jumping to /vault?step=grants with 0 Vaults -> redirected to /vault?step=create!
    page_a.goto(base + '/vault?step=grants', wait_until='networkidle')
    page_a.wait_for_url(f"{base}/vault?step=create")

    # 12. Account C (unrelated stranger) CANNOT see A<->B application!
    page_c.goto(f"{base}/applications?tab=candidate&app={app_id}&step=review", wait_until='networkidle')
    page_c.wait_for_url(f"{base}/applications?tab=candidate")
    expect(page_c.get_by_text('No applications submitted yet')).to_be_visible()
    assert 'Night Shoot DP' not in page_c.inner_text('main') or 'No applications submitted yet' in page_c.inner_text('main')

    # A second tab in the owner's context must discard its session after logout.
    owner_tab = ctx_a.new_page()
    owner_tab.goto(base + '/settings/security', wait_until='networkidle')
    expect(owner_tab.get_by_role('heading', name='Account security', exact=True)).to_be_visible()
    page_a.get_by_role('button', name='Sign out', exact=True).first.click()
    owner_tab.wait_for_url(lambda url:'/login' in url, timeout=15000)
    assert ctx_c.request.get(base+'/api/proxy/auth/me').status == 200
    owner_tab.close()
    print('Multi-tab logout and independent-account isolation PASS')
    print('Multi-account 3-context E2E PASS')
    ctx_a.close()
    ctx_b.close()
    ctx_c.close()
    browser.close()
