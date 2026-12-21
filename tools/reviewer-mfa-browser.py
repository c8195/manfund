"""Real isolated Keycloak only. Secrets remain in RAM; no screenshots or token logs."""
import base64
import hashlib
import hmac
import json
import re
import struct
import sys
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
expect.set_options(timeout=15000)

cfg=json.load(sys.stdin)
base=cfg['base']
issuer=cfg['issuer']
assert urlsplit(base).hostname=='127.0.0.1' and urlsplit(issuer).hostname=='127.0.0.1'
def code(seed,offset=0):
    key=base64.b32decode(seed.replace(' ','').upper())
    digest=hmac.new(key,struct.pack('>Q',int(time.time())//30+offset),hashlib.sha1).digest()
    offset=digest[-1]&15
    return str((struct.unpack('>I',digest[offset:offset+4])[0]&0x7fffffff)%1000000).zfill(6)

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--disable-background-networking'])
    context=browser.new_context(service_workers='block')
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base+'/') or route.request.url.startswith(urlsplit(issuer).scheme+'://'+urlsplit(issuer).netloc+'/') else route.abort())
    page=context.new_page()
    page.set_default_timeout(15000)
    print('MFA browser: opening local sign-in',flush=True)
    page.goto(base+'/login?next=%2Fsettings%2Fsecurity',wait_until='networkidle')
    page.locator('a[href^="/api/auth/oidc/start?provider=keycloak"]').click()
    page.locator('#username').fill(cfg['reviewer']['username'])
    page.locator('#password').fill(cfg['reviewer']['password'])
    page.locator('#kc-login').click()
    expect(page.locator('#totp')).to_be_visible()
    if page.locator('#mode-manual').count():
        page.locator('#mode-manual').click()
    seed=''.join(page.locator('#kc-totp-secret-key').inner_text().split())
    page.locator('#totp').fill('000000' if code(seed)!='000000' else '111111')
    if page.locator('#userLabel').count():
        page.locator('#userLabel').fill('Synthetic test device')
    page.get_by_role('button',name='Submit',exact=True).click()
    expect(page.locator('#totp')).to_be_visible()
    page.locator('#totp').fill(code(seed))
    page.get_by_role('button',name='Submit',exact=True).click()
    page.wait_for_url(base+'/settings/security',timeout=30000)
    print('MFA browser: authenticator enrolled and account signed in',flush=True)
    page.goto(base+'/settings/security',wait_until='networkidle')
    expect(page.get_by_role('heading',name='Authenticator & review access')).to_be_visible()
    expect(page.get_by_text('Project-review permission assigned',exact=True)).to_be_visible()
    # A required-action completion is not assumed to be a fresh OTP authentication.
    page.get_by_role('link',name='Verify MFA',exact=True).click()
    if page.locator('#username').is_visible() and page.locator('#username').get_attribute('readonly') is None:
        page.locator('#username').fill(cfg['reviewer']['username'])
    page.locator('#password').fill(cfg['reviewer']['password'])
    page.locator('#kc-login').click()
    expect(page.locator('#otp')).to_be_visible()
    page.locator('#otp').fill(code(seed,-2))
    page.locator('#kc-login').click()
    expect(page.locator('#otp')).to_be_visible()
    first=code(seed)
    page.locator('#otp').fill('000000' if first!='000000' else '111111')
    page.locator('#kc-login').click()
    expect(page.locator('#otp')).to_be_visible()
    # Avoid reusing the enrollment time-step if replay protection is enabled.
    while code(seed)==first:
        page.wait_for_timeout(500)
    verified_otp=code(seed)
    page.locator('#otp').fill(verified_otp)
    page.locator('#kc-login').click()
    page.wait_for_url(base+'/settings/security?mfa=verified',timeout=30000)
    print('MFA browser: provider verified the fresh factor',flush=True)
    page.wait_for_load_state('networkidle')
    verified=context.request.get(base+'/api/proxy/auth/me')
    assert verified.status==200
    assert verified.json()['reviewAccess']['mfaExpiresAt']
    expect(page.get_by_text('MFA verified for this session',exact=True)).to_be_visible()
    page.goto(base+'/reviews',wait_until='networkidle')
    card=page.locator('.mf-card-subtle').filter(has=page.get_by_text('MFA review target (short)',exact=True))
    card.get_by_label('Evidence reference').fill('synthetic-reviewed-evidence')
    with page.expect_response(lambda response:'/api/proxy/opportunities/admin/review' in response.url) as response:
        card.get_by_role('button',name='Approve Publisher & Evidence').click()
    assert response.value.status==200
    expect(page.get_by_text('Review decision saved.',exact=True)).to_be_visible()
    page.goto(base+'/settings/security',wait_until='networkidle')
    page.get_by_role('link',name='Set up recovery codes',exact=True).click()
    if page.locator('#username').is_visible() and page.locator('#username').get_attribute('readonly') is None:
        page.locator('#username').fill(cfg['reviewer']['username'])
    page.locator('#password').fill(cfg['reviewer']['password'])
    page.locator('#kc-login').click()
    expect(page.locator('#otp')).to_be_visible()
    while code(seed)==verified_otp:
        page.wait_for_timeout(500)
    page.locator('#otp').fill(code(seed))
    page.locator('#kc-login').click()
    expect(page.locator('#kc-recovery-codes-list')).to_be_visible()
    assert page.locator('#kc-recovery-codes-list li').count()>=8
    recovery_codes=page.locator('input[name="generatedRecoveryAuthnCodes"]').input_value().split(',')
    page.locator('#kcRecoveryCodesConfirmationCheck').check()
    page.locator('#saveRecoveryAuthnCodesBtn').click()
    page.wait_for_url(lambda url:url.startswith(base+'/settings/security'),timeout=30000)
    print('Provider-managed recovery-code enrollment PASS')
    def recovery_prompt():
        page.goto(base+'/api/auth/oidc/start?provider=keycloak',wait_until='networkidle')
        if page.locator('#username').is_visible() and page.locator('#username').get_attribute('readonly') is None:
            page.locator('#username').fill(cfg['reviewer']['username'])
        page.locator('#password').fill(cfg['reviewer']['password'])
        page.locator('#kc-login').click()
        if not page.locator('#recoveryCodeInput').is_visible():
            page.get_by_text(re.compile('try another way',re.I)).click()
            page.get_by_role('button',name=re.compile('recovery',re.I)).click()
        expect(page.locator('#recoveryCodeInput')).to_be_visible()
    previous_session=next(cookie['value'] for cookie in context.cookies(base) if cookie['name']=='mf_session')
    recovery_prompt()
    page.locator('#recoveryCodeInput').fill(recovery_codes[0])
    page.locator('#kc-login').click()
    page.wait_for_url(lambda url:url.startswith(base+'/settings/security') or url==base+'/',timeout=30000)
    probe=p.request.new_context()
    try:
        assert probe.get(base+'/api/proxy/auth/me',headers={'Cookie':'mf_session='+previous_session}).status==401
    finally:
        probe.dispose()
    recovered=context.request.get(base+'/api/proxy/auth/me')
    assert recovered.status==200 and not recovered.json()['reviewAccess']['mfaExpiresAt']
    assert context.request.post(base+'/api/proxy/opportunities/admin/review',data={'action':'LIST'}).status==403
    recovery_prompt()
    page.locator('#recoveryCodeInput').fill(recovery_codes[0])
    page.locator('#kc-login').click()
    expect(page.locator('#recoveryCodeInput')).to_be_visible()
    expect(page.get_by_text('Invalid recovery authentication code',exact=True)).to_be_visible()
    print('Provider recovery-code use and reuse rejection PASS')
    print('Real Keycloak enrollment, wrong-code rejection, step-up and approval browser PASS')
    context.close()
    browser.close()
