import json
import sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

config=json.load(sys.stdin)
base=config['base']
assert urlsplit(base).hostname=='127.0.0.1'
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    for width in [1280,375]:
        owner=browser.new_context(viewport={'width':width,'height':900})
        admin=browser.new_context(viewport={'width':width,'height':900})
        for context,token in [(owner,config['ownerToken']),(admin,config['reviewerToken'])]:
            context.add_cookies([{'name':'mf_session','value':token,'url':base,'httpOnly':True,'sameSite':'Lax'}])
            context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base+'/') else route.abort())
        page=owner.new_page()
        page.goto(base+'/admin/profile')
        expect(page.get_by_text('An active administrative grant and current MFA are required.')).to_be_visible()
        page.goto(base+'/portfolio')
        title=f'Browser showreel {width}'
        page.get_by_label('Item title').fill(title)
        page.get_by_label('Showreel URL').fill('https://vimeo.com/123456')
        page.get_by_role('switch',name='I own the rights to this portfolio example').click()
        with page.expect_response(lambda r:'/api/proxy/profile/portfolio/reel' in r.url) as submitted:
            page.get_by_role('button',name='Submit reel for review').click()
        assert submitted.value.status==201, submitted.value.text()
        expect(page.get_by_text('Reel submitted for review. It remains private until approved.')).to_be_visible()
        staff=admin.new_page()
        staff.goto(base+'/admin/profile')
        expect(staff.get_by_text('Administrative access verified.')).to_be_visible()
        staff.get_by_label('Taxonomy role').select_option('sound')
        staff.get_by_label('Role label',exact=True).fill(f'Sound department {width}')
        staff.get_by_role('button',name='Save taxonomy revision').click()
        expect(staff.get_by_text('Taxonomy revision saved. Historical labels are preserved.')).to_be_visible()
        catalogue=admin.request.post(base+'/api/proxy/profile/taxonomy/admin',data={'action':'LIST'},headers={'Origin':base}).json()
        sources=[n for n in catalogue['nodes'] if n['department']=='production_sound' and not n['retired'] and n['id']!='sound']
        if sources:
            source=sources[0]
            staff.get_by_label('Taxonomy role').select_option(source['id'])
            staff.get_by_label('Successor role').select_option('sound')
            with staff.expect_response(lambda r:'/api/proxy/profile/taxonomy/admin' in r.url) as merge_result:
                staff.get_by_role('button',name='Merge selected role').click()
            assert merge_result.value.status==200
            expect(staff.get_by_text(f"Revision {source['revision']} — {source['label']}",exact=True)).to_be_visible()
        else:
            source=next(n for n in catalogue['nodes'] if n['department']=='production_sound' and n['retired'])
            staff.get_by_label('Taxonomy role').select_option(source['id'])
            expect(staff.get_by_role('button',name='Save taxonomy revision')).to_be_disabled()
        queue=staff.locator('article').filter(has=staff.get_by_role('heading',name=title))
        queue.get_by_role('button',name='Approve reel',exact=True).click()
        expect(staff.get_by_text('Reel decision saved.')).to_be_visible()
        public=browser.new_context(viewport={'width':width,'height':900})
        public.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base+'/') else route.abort())
        visitor=public.new_page()
        projection=public.request.get(base+'/api/proxy/profile/public?handle=cinemacraft')
        assert projection.ok, projection.text()
        assert any(r['title']==title for r in projection.json()['json']['reels']), 'Approved reel absent from public API'
        visitor.goto(base+'/u/cinemacraft')
        expect(visitor.get_by_role('link',name=title,exact=True)).to_be_visible()
        queue.get_by_role('button',name='Withdraw reel',exact=True).click()
        expect(staff.get_by_text('Reel decision saved.')).to_be_visible()
        visitor.reload()
        expect(visitor.get_by_role('link',name=title,exact=True)).to_have_count(0)
        assert staff.evaluate('document.documentElement.scrollWidth <= innerWidth')
        axe=(Path(__file__).resolve().parent.parent/'node_modules/axe-core/axe.min.js').read_text(encoding='utf-8')
        staff.add_script_tag(content=axe)
        violations=staff.evaluate("async()=> (await axe.run(document)).violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>({id:v.id,help:v.help}))")
        assert not violations, violations
        shots=Path('C:/manfund-artifacts/B04-screens')
        shots.mkdir(parents=True,exist_ok=True)
        staff.evaluate('window.scrollTo(0,0)')
        staff.screenshot(path=str(shots/f'admin-{width}.png'),full_page=True)
        for context in [owner,admin,public]:context.close()
        print(f'B04 admin/reel browser PASS {width}')
    browser.close()
