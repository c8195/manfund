import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { isReleaseServiceMode, resolveServiceUrl } from '../platform/service-discovery.mjs';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { normalizeEmail } from './email-verification.mjs';
import { createConsentGate } from './age-consent.mjs';
import { providerMfa } from './provider-mfa.mjs';

const digest = value => createHash('sha256').update(value).digest();
const secret = () => randomBytes(24).toString('base64url');
const unavailable = [503, { error: 'AUTH_UNAVAILABLE' }];
class Denied extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

function email(value, { allowReal = false } = {}) {
  if (typeof value !== 'string') throw new Denied('INVALID_EMAIL');
  if (!allowReal && !/@example[.]invalid$/i.test(value)) throw new Denied('SYNTHETIC_ONLY');
  try { return normalizeEmail(value); } catch { throw new Denied('INVALID_EMAIL'); }
}

function phoneForMode(value, { allowReal = false } = {}) {
  if (typeof value !== 'string') throw new Denied('INVALID_PHONE');
  const trimmed = value.trim();
  if (allowReal) {
    if (!/^\+[1-9][0-9]{7,14}$/.test(trimmed)) throw new Denied('INVALID_PHONE');
    return trimmed;
  }
  if (!/^[+]91000000[0-9]{4}$/.test(trimmed)) throw new Denied('SYNTHETIC_ONLY');
  return trimmed;
}

function status(a) {
  if (!a.email_verified_at) return 'INCOMPLETE_EMAIL_REQUIRED';
  return a.phone_verified_at ? 'CONTACTS_VERIFIED' : 'INCOMPLETE_PHONE_REQUIRED';
}

function snapshot(a, binding) {
  return {
    accountId: a.id, email: a.email_normalized, status: status(a),
    emailVerifiedAt: a.email_verified_at?.getTime() ?? null,
    phoneVerifiedAt: a.phone_verified_at?.getTime() ?? null,
    externalIdentity: { issuer: binding.issuer, subject: binding.subject, audience: binding.audience,
      subjectExpiresAt: binding.subject_expires_at.getTime() },
  };
}

async function accountProgress(client, account, binding) {
  let handle=null;
  let hasProfile=false;
  await client.query('SAVEPOINT mf_profile_stage');
  try {
    const reg=(await client.query("SELECT to_regclass('mf_profile.handle_reservation') AS h, to_regclass('mf_profile.person_profile') AS p")).rows[0];
    if(reg?.h && reg?.p) {
      handle=(await client.query('SELECT handle_canonical FROM mf_profile.handle_reservation WHERE account_id=$1',[account.id])).rows[0]?.handle_canonical ?? null;
      hasProfile=(await client.query('SELECT 1 FROM mf_profile.person_profile WHERE account_id=$1',[account.id])).rowCount>0;
    }
    await client.query('RELEASE SAVEPOINT mf_profile_stage');
  } catch(error) {
    await client.query('ROLLBACK TO SAVEPOINT mf_profile_stage');
    await client.query('RELEASE SAVEPOINT mf_profile_stage');
    // A failed read must not masquerade as an empty profile and restart setup.
    throw error;
  }
  const base=snapshot(account,binding);
  const ageEligible=Boolean(account.age_eligible);
  const stage=base.status==='INCOMPLETE_EMAIL_REQUIRED'?'NEEDS_EMAIL_VERIFY'
    :base.status==='INCOMPLETE_PHONE_REQUIRED'?'NEEDS_PHONE_OTP'
    :!ageEligible?'NEEDS_CONSENT':!handle?'NEEDS_ONBOARDING':!hasProfile?'NEEDS_PROFILE':'READY';
  return {...base,ageEligible,handle,hasHandle:Boolean(handle),hasProfile,stage};
}

