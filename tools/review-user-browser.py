import json
import sys
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

config=json.load(sys.stdin)
base=config['base']
assert urlsplit(base).hostname=='127.0.0.1'
with sync_playwright() as p:
    visible=os.environ.get('MANFUND_REVIEW_SHOW_BROWSER')=='1'
    browser=p.chromium.launch(headless=not visible,slow_mo=250 if visible else 0)
    logged_out=browser.new_context()
    response=logged_out.request.get(base+'/reviews',max_redirects=0)
    assert response.status==307, f'Unauthenticated review route returned {response.status}'
    assert '/login?next=%2Freviews' in response.headers['location']
    logged_out.close()
    for width in [1280,375]:
        for key,permitted in [('ownerToken',False),('reviewerToken',True)]:
            context=browser.new_context(viewport={'width':width,'height':900})
            context.add_cookies([{'name':'mf_session','value':config[key],'url':base,'httpOnly':True,'sameSite':'Lax'}])
            context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base+'/') else r.abort())
            page=context.new_page()
            if permitted:
                attempts={'count':0}
                def initial_denial(route):
                    attempts['count']+=1
                    if attempts['count']==1:
                        route.fulfill(status=403,content_type='application/json',body='{"error":"FORBIDDEN"}')
                    else:
                        route.continue_()
                page.route('**/api/proxy/opportunities/admin/review',initial_denial)
            page.goto(base+'/reviews',wait_until='domcontentloaded')
            expect(page.get_by_role('heading',name='Project & assessment review')).to_be_visible()
            if not permitted:
                expect(page.get_by_role('heading',name='Review permission required')).to_be_visible()
                expect(page.get_by_role('button',name='Approve Publisher & Evidence')).to_have_count(0)
            else:
                expect(page.get_by_role('heading',name='Review permission required')).to_be_visible()
                page.get_by_role('button',name='Refresh reviews').click()
                card=page.locator('.mf-card-subtle').filter(has=page.get_by_text('Midnight Auto (short)',exact=True))
                card.get_by_label('Evidence reference').fill('ev_synthetic_browser')
                expect(page.get_by_text('Your account does not currently have active project-review access with MFA. A user with that permission can review other users’ submissions.')).to_have_count(0)
                card.get_by_label('Evidence reference').fill('')
                card.get_by_role('button',name='Approve Publisher & Evidence').click()
                expect(page.get_by_text('Enter the evidence reference you reviewed before approving.')).to_be_visible()
                card.get_by_label('Evidence reference').fill('ev_synthetic_browser')
                with page.expect_response(lambda r:'/api/proxy/opportunities/admin/review' in r.url) as response:
                    card.get_by_role('button',name='Approve Publisher & Evidence').click()
                assert response.value.status==200
                expect(page.get_by_text('Review decision saved.')).to_be_visible()
                own=page.locator('.mf-card-subtle').filter(has=page.get_by_text('Reviewer own project (short)',exact=True))
                expect(own.get_by_role('button',name='Approve Publisher & Evidence')).to_be_disabled()
                with page.expect_response(lambda r:'/api/proxy/opportunities/admin/review' in r.url) as response:
                    card.get_by_role('button',name='Withdraw Evidence').click()
                assert response.value.status==200
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            context.close()
        print(f'Permission-based reviewer browser PASS {width}')
    browser.close()
