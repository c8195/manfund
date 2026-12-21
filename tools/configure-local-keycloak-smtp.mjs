import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Configures the local loopback Keycloak realm SMTP server to deliver verification and
 * password-reset emails to local Mailpit (port 1025), and enables Keycloak 26 native
 * Recovery Authentication Codes as an ALTERNATIVE 2FA step.
 *
 * Strictly loopback-only. Reads credentials from process.env or untracked .env.local in memory
 * and never prints passwords or tokens.
 */
function loadLocalEnv() {
  const env = { ...process.env };
  const envPath = resolve(process.cwd(), '.env.local');
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || m[1] in env) continue;
      let val = m[2];
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      env[m[1]] = val;
    }
  }
  return env;
}

function parseArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

async function main() {
  const env = loadLocalEnv();
  const issuerRaw = (env.OIDC_ISSUER || 'http://127.0.0.1:18080/realms/manfund').trim().replace(/\/+$/, '');
  const issuerMatch = /^(http:\/\/127\.0\.0\.1:\d+)\/realms\/([a-zA-Z0-9_-]+)$/.exec(issuerRaw);
  if (!issuerMatch) {
    throw new Error('OIDC_ISSUER must be a local loopback http://127.0.0.1:<port>/realms/<realm> URL.');
  }
  const [, origin, realm] = issuerMatch;
  const adminUser = (env.KC_BOOTSTRAP_ADMIN_USERNAME || '').trim();
  const adminPass = env.KC_BOOTSTRAP_ADMIN_PASSWORD || '';
  if (!adminUser || !adminPass) {
    throw new Error('Missing KC_BOOTSTRAP_ADMIN_USERNAME or KC_BOOTSTRAP_ADMIN_PASSWORD in env/.env.local.');
  }

  const smtpHost = parseArg('--smtp-host', 'host.docker.internal');
  const smtpPort = String(parseArg('--smtp-port', '1025'));
  if (!/^(host\.docker\.internal|127\.0\.0\.1|localhost|mailpit|manfund-mailpit)$/.test(smtpHost)) {
    throw new Error(`Refusing non-local SMTP host: ${smtpHost}`);
  }
  if (!/^\d{2,5}$/.test(smtpPort)) {
    throw new Error(`Invalid SMTP port: ${smtpPort}`);
  }

  const tokRes = await fetch(`${origin}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: adminUser,
      password: adminPass,
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!tokRes.ok) {
    throw new Error(`Keycloak admin login failed (HTTP ${tokRes.status}).`);
  }
  const { access_token: token } = await tokRes.json();
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  // 1. Read realm & update SMTP strictly to local Mailpit (zero TLS/auth for loopback sandbox)
  const realmRes = await fetch(`${origin}/admin/realms/${realm}`, { headers, signal: AbortSignal.timeout(5000) });
  if (!realmRes.ok) throw new Error(`Failed to read realm ${realm} (HTTP ${realmRes.status}).`);
  const realmJson = await realmRes.json();
  realmJson.smtpServer = {
    host: smtpHost,
    port: smtpPort,
    from: 'no-reply@manfund.local',
    fromDisplayName: 'MAN-FUND Local Sandbox',
    ssl: 'false',
    starttls: 'false',
    auth: 'false',
  };
  const updRealm = await fetch(`${origin}/admin/realms/${realm}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(realmJson),
    signal: AbortSignal.timeout(5000),
  });
  if (!updRealm.ok) throw new Error(`Failed to update SMTP settings (HTTP ${updRealm.status}).`);

  // 2. Enable native Keycloak 26 Recovery Authentication Codes inside browser conditional 2FA flow(s)
  let recoveryExecsUpdated = 0;
  const flowsRes = await fetch(`${origin}/admin/realms/${realm}/authentication/flows`, {
    headers,
    signal: AbortSignal.timeout(5000),
  });
  if (flowsRes.ok) {
    const flows = await flowsRes.json();
    for (const flow of flows) {
      if (!/browser/i.test(flow.alias || '')) continue;
      const execsRes = await fetch(
        `${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(flow.alias)}/executions`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (!execsRes.ok) continue;
      const execs = await execsRes.json();
      for (const exec of execs) {
        if (exec.providerId === 'auth-recovery-authn-code-form') {
          const configPath=exec.authenticationConfig ? `/authentication/config/${exec.authenticationConfig}` : `/authentication/executions/${exec.id}/config`;
          const configured=await fetch(`${origin}/admin/realms/${realm}${configPath}`,{method:exec.authenticationConfig?'PUT':'POST',headers,body:JSON.stringify({alias:'manfund-recovery-'+exec.id,config:{'default.reference.value':'recovery-code','default.reference.maxAge':'300'}}),signal:AbortSignal.timeout(5000)});
          if(!configured.ok) throw new Error('Recovery assertion configuration failed');
        }
        if (exec.displayName === 'Recovery Authentication Code Form' && exec.requirement === 'DISABLED') {
          const putExec = await fetch(
            `${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(flow.alias)}/executions`,
            {
              method: 'PUT',
              headers,
              body: JSON.stringify({ id: exec.id, requirement: 'ALTERNATIVE' }),
              signal: AbortSignal.timeout(5000),
            },
          );
          if (putExec.ok) recoveryExecsUpdated += 1;
        }
      }
    }
  }

  // 3. Ensure CONFIGURE_RECOVERY_AUTHN_CODES required action is enabled (non-default)
  let requiredActionEnabled = false;
  const raRes = await fetch(`${origin}/admin/realms/${realm}/authentication/required-actions/CONFIGURE_RECOVERY_AUTHN_CODES`, {
    headers,
    signal: AbortSignal.timeout(5000),
  });
  if (raRes.ok) {
    const ra = await raRes.json();
    if (!ra.enabled) {
      ra.enabled = true;
      const updRa = await fetch(`${origin}/admin/realms/${realm}/authentication/required-actions/CONFIGURE_RECOVERY_AUTHN_CODES`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(ra),
        signal: AbortSignal.timeout(5000),
      });
      requiredActionEnabled = updRa.ok;
    } else {
      requiredActionEnabled = true;
    }
  }

  // 4. Configure post-broker TOTP MFA flow for Google IdP so Google-federated accounts
  //    that enrolled a Keycloak authenticator actually get prompted for OTP and emit amr: ['otp'].
  let googlePostBrokerFlow = null;
  const idpRes = await fetch(`${origin}/admin/realms/${realm}/identity-provider/instances/google`, {
    headers,
    signal: AbortSignal.timeout(5000),
  });
  if (idpRes.ok) {
    const idp = await idpRes.json();
    const pbAlias = 'manfund-google-post-broker-mfa';
    const allFlows = await (await fetch(`${origin}/admin/realms/${realm}/authentication/flows`, {
      headers,
      signal: AbortSignal.timeout(5000),
    })).json();
    let pbFlow = allFlows.find(f => f.alias === pbAlias);
    if (!pbFlow) {
      const createFlow = await fetch(`${origin}/admin/realms/${realm}/authentication/flows`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          alias: pbAlias,
          description: 'Conditional TOTP MFA after Google broker login (emits amr: otp)',
          providerId: 'basic-flow',
          topLevel: true,
          builtIn: false,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!createFlow.ok) throw new Error(`Failed to create ${pbAlias} flow (HTTP ${createFlow.status}).`);
      const refreshed = await (await fetch(`${origin}/admin/realms/${realm}/authentication/flows`, {
        headers,
        signal: AbortSignal.timeout(5000),
      })).json();
      pbFlow = refreshed.find(f => f.alias === pbAlias);

      const addSub = await fetch(`${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(pbAlias)}/executions/flow`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          alias: 'manfund-google-conditional-2fa',
          type: 'basic-flow',
          provider: 'registration-page-form',
          description: 'Require OTP if user configured TOTP',
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!addSub.ok) throw new Error(`Failed to add conditional subflow (HTTP ${addSub.status}).`);
      const topExecs = await (await fetch(`${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(pbAlias)}/executions`, {
        headers,
        signal: AbortSignal.timeout(5000),
      })).json();
      const subExec = topExecs.find(e => e.displayName === 'manfund-google-conditional-2fa');
      if (subExec) {
        await fetch(`${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(pbAlias)}/executions`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ id: subExec.id, requirement: 'CONDITIONAL' }),
          signal: AbortSignal.timeout(5000),
        });
      }

      const subAlias = 'manfund-google-conditional-2fa';
      for (const [provider, req] of [
        ['conditional-user-configured', 'REQUIRED'],
        ['auth-otp-form', 'ALTERNATIVE'],
        ['auth-recovery-authn-code-form', 'ALTERNATIVE'],
      ]) {
        const addExec = await fetch(`${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(subAlias)}/executions/execution`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ provider }),
          signal: AbortSignal.timeout(5000),
        });
        if (!addExec.ok) throw new Error(`Failed to add ${provider} (HTTP ${addExec.status}).`);
        const curExecs = await (await fetch(`${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(subAlias)}/executions`, {
          headers,
          signal: AbortSignal.timeout(5000),
        })).json();
        const match = curExecs.find(e => e.providerId === provider);
        if (match) {
          await fetch(`${origin}/admin/realms/${realm}/authentication/flows/${encodeURIComponent(subAlias)}/executions`, {
            method: 'PUT',
            headers,
            body: JSON.stringify({ id: match.id, requirement: req }),
            signal: AbortSignal.timeout(5000),
          });
          if (provider === 'auth-otp-form' || provider === 'auth-recovery-authn-code-form') {
            const configPath=match.authenticationConfig ? `/authentication/config/${match.authenticationConfig}` : `/authentication/executions/${match.id}/config`;
            const configured=await fetch(`${origin}/admin/realms/${realm}${configPath}`, {
              method: match.authenticationConfig ? 'PUT' : 'POST',
              headers,
              body: JSON.stringify({
                alias: provider === 'auth-otp-form' ? 'manfund-google-otp-amr' : 'manfund-google-recovery-amr',
                config: { 'default.reference.value': provider === 'auth-otp-form' ? 'otp' : 'recovery-code', 'default.reference.maxAge': '300' },
              }),
              signal: AbortSignal.timeout(5000),
            });
            if(!configured.ok) throw new Error('Post-broker assertion configuration failed');
          }
        }
      }
    }
    if (idp.postBrokerLoginFlowAlias !== pbAlias) {
      idp.postBrokerLoginFlowAlias = pbAlias;
      const putIdp = await fetch(`${origin}/admin/realms/${realm}/identity-provider/instances/google`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(idp),
        signal: AbortSignal.timeout(5000),
      });
      if (!putIdp.ok) throw new Error(`Failed to bind postBrokerLoginFlowAlias on google IdP (HTTP ${putIdp.status}).`);
    }
    googlePostBrokerFlow = pbAlias;
  }

  console.log(JSON.stringify({
    status: 'CONFIGURED',
    realm,
    smtpHost,
    smtpPort,
    mailpitUi: 'http://127.0.0.1:8025',
    recoveryExecsUpdated,
    requiredActionEnabled,
    googlePostBrokerFlow,
  }));
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : 'Keycloak SMTP configuration failed.');
  process.exitCode = 1;
});
