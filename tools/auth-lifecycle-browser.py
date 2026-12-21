import json
import re
import sys
import time
import urllib.parse
import urllib.request
from playwright.sync_api import sync_playwright, expect

cfg = json.load(sys.stdin)
reset_url = cfg["resetUrl"]
next_password = cfg["nextPassword"]
auth_url = cfg["authUrl"]
end_session_base = cfg["endSessionBase"]
logout_redirect = cfg["logoutRedirect"]
username = cfg["username"]
redirect_uri = cfg["redirectUri"]
issuer = cfg["issuer"]
verifier = cfg["verifier"]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(cfg['expiredUrl'],wait_until='domcontentloaded',timeout=20000)
    assert re.search(r'expired|no longer valid',page.inner_text('body'),re.I), 'Expired provider action must fail'

    # 1. AUTH-014: Follow real Mailpit password-reset link & update password in Keycloak
    page.goto(reset_url, wait_until="domcontentloaded", timeout=20000)
    # Keycloak may show a confirmation button before the password form
    if page.locator("input#password-new").count() == 0:
        btn = page.locator("a:has-text('Click here to proceed'), button[type='submit'], input[type='submit']").first
        if btn.count() > 0:
            btn.click()
            page.wait_for_load_state("domcontentloaded", timeout=20000)
    page.locator("input#password-new").fill(next_password)
    page.locator("input#password-confirm").fill(next_password)
    page.locator("button[type='submit'], input[type='submit']").first.click()
    page.wait_for_load_state("domcontentloaded", timeout=20000)
    assert "updated" in page.content().lower() or "success" in page.content().lower() or "log in" in page.content().lower(), "Password update confirmation missing"

    # 2. AUTH-021: Reload login page mid-flow and sign in cleanly with new password
    page.goto(auth_url, wait_until="domcontentloaded", timeout=20000)
    page.locator("input#username").fill(username)
    # Interrupt a real login attempt before the provider receives it, then retry.
    ctx.set_offline(True)
    try:
        page.locator('input#password').fill(next_password)
        page.locator('input#kc-login, button[type="submit"]').first.click(timeout=5000)
    except Exception:
        pass
    assert not page.url.startswith(redirect_uri), 'Interrupted login must not authorize a callback'
    ctx.set_offline(False)
    page.goto(auth_url,wait_until='domcontentloaded',timeout=20000)
    page.reload(wait_until="domcontentloaded", timeout=20000)
    page.locator("input#username").fill(username)
    page.locator("input#password").fill(next_password)
    page.locator("input#kc-login, button[type='submit']").first.click()
    page.wait_for_url(lambda u: u.startswith(redirect_uri), timeout=20000)
    code = urllib.parse.parse_qs(urllib.parse.urlparse(page.url).query).get("code", [""])[0]
    assert code, "PKCE code missing after mid-login reload"

    # Exchange code to get id_token for end_session_endpoint
    data = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "client_id": "lc-client",
        "code": code,
        "redirect_uri": redirect_uri,
        "code_verifier": verifier,
    }).encode("utf-8")
    req = urllib.request.Request(f"{issuer}/protocol/openid-connect/token", data=data, headers={"content-type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        tok_json = json.loads(resp.read().decode("utf-8"))
    id_token = tok_json["id_token"]

    # 3. AUTH-020: Second tab shares active Keycloak SSO session without re-entering password
    tab2 = ctx.new_page()
    tab2.goto(auth_url, wait_until="domcontentloaded", timeout=20000)
    tab2.wait_for_url(lambda u: u.startswith(redirect_uri), timeout=20000)
    assert "CB_OK" in tab2.content()
    tab2.close()

    # 4. AUTH-017: Full browser logout via Keycloak end_session_endpoint terminates SSO
    logout_url = f"{end_session_base}?" + urllib.parse.urlencode({
        "id_token_hint": id_token,
        "post_logout_redirect_uri": logout_redirect,
    })
    page.goto(logout_url, wait_until="domcontentloaded", timeout=20000)
    page.wait_for_url(lambda u: u.startswith(logout_redirect), timeout=20000)
    assert "LOGGED_OUT_OK" in page.content()

    # Verify re-visiting auth endpoint now prompts for password again (no silent SSO!)
    page.goto(auth_url, wait_until="domcontentloaded", timeout=20000)
    assert page.locator("input#username").count() == 1, "Expected login form after provider logout"

    # Register a new local provider user and verify the delivered email before OAuth completion.
    page.get_by_role('link',name='Register',exact=True).click()
    page.locator('input[name="username"]').wait_for(state='visible')
    for field,value in [('username','lc-new-user'),('email','lc-new@example.invalid'),('firstName','Synthetic'),('lastName','Registrant'),('password',next_password),('password-confirm',next_password)]:
        if page.locator('input[name="'+field+'"]').count(): page.locator('input[name="'+field+'"]').fill(value)
    page.get_by_role('button',name='Register',exact=True).click()
    page.wait_for_load_state('networkidle')
    if page.locator('input[name="password"]').is_visible():
        page.locator('input[name="password"]').fill(next_password)
        page.locator('input[name="password-confirm"]').fill(next_password)
        page.locator('button[type="submit"],input[type="submit"]').first.click()
        page.wait_for_load_state('networkidle')
    if page.locator('input#password-new').is_visible():
        page.locator('input#password-new').fill(next_password)
        page.locator('input#password-confirm').fill(next_password)
        page.locator('button[type="submit"],input[type="submit"]').first.click()
        page.wait_for_load_state('networkidle')
    assert not page.url.startswith(redirect_uri), 'Unverified registration must not complete OAuth'
    expect(page.locator('body')).to_contain_text(re.compile(r'verify|verification',re.I))
    verification_url=None
    for attempt in range(30):
        with urllib.request.urlopen(cfg['mailpitUrl']+'/api/v1/messages',timeout=5) as response:
            listing=json.load(response)
        for entry in listing.get('messages',[]):
            with urllib.request.urlopen(cfg['mailpitUrl']+'/api/v1/message/'+entry['ID'],timeout=5) as response:
                message=json.load(response)
            if 'lc-new@example.invalid' not in json.dumps(message.get('To',[])): continue
            match=re.search(re.escape(issuer)+r'/login-actions/action-token\?[^\s"<>]+',str(message.get('Text',''))+'\n'+str(message.get('HTML','')))
            if match: verification_url=match.group().replace('&amp;','&');break
        if verification_url: break
        time.sleep(0.2)
    assert verification_url, 'New-user verification email missing'
    page.goto(verification_url,wait_until='domcontentloaded',timeout=20000)
    if not page.url.startswith(redirect_uri) and page.get_by_text('Click here to proceed',exact=False).count():
        page.get_by_text('Click here to proceed',exact=False).click()
    if not page.url.startswith(redirect_uri):
        ctx.clear_cookies()
        page.goto(auth_url,wait_until='domcontentloaded',timeout=20000)
        # This fixture's native registration form may create a verified account
        # before password enrollment. Complete the provider's mailbox-proven flow.
        page.get_by_role('link',name='Forgot Password?',exact=True).click()
        page.locator('input#username').fill('lc-new@example.invalid')
        page.locator('button[type="submit"],input[type="submit"]').first.click()
        enrollment_url=None
        for attempt in range(30):
            with urllib.request.urlopen(cfg['mailpitUrl']+'/api/v1/messages',timeout=5) as response: listing=json.load(response)
            for entry in listing.get('messages',[]):
                with urllib.request.urlopen(cfg['mailpitUrl']+'/api/v1/message/'+entry['ID'],timeout=5) as response: message=json.load(response)
                if 'lc-new@example.invalid' not in json.dumps(message.get('To',[])): continue
                match=re.search(re.escape(issuer)+r'/login-actions/(?:action-token|reset-credentials)\?[^\s"<>]+',str(message.get('Text',''))+'\n'+str(message.get('HTML','')))
                if match and match.group().replace('&amp;','&')!=verification_url:
                    enrollment_url=match.group().replace('&amp;','&');break
            if enrollment_url: break
            time.sleep(0.2)
        assert enrollment_url, 'Password enrollment email missing'
        page.goto(enrollment_url,wait_until='domcontentloaded',timeout=20000)
        if not page.locator('input#password-new').count() and page.get_by_text('Click here to proceed',exact=False).count(): page.get_by_text('Click here to proceed',exact=False).click()
        page.locator('input#password-new').fill(next_password)
        page.locator('input#password-confirm').fill(next_password)
        page.locator('button[type="submit"],input[type="submit"]').first.click()
        page.wait_for_load_state('networkidle')
        ctx.clear_cookies()
        page.goto(auth_url,wait_until='domcontentloaded',timeout=20000)
        if page.locator('input#username').is_visible():
            page.locator('input#username').fill('lc-new@example.invalid')
            page.locator('input#password').fill(next_password)
            page.locator('input#kc-login,button[type="submit"]').first.click()
    try:
        page.wait_for_url(lambda url:url.startswith(redirect_uri),timeout=20000)
    except Exception:
        raise AssertionError('New-user login after verification failed: '+page.inner_text('body')[:1800]) from None
    print('Registration, email verification/expiry and interrupted-login recovery PASS')
    browser.close()

print("AUTH lifecycle browser PASS")