// Never send a successful HTTP response until the transaction has committed.
// `options.deliveryAdapter` defines the provider-neutral contact verification interface:
//   - sendEmailChallenge({ accountId, email, token, challengeId, expiresAt, purpose }) -> { accepted: boolean, providerRef?: string }
//   - sendPhoneOtp({ accountId, phone, code, challengeId, expiresAt, purpose }) -> { accepted: boolean, providerRef?: string }
// In release profiles without a configured adapter, email/change and otp/issue fail closed with 503 VERIFICATION_UNAVAILABLE.
export async function postgresAuth(pool, request, options = {}) {
  if (!pool) return unavailable;
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL search_path = pg_catalog, mf_identity");
    await client.query("SET LOCAL statement_timeout = '3s'");
    const guard = await client.query(`SELECT ${databaseIdentityGuardSql()}
      AND current_user='mf_auth' AND bool_and(row_security_active(name::regclass)) AS ok
      FROM unnest(ARRAY['account','external_identity','session','email_challenge','phone_challenge',
        'mfa_assertion','security_event','consent_event','officer_grant','review_case']) AS name`);
    if (!guard.rows[0]?.ok) throw new Denied('AUTH_UNAVAILABLE', 503);
    const result = await dispatch(client, request, options);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    if (error instanceof Denied) return [error.status, { error: error.message }];
    if (error.code === '23505' && error.constraint === 'external_identity_pkey') {
      return [400, { error: 'DUPLICATE_EXTERNAL_IDENTITY' }];
    }
    return unavailable;
  } finally {
    client?.release(discard);
  }
}

