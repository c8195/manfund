"""Synthetic loopback acceptance for opening plans and independently reviewed claims."""
import json
import sys
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright, expect
cfg=json.load(sys.stdin)
base=cfg['base']
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--disable-background-networking'])
    def page_for(token):
        ctx=browser.new_context(viewport={'width':1280,'height':900},service_workers='block')
        ctx.add_cookies([{'name':'mf_session','value':token,'url':base,'httpOnly':True,'sameSite':'Lax'}])
        ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base+'/') else route.abort())
        page=ctx.new_page()
        page.set_default_timeout(15000)
        return page
    owner=page_for(cfg['ownerToken']); candidate=page_for(cfg['candidateToken']); reviewer=page_for(cfg['reviewerToken'])
    owner.goto(base+'/opportunities/'+cfg['opportunityId'],wait_until='networkidle')
    owner.get_by_role('button',name='Add interview round',exact=True).click()
    owner.get_by_label('Interview title',exact=True).last.fill('Final safety discussion')
    owner.get_by_label('Optional interview',exact=True).last.check()
    with owner.expect_response(lambda response:'/hiring/plans' in response.url and response.request.method=='POST') as saved:
        owner.get_by_role('button',name='Save opening plan',exact=True).click()
    assert saved.value.status==201
    candidate.goto(base+'/applications?tab=candidate&app='+cfg['applicationId']+'&step=review',wait_until='networkidle')
    expect(candidate.get_by_text('Opening plan 2 · agreement revision 2',exact=True)).to_be_visible()
    assert candidate.get_by_text('Final safety discussion',exact=True).count()==0
    owner.goto(base+'/applications?tab=owner&app='+cfg['applicationId']+'&step=review',wait_until='networkidle')
    owner.get_by_label('Explain the plan change to the applicant').fill('Added a final optional safety discussion')
    with owner.expect_response(lambda response:'/hiring/plans/migrate' in response.url) as migrated:
        owner.get_by_role('button',name='Apply opening plan 3 and notify applicant',exact=True).click()
    assert migrated.value.status==200
    candidate.reload(wait_until='networkidle')
    expect(candidate.get_by_text('Opening plan 3 · agreement revision 3',exact=True)).to_be_visible()
    expect(candidate.get_by_text('Added a final optional safety discussion',exact=True)).to_be_visible()
    candidate.goto(base+'/settings/security',wait_until='networkidle')
    candidate.get_by_label('Qualification title',exact=True).fill('Synthetic diploma evidence')
    candidate.get_by_label('Claim type',exact=True).select_option('TRAINING')
    with candidate.expect_response(lambda response:'/qualifications/claim' in response.url) as claimed:
        candidate.get_by_role('button',name='Save self-reported claim',exact=True).click()
    assert claimed.value.status==201
    reviewer.goto(base+'/settings/security',wait_until='networkidle')
    reviewer.get_by_text('Assigned qualification review',exact=True).click()
    reviewer.get_by_label('Assigned case reference',exact=True).fill('completion-case')
    reviewer.get_by_role('button',name='Load assigned claims',exact=True).click()
    expect(reviewer.get_by_text('Synthetic diploma evidence · TRAINING · SELF_REPORTED',exact=True)).to_be_visible()
    reviewer.get_by_label('Opaque issuer or verification reference',exact=True).fill('synthetic-diploma-reviewed')
    reviewer.get_by_label('Verified until',exact=True).fill((datetime.now()+timedelta(days=1)).isoformat(timespec='minutes'))
    with reviewer.expect_response(lambda response:'/qualifications/review' in response.url) as reviewed:
        reviewer.get_by_role('button',name='Verify qualification',exact=True).click()
    assert reviewed.value.status==200
    candidate.reload(wait_until='networkidle')
    expect(candidate.get_by_role('listitem').filter(has_text='Synthetic diploma evidence')).to_contain_text('VERIFIED')
    browser.close()
print('Opening agreement grandfathering/migration and independent qualification review browser PASS')
