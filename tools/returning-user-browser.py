"""Local-only returning/new account route and saved field regression."""
import json
import sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

config=json.load(sys.stdin)
base=config['base']
assert urlsplit(base).hostname=='127.0.0.1'
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--disable-background-networking'])
    for width in [1280,375]:
        for key,complete in [('ownerToken',True),('reviewerToken',False)]:
            context=browser.new_context(viewport={'width':width,'height':900},service_workers='block')
            context.add_cookies([{'name':'mf_session','value':config[key],'url':base,'httpOnly':True,'sameSite':'Lax'}])
            context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base+'/') else route.abort())
            page=context.new_page()
            page.goto(base+'/login',wait_until='networkidle')
            if complete:
                page.wait_for_url(base+'/')
                page.goto(base+'/onboarding',wait_until='networkidle')
                page.wait_for_url(base+'/')
                page.goto(base+'/profile/edit',wait_until='networkidle')
                expect(page.get_by_label('Stage name',exact=True)).to_have_value('Saved creator')
                expect(page.get_by_label('Bio',exact=True)).to_have_value('Saved biography')
                page.reload(wait_until='networkidle')
                expect(page.get_by_label('Stage name',exact=True)).to_have_value('Saved creator')
                page.get_by_role('tab',name='Skills & Availability').click()
                expect(page.get_by_label('City / base location')).to_have_value('Hyderabad')
                page.get_by_role('tab',name='Credentials & Badges').click()
                expect(page.get_by_text('Synthetic saved diploma',exact=True)).to_be_visible()
                if width==375:
                    # Simulate the already-verified OIDC display session only.
                    # The database session is real; provider navigation is intercepted.
                    page.route('**/api/auth/oidc/me',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'authenticated':True,'user':{'issuer':'http://127.0.0.1:18080/realms/manfund','subject':'returning','email':'returning@example.invalid','name':'Saved creator','emailVerified':True,'provider':'keycloak'}})))
                    page.reload(wait_until='networkidle')
                    menu=page.get_by_role('button',name='Open menu')
                    if menu.is_visible():
                        menu.click()
                    with page.expect_request(lambda request:'/protocol/openid-connect/logout?' in request.url) as logout:
                        page.get_by_role('button',name='Sign out',exact=True).first.click()
                    assert urlsplit(logout.value.url).hostname=='127.0.0.1'
                    assert not any(cookie['name'] in ['mf_session','mf_oidc_session'] for cookie in context.cookies())
                    assert context.request.get(base+'/api/proxy/auth/me').status==401
            else:
                page.wait_for_url(base+'/signup?step=otp')
                page.goto(base+'/projects',wait_until='networkidle')
                page.wait_for_url(base+'/signup?step=otp')
                assert 'Saved creator' not in page.locator('body').inner_text()
            if not (complete and width==375):
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            context.close()
        print(f'Returning/new account browser PASS {width}')
    browser.close()