async function dispatch(client, { route, token, body, target, bridgeSecretHeader }, options = {}) {
  const deliveryAdapter = options?.deliveryAdapter ?? null;
  const query = (sql, ...args) => client.query(sql, args);
  const one = async (sql, ...args) => (await query(sql, ...args)).rows[0];
  const register = route === 'register';
  const oidcLogin = route === 'oidc/local-login';
  let id;
  let binding;
  let account;
  if (oidcLogin) {
    const releaseMode = isReleaseServiceMode();
    const expectedSecret = process.env.OIDC_BRIDGE_SECRET?.trim() ?? '';
    const allowedIssuer = (process.env.OIDC_ISSUER?.trim() ?? '').replace(/\/+$/, '');
    const allowedAudience = process.env.OIDC_CLIENT_ID?.trim() || 'manfund-web';
    if (!expectedSecret || !allowedIssuer) throw new Denied('FORBIDDEN', 403);
    if (releaseMode && expectedSecret.length < 32) throw new Denied('FORBIDDEN', 403);
    if (releaseMode) {
      try {
        resolveServiceUrl('oidc', { env: { ...process.env, OIDC_ISSUER: allowedIssuer } });
      } catch {
        throw new Denied('FORBIDDEN', 403);
      }
    }
    const a = Buffer.from(String(bridgeSecretHeader ?? ''), 'utf8');
    const b = Buffer.from(expectedSecret, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Denied('FORBIDDEN', 403);
    const issuer = String(body.issuer ?? '').trim().replace(/\/+$/, '');
    const subject = String(body.subject ?? '').trim();
    const audience = String(body.audience ?? '').trim();
    if (issuer !== allowedIssuer || audience !== allowedAudience || !subject || subject.length > 200) {
      throw new Denied('INVALID_OIDC_IDENTITY', 400);
    }
    let normalizedEmail;
    try { normalizedEmail = normalizeEmail(String(body.email ?? '')); }
    catch { throw new Denied('INVALID_EMAIL', 400); }
    const subjectExpiresAt=body.subjectExpiresAt ?? Date.now()+3600000;
    if(!Number.isSafeInteger(subjectExpiresAt) || subjectExpiresAt<=Date.now()) throw new Denied('INVALID_OIDC_IDENTITY',400);
    // Decouple authenticated app session lifetime from short (often 300s) OIDC ID token exp,
    // while still strictly validating the ID token is unexpired at login time and keeping MFA assertions capped at 5 minutes.
    const rawTtlSec = Number(process.env.MANFUND_SESSION_TTL_SECONDS || 0);
    const sessionTtlMs = Number.isFinite(rawTtlSec) && rawTtlSec >= 300
      ? Math.min(Math.floor(rawTtlSec), 86400) * 1000
      : 8 * 3600000;
    const assertionExpiry=new Date(Math.max(subjectExpiresAt,Date.now()+sessionTtlMs));

    await query("SELECT set_config('manfund.oidc_issuer',$1,true)", issuer);
    await query("SELECT set_config('manfund.oidc_subject',$1,true)", subject);
    const existing = await one('SELECT account_id, issuer, subject, audience, subject_expires_at FROM external_identity WHERE issuer=$1 AND subject=$2', issuer, subject);
    if (existing) {
      id = existing.account_id;
      await query("SELECT set_config('manfund.account_id',$1,true)", id);
      account = await one('SELECT * FROM account WHERE id=$1 FOR UPDATE', id);
      if (!account || account.lifecycle_status !== 'ACTIVE') throw new Denied('FORBIDDEN', 403);
      if (body.emailVerified === true && !account.email_verified_at && account.email_normalized === normalizedEmail) {
        account = await one('UPDATE account SET email_verified_at=clock_timestamp() WHERE id=$1 RETURNING *', id);
      }
      if(existing.audience!==audience) throw new Denied('INVALID_OIDC_IDENTITY',400);
      binding = await one(`UPDATE external_identity SET subject_expires_at=$3
        WHERE issuer=$1 AND subject=$2 RETURNING *`,issuer,subject,assertionExpiry);
    } else {
      id = randomUUID();
      await query("SELECT set_config('manfund.account_id',$1,true)", id);
      account = await one(
        `INSERT INTO account(id,email_normalized,email_verified_at)
         VALUES ($1,$2,CASE WHEN $3 THEN clock_timestamp() ELSE NULL END) RETURNING *`,
        id, normalizedEmail, body.emailVerified === true,
      );
      binding = await one(
        `INSERT INTO external_identity(issuer,subject,audience,account_id,subject_expires_at)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        issuer, subject, audience, id, assertionExpiry,
      );
      await query('INSERT INTO security_event(account_id,event_type,summary) VALUES ($1,$2,$2)', id, 'identity.linked');
    }
    if (body.recovered === true) {
      await query('SELECT mf_identity.revoke_all_sessions()');
      account = await one('SELECT * FROM account WHERE id=$1', id);
    }
    const sessToken = secret();
    const sessionId = randomUUID();
    const expiresAt = Date.now() + sessionTtlMs;
    const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim() ? body.deviceId.trim().slice(0, 64) : 'keycloak-oidc';
    const ipMasked = typeof body.ipMasked === 'string'
      ? body.ipMasked.replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, 64) || null
      : null;
    const userAgentSummary = typeof body.userAgentSummary === 'string'
      ? body.userAgentSummary.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 128) || null
      : null;
    const hasSessionMetaCols = Boolean(
      (await one(
        `SELECT 1 AS ok FROM pg_catalog.pg_attribute
         WHERE attrelid = 'mf_identity.session'::regclass
           AND attname IN ('ip_masked', 'user_agent_summary')
           AND NOT attisdropped
         HAVING count(*) = 2`,
      ))?.ok,
    );
    if (hasSessionMetaCols) {
      await query(
        `INSERT INTO session(id,account_id,issuer,subject,audience,expires_at,token_sha256,device_id,epoch,ip_masked,user_agent_summary)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        sessionId, id, binding.issuer, binding.subject, binding.audience,
        new Date(expiresAt), digest(sessToken), deviceId, account.revocation_epoch, ipMasked, userAgentSummary,
      );
    } else {
      await query(
        `INSERT INTO session(id,account_id,issuer,subject,audience,expires_at,token_sha256,device_id,epoch)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        sessionId, id, binding.issuer, binding.subject, binding.audience,
        new Date(expiresAt), digest(sessToken), deviceId, account.revocation_epoch,
      );
    }
    await query('INSERT INTO security_event(account_id,event_type,summary) VALUES ($1,$2,$2)', id, 'login.succeeded');
    if (!releaseMode) {
      await query('SELECT mf_identity.apply_local_reviewer($1)',digest(sessToken));
    }
    const mfa=providerMfa({amr:body.mfa?.amr,auth_time:body.mfa?.verifiedAt/1000});
    if(mfa) {
      await query(`INSERT INTO mfa_assertion(id,account_id,session_id,issuer,subject,audience,amr,verified_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,randomUUID(),id,sessionId,binding.issuer,binding.subject,binding.audience,mfa.amr,new Date(mfa.verifiedAt),new Date(Math.min(expiresAt,mfa.verifiedAt+300000)));
      await query('INSERT INTO security_event(account_id,event_type,summary) VALUES ($1,$2,$2)',id,'mfa.verified');
    }
    return [200, {
      account: await accountProgress(client, account, binding),
      session: { sessionId, accountId: id, deviceId, token: sessToken, expiresAt, elevated: false, epoch: account.revocation_epoch },
    }];
  }
  if (register) {
    id = randomUUID();
  } else {
    if (!token) throw new Denied('SESSION_REQUIRED', 401);
    await query("SELECT set_config('manfund.bearer_hash',$1,true)", digest(token).toString('hex'));
    const session = await one('SELECT account_id FROM session WHERE token_sha256=$1', digest(token));
    if (!session) throw new Denied('SESSION_REQUIRED', 401);
    id = session.account_id;
  }
  await query("SELECT set_config('manfund.account_id',$1,true)", id);

  const event = type => query('INSERT INTO security_event(account_id,event_type,summary) VALUES ($1,$2,$2)', id, type);
  const challenge = async () => {
    const token = secret();
    const challengeId = randomUUID();
    const expiresAt = Date.now() + 900000;
    await query(`INSERT INTO email_challenge(id,account_id,email_normalized,token_sha256,expires_at)
      VALUES ($1,$2,$3,$4,$5)`, challengeId, id, account.email_normalized, digest(token), new Date(expiresAt));
    return { challengeId, token, expiresAt };
  };
  const issueSession = async deviceId => {
    const token = secret();
    const sessionId = randomUUID();
    const expiresAt = Math.min(Date.now() + 3600000, binding.subject_expires_at.getTime());
    await query(`INSERT INTO session(id,account_id,issuer,subject,audience,expires_at,token_sha256,device_id,epoch)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, sessionId,id,binding.issuer,binding.subject,binding.audience,
      new Date(expiresAt),digest(token),deviceId,account.revocation_epoch);
    await event('login.succeeded');
    return { sessionId, accountId: id, deviceId, token, expiresAt, elevated: false, epoch: account.revocation_epoch };
  };

  if (register) {
    if (isReleaseServiceMode()) throw new Denied('FORBIDDEN', 403);
    const { issuer, subject, audience } = body;
    if (issuer !== 'https://idp.synthetic.invalid/realms/manfund' || audience !== 'manfund-web-synthetic' ||
        typeof subject !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(subject)) throw new Denied('SYNTHETIC_ONLY');
    account = await one('INSERT INTO account(id,email_normalized) VALUES ($1,$2) RETURNING *', id,email(body.email));
    binding = await one(`INSERT INTO external_identity(issuer,subject,audience,account_id,subject_expires_at)
      VALUES ($1,$2,$3,$4,clock_timestamp()+interval '1 hour') RETURNING *`, issuer,subject,audience,id);
    await event('identity.linked');
    return [201, { account: snapshot(account,binding), challenge: await challenge(), session: await issueSession('registration') }];
  }

  // Serialize mutations per account. Re-read the session after acquiring the lock.
  account = await one('SELECT * FROM account WHERE id=$1 FOR UPDATE', id);
  binding = await one(`SELECT s.id,s.issuer,s.subject,s.audience,e.subject_expires_at
    FROM session s JOIN external_identity e USING (account_id,issuer,subject,audience)
    WHERE s.account_id=$1 AND s.token_sha256=$2 AND s.revoked_at IS NULL AND s.epoch=$3
      AND s.expires_at>clock_timestamp() AND e.subject_expires_at>clock_timestamp()`, id,digest(token),account?.revocation_epoch);
  if (!binding || account.lifecycle_status !== 'ACTIVE') throw new Denied('SESSION_REQUIRED',401);
  if (body.accountId !== undefined && body.accountId !== id) throw new Denied('FORBIDDEN',403);

  switch (route) {
    case 'me': {
      const hasSessionMetaCols = Boolean(
        (await one(
          `SELECT 1 AS ok FROM pg_catalog.pg_attribute
           WHERE attrelid = 'mf_identity.session'::regclass
             AND attname IN ('ip_masked', 'user_agent_summary')
             AND NOT attisdropped
           HAVING count(*) = 2`,
        ))?.ok,
      );
      const sessions = await query(
        hasSessionMetaCols
          ? `SELECT id, device_id, created_at, expires_at, ip_masked, user_agent_summary
             FROM session WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp()
             ORDER BY created_at DESC LIMIT 20`
          : `SELECT id, device_id, created_at, expires_at
             FROM session WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp()
             ORDER BY created_at DESC LIMIT 20`,
        id,
      );
      return [200, {
        ...await accountProgress(client, account, binding),
        reviewAccess: await one(`SELECT
          (SELECT max(expires_at) FROM mf_profile.admin_capability WHERE account_id=$1 AND capability='opportunities' AND starts_at<=clock_timestamp() AND expires_at>clock_timestamp()) AS "grantExpiresAt",
          (SELECT max(expires_at) FROM mfa_assertion WHERE account_id=$1 AND session_id=$2 AND revoked_at IS NULL AND verified_at<=clock_timestamp() AND expires_at>clock_timestamp() AND amr && ARRAY['totp','mfa']) AS "mfaExpiresAt"`,id,binding.id),
        currentSessionId: binding.id,
        sessions: sessions.rows.map(s => ({
          sessionId: s.id,
          deviceId: s.device_id,
          createdAt: s.created_at.getTime(),
          expiresAt: s.expires_at.getTime(),
          isCurrent: s.id === binding.id,
          ipMasked: s.ip_masked ?? null,
          userAgentSummary: s.user_agent_summary ?? null,
        })),
      }];
    }
    case 'email/change': {
      const releaseMode = isReleaseServiceMode();
      const sendEmailFn = typeof deliveryAdapter?.sendEmailChallenge === 'function'
        ? deliveryAdapter.sendEmailChallenge
        : null;
      if (releaseMode && !sendEmailFn) {
        throw new Denied('VERIFICATION_UNAVAILABLE', 503);
      }
      const allowReal = releaseMode || Boolean(sendEmailFn);
      const nextEmail = email(body.newEmail, { allowReal });
      await query('UPDATE email_challenge SET revoked_at=now() WHERE account_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL', id);
      account = await one('UPDATE account SET email_normalized=$2,email_verified_at=NULL WHERE id=$1 RETURNING *', id, nextEmail);
      const issued = await challenge();
      if (sendEmailFn) {
        let delivery;
        try {
          delivery = await sendEmailFn({
            accountId: id,
            email: nextEmail,
            token: issued.token,
            challengeId: issued.challengeId,
            expiresAt: issued.expiresAt,
            purpose: 'EMAIL_CHANGE',
          });
        } catch {
          throw new Denied('VERIFICATION_UNAVAILABLE', 503);
        }
        if (!delivery?.accepted) {
          throw new Denied('VERIFICATION_UNAVAILABLE', 503);
        }
        return [200, {
          ...snapshot(account, binding),
          challenge: {
            challengeId: issued.challengeId,
            expiresAt: issued.expiresAt,
            delivery: 'SENT',
            ...(delivery.providerRef ? { providerRef: String(delivery.providerRef) } : {}),
          },
        }];
      }
      return [200, { ...snapshot(account, binding), challenge: issued }];
    }
    case 'email/verify': {
      if (typeof body.token !== 'string' || !await one(`UPDATE email_challenge SET consumed_at=clock_timestamp()
        WHERE account_id=$1 AND token_sha256=$2 AND email_normalized=$3 AND consumed_at IS NULL
        AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING id`,id,digest(body.token),account.email_normalized)) {
        throw new Denied('INVALID_CHALLENGE');
      }
      account = await one('UPDATE account SET email_verified_at=clock_timestamp() WHERE id=$1 RETURNING *',id);
      return [200,snapshot(account,binding)];
    }
    case 'otp/issue':
    case 'otp/verify': {
      const { purpose, phone } = body;
      if (!['REGISTRATION','STEP_UP'].includes(purpose)) throw new Denied('INVALID_PURPOSE',403);
      if (route === 'otp/issue') {
        const releaseMode = isReleaseServiceMode();
        const sendOtpFn = typeof deliveryAdapter?.sendPhoneOtp === 'function'
          ? deliveryAdapter.sendPhoneOtp
          : null;
        if (releaseMode && !sendOtpFn) {
          throw new Denied('VERIFICATION_UNAVAILABLE', 503);
        }
        const allowReal = releaseMode || Boolean(sendOtpFn);
        const normalizedPhone = phoneForMode(phone, { allowReal });
        // MF-016: Real rolling-window rate limit wired directly into OTP challenge issuance (fails closed at 429).
        const rl = (await one(`SELECT mf_governance.check_rate_limit('otp_issue', $1, 8, 60) AS data`, `acct:${id}`))?.data;
        if (rl && !rl.allowed) throw new Denied('RATE_LIMITED', 429);
        await query(`UPDATE phone_challenge SET revoked_at=now() WHERE account_id=$1 AND purpose=$2
          AND consumed_at IS NULL AND revoked_at IS NULL`,id,purpose);
        const challengeId = randomUUID();
        const code = String(randomInt(1000000)).padStart(6,'0');
        const expiresAt = Date.now() + 300000;
        await query(`INSERT INTO phone_challenge(id,account_id,phone_sha256,purpose,code_sha256,expires_at)
          VALUES ($1,$2,$3,$4,$5,$6)`,challengeId,id,digest(normalizedPhone).toString('hex'),purpose,digest(challengeId + code),new Date(expiresAt));
        if (sendOtpFn) {
          let delivery;
          try {
            delivery = await sendOtpFn({
              accountId: id,
              phone: normalizedPhone,
              code,
              challengeId,
              expiresAt,
              purpose,
            });
          } catch {
            throw new Denied('VERIFICATION_UNAVAILABLE', 503);
          }
          if (!delivery?.accepted) {
            throw new Denied('VERIFICATION_UNAVAILABLE', 503);
          }
          return [201, {
            challengeId,
            purpose,
            expiresAt,
            delivery: 'SENT',
            ...(delivery.providerRef ? { providerRef: String(delivery.providerRef) } : {}),
          }];
        }
        return [201,{ challengeId, purpose, code, expiresAt }];
      }
      const active = await one(`SELECT id,attempts FROM phone_challenge WHERE account_id=$1 AND purpose=$2
        AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp()`,id,purpose);
      if (!active) throw new Denied('INVALID_CHALLENGE');
      if (active.attempts >= 3) throw new Denied('RETRY_CAP_EXCEEDED');
      const match = await one(`UPDATE phone_challenge SET consumed_at=clock_timestamp()
        WHERE id=$1 AND code_sha256=$2 AND expires_at>clock_timestamp() RETURNING consumed_at`,
        active.id,digest(active.id + (typeof body.code === 'string' ? body.code : '')));
      if (!match) {
        // Wrong attempts must commit even though the HTTP result is a rejection.
        await query('UPDATE phone_challenge SET attempts=attempts+1 WHERE id=$1',active.id);
        return [400,{ error: active.attempts === 2 ? 'RETRY_CAP_EXCEEDED' : 'INVALID_CODE' }];
      }
      if (purpose === 'REGISTRATION') {
        account = await one('UPDATE account SET phone_verified_at=$2 WHERE id=$1 RETURNING *',id,match.consumed_at);
      }
      return [200,{ verified: true, challengeId: active.id, purpose, verifiedAt: match.consumed_at.getTime(), status: status(account) }];
    }
    case 'consent': {
      let state;
      try { state = createConsentGate().recordEligibilityAndConsent({ ...body, accountId: id, now: Date.now() }); }
      catch { throw new Denied('INVALID_CONSENT_RECORD'); }
      for (const choice of state.choices) {
        await query(`INSERT INTO consent_event(id,account_id,purpose,notice_version,granted,recorded_at)
          VALUES ($1,$2,$3,$4,$5,$6)`,randomUUID(),id,choice.purpose,choice.noticeVersion,choice.granted,new Date(choice.recordedAt));
      }
      await query('UPDATE account SET age_eligible=$2 WHERE id=$1',id,state.ageEligible);
      return [200,state];
    }
    case 'session/revoke-all': {
      await query('SELECT mf_identity.revoke_all_sessions()');
      return [200,{revoked:true}];
    }
    case 'session/revoke': {
      if (body.current === true) {
        await query('UPDATE session SET revoked_at=now() WHERE account_id=$1 AND id=$2 AND revoked_at IS NULL', id, binding.id);
        await event('session.revoked');
        return [200, { revoked: true }];
      }
      const { deviceId } = body;
      if (typeof deviceId !== 'string' || !deviceId.trim() || deviceId.includes('\0')) throw new Denied('INVALID_SESSION_BINDING');
      await query('UPDATE session SET revoked_at=now() WHERE account_id=$1 AND device_id=$2 AND revoked_at IS NULL', id, deviceId);
      await event('session.revoked');
      return [200, { revoked: true }];
    }
    case 'session/signin': {
      const { deviceId } = body;
      if (typeof deviceId !== 'string' || !deviceId.trim() || deviceId.includes('\0')) throw new Denied('INVALID_SESSION_BINDING');
      if (!account.age_eligible || status(account) !== 'CONTACTS_VERIFIED') throw new Denied('FORBIDDEN',403);
      await query('UPDATE session SET revoked_at=now() WHERE account_id=$1 AND (id=$2 OR device_id=$3) AND revoked_at IS NULL',id,binding.id,deviceId);
      return [201,await issueSession(deviceId)];
    }
    case 'security-events': {
      if (target !== id) throw new Denied('FORBIDDEN_SECURITY_HISTORY',403);
      const { rows } = await query(`SELECT seq,event_type,occurred_at,row_number() OVER (ORDER BY seq) AS n,
        count(*) OVER () AS total FROM security_event WHERE account_id=$1 ORDER BY seq LIMIT 20`,id);
      return [200,{ total: Number(rows[0]?.total ?? 0), events: rows.map(e => ({
        id: String(e.seq), seq: Number(e.n), accountId: id, type: e.event_type, summary: e.event_type,
        metadata: {}, occurredAt: e.occurred_at.getTime(),
      })) }];
    }
    case 'cases/claim': {
      if (body.officerId !== undefined && body.officerId !== id) throw new Denied('FORBIDDEN',403);
      if (typeof body.caseId !== 'string' || !body.caseId.trim() || body.caseId.includes('\0')) {
        throw new Denied('INVALID_CASE',400);
      }
      const valid = await one(`SELECT 1 FROM mfa_assertion WHERE session_id=$1 AND account_id=$2
        AND issuer=$3 AND subject=$4 AND audience=$5 AND revoked_at IS NULL AND expires_at>clock_timestamp()
        AND verified_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()
        AND amr && ARRAY['otp','totp','hwk','mfa']`,binding.id,id,binding.issuer,binding.subject,binding.audience);
      if (!valid) throw new Denied('FORBIDDEN',403);
      const row = await one(`UPDATE review_case c SET assigned_officer_id=$1,purpose=g.purpose,grant_expires_at=g.expires_at
        FROM officer_grant g WHERE c.id=$2 AND g.case_id=c.id AND c.assigned_officer_id IS NULL RETURNING c.id`,id,body.caseId);
      if (row) return [200,{ status: 'CLAIMED', caseId: row.id, officerId: id }];
      if (!await one('SELECT id FROM review_case WHERE id=$1',body.caseId)) throw new Denied('FORBIDDEN',403);
      return [200,{ status: 'ALREADY_CLAIMED', caseId: body.caseId }];
    }
    default: return [404,{ error: 'NOT_FOUND' }];
  }
}
