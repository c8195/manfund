import { approvedReelUrl } from './reel-url.mjs';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { sanitizeLinks } from './profiles.mjs';
import { createOnboardingWizard } from './onboarding.mjs';
import { createContextualHelp } from './contextual-help.mjs';
import { createBadgesAndTaxonomy } from './badges-taxonomy.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { normalizeHandle } from './handles.mjs';
import { CRAFT_DEPARTMENTS, projectPublicCraftAttributes, validateCraftAttributes } from './craft-schemas.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();
const unavailable = [503, { error: 'PROFILE_UNAVAILABLE' }];

class Denied extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
}

/**
 * PostgreSQL RLS-backed profile/handle/portfolio adapter for B04.
 * Mirrors postgres-auth.mjs transaction, role, and row-security guards.
 */
export async function postgresProfile(pool, request) {
  if (!pool) return unavailable;
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_profile, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");
    const guard = await client.query(`SELECT ${databaseIdentityGuardSql()}
      AND current_user='mf_auth'
      AND row_security_active('mf_identity.account'::regclass)
      AND row_security_active('mf_identity.session'::regclass)
      AND row_security_active('mf_profile.handle_reservation'::regclass)
      AND row_security_active('mf_identity.external_identity'::regclass)
      AND row_security_active('mf_profile.retired_handle'::regclass)
      AND row_security_active('mf_profile.onboarding_step'::regclass)
      AND row_security_active('mf_profile.support_request'::regclass)
      AND row_security_active('mf_uploads.media_object'::regclass)
      AND row_security_active('mf_profile.portfolio_item'::regclass)
      AND row_security_active('mf_profile.person_profile'::regclass)
      AND row_security_active('mf_profile.taxonomy_node'::regclass)
      AND row_security_active('mf_profile.profile_craft_detail'::regclass)
      AND row_security_active('mf_profile.availability'::regclass)
      AND row_security_active('mf_profile.safety_block'::regclass)
      AND row_security_active('mf_profile.account_skill'::regclass)
      AND row_security_active('mf_profile.credential'::regclass)
      AND row_security_active('mf_profile.badge'::regclass)
      AND row_security_active('mf_profile.coordinator'::regclass)
      AS ok`);
    if (!guard.rows[0]?.ok) throw new Denied('PROFILE_UNAVAILABLE', 503);
    const result = await dispatch(client, request);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    if (error instanceof Denied) return [error.status, { error: error.message }];
    if (['badge/review','taxonomy/admin','portfolio/review'].includes(request.route) && error?.code === '42501') return [403, { error: 'REVIEW_FORBIDDEN' }];
    if (['badge/review','taxonomy/admin','portfolio/review'].includes(request.route) && ['22023','22P02'].includes(error?.code)) return [400, { error: 'INVALID_REVIEW' }];
    if (error?.code === '40001') return [409,{error:'REVISION_CONFLICT'}];
    if (error?.code === '23505') return [409, { error: 'HANDLE_TAKEN' }];
    return unavailable;
  } finally {
    client?.release(discard);
  }
}

async function dispatch(client, { route, method = 'GET', token, body, target, handle, department, q }) {
  const query = (sql, ...args) => client.query(sql, args);
  const one = async (sql, ...args) => (await query(sql, ...args)).rows[0];
  const run = async (sql, ...args) => (await client.query(sql, args)).rows;

  if (route === 'taxonomy' && method === 'GET') {
    const rows = await run(`SELECT id, department, label, localized_labels, aliases, attribute_schema
      FROM mf_profile.taxonomy_node WHERE NOT retired ORDER BY department, label`);
    const deptFilter = department ? String(department).trim() : '';
    const qFilter = q ? String(q).trim().toLowerCase() : '';
    const crafts = rows
      .filter(r => !deptFilter || r.department === deptFilter)
      .filter(r => {
        if (!qFilter) return true;
        return r.id.includes(qFilter) || r.label.toLowerCase().includes(qFilter) ||
          (r.aliases || []).some(a => a.toLowerCase().includes(qFilter)) ||
          Object.values(r.localized_labels || {}).some(l => String(l).toLowerCase().includes(qFilter));
      })
      .map(r => ({
        id: r.id,
        department: r.department,
        label: r.label,
        localizedLabels: r.localized_labels,
        aliases: r.aliases,
        fields: r.attribute_schema,
      }));
    return [200, { departments: CRAFT_DEPARTMENTS, crafts, total: crafts.length }];
  }

  async function publicCard(targetId, targetHandle) {
    let row;
    if (targetHandle) {
      let canonical;
      try { canonical = normalizeHandle(targetHandle); } catch { throw new Denied('PROFILE_NOT_FOUND', 404); }
      await query("SELECT set_config('manfund.public_handle',$1,true)", canonical);
      row = await one('SELECT * FROM mf_profile.public_card_by_handle');
      if (!row) throw new Denied('PROFILE_NOT_FOUND', 404);
      await query("SELECT set_config('manfund.public_target',$1,true)", row.account_id);
    } else {
      if (!targetId) throw new Denied('PROFILE_NOT_FOUND', 404);
      await query("SELECT set_config('manfund.public_target',$1,true)", targetId);
      row = await one('SELECT * FROM mf_profile.public_card');
      if (!row) throw new Denied('PROFILE_NOT_FOUND', 404);
    }
    const craftRows = await run('SELECT craft_id, department, label, public_attributes FROM mf_profile.public_craft_details ORDER BY department, label');
    const portfolio = await run('SELECT id,title,png FROM mf_profile.public_portfolio_derivative ORDER BY id');
    const reels = await run('SELECT id,title,reel_url FROM mf_profile.public_reel ORDER BY id');
    const badges = await run('SELECT tier,issuer,scope,expires_at,disclosure FROM mf_profile.public_profile_badge ORDER BY id');
    const verifiedLinkRows = await run('SELECT id, url, verified_at FROM mf_profile.public_verified_links ORDER BY verified_at DESC NULLS LAST, id');
    const pinnedItemRows = await run('SELECT id, item_type, item_id, position, title FROM mf_profile.public_pinned_items ORDER BY position ASC, id');
    const customPropertyRows = await run('SELECT group_slug, group_label, field_key, field_label, value_type, value_json FROM mf_profile.public_property_values ORDER BY group_slug, field_key');
    const botRes = await query('SELECT mf_community.is_bot_account($1::uuid) AS is_bot', row.account_id);
    const isBot = Boolean(botRes?.rows?.[0]?.is_bot);
    const verifiedLinks = verifiedLinkRows.map(l => ({
      id: l.id,
      url: l.url,
      verifiedAt: l.verified_at ? l.verified_at.getTime() : null,
    }));
    const pinnedItems = pinnedItemRows.map(p => ({
      id: p.id,
      itemType: p.item_type,
      itemId: p.item_id,
      position: p.position,
      title: p.title,
    }));
    const customProperties = customPropertyRows.map(v => ({
      groupSlug: v.group_slug,
      groupLabel: v.group_label,
      fieldKey: v.field_key,
      fieldLabel: v.field_label,
      valueType: v.value_type,
      value: v.value_json,
    }));
    const json = {
      reels: reels.map(r=>({id:r.id,title:r.title,url:r.reel_url})),
      badges: badges.map(b => ({ tier:b.tier,issuer:b.issuer,scope:b.scope,expiresAt:b.expires_at.getTime(),disclosure:b.disclosure })),
      portfolio: portfolio.map(item => ({ id:item.id,title:item.title,previewDataUrl: `data:image/png;base64,${item.png.replace(/\s/g,'')}` })),
      verifiedLinks,
      pinnedItems,
      customProperties,
      accountId: row.account_id, stageName: row.stage_name, pronouns: row.pronouns,
      links: row.links,
      isBot,
      ...(row.active_persona ? { activePersona: row.active_persona, activeDepartment: row.active_department, activePersonaLabel: row.active_persona_label } : {}),
      ...(row.bio !== null ? { bio: row.bio } : {}),
    };
    return [200, { json, html: `<article><h1>${escapeHtml(json.stageName)}</h1>${json.bio ? `<p>${escapeHtml(json.bio)}</p>` : ''}</article>`,
      handle: row.handle_canonical, portfolioCount: row.eligible + reels.length,
      isBot,
      crafts: craftRows.map(c => ({ craftId: c.craft_id, department: c.department, label: c.label, attributes: c.public_attributes })),
      verifiedLinks,
      pinnedItems,
      customProperties }];
  }
  if (route === 'public' && !token) return publicCard(target, handle);
  if (!token) throw new Denied('SESSION_REQUIRED', 401);
  await query("SELECT set_config('manfund.bearer_hash',$1,true)", digest(token).toString('hex'));
  const sess = (await client.query('SELECT account_id FROM mf_identity.session WHERE token_sha256=$1', [digest(token)])).rows[0];
  if (!sess) throw new Denied('SESSION_REQUIRED', 401);
  const id = sess.account_id;
  await query("SELECT set_config('manfund.account_id',$1,true)", id);

  const account = (await client.query('SELECT * FROM mf_identity.account WHERE id=$1 FOR UPDATE', [id])).rows[0];
  const binding = (await client.query(`SELECT s.id FROM mf_identity.session s
    JOIN mf_identity.external_identity e USING (account_id,issuer,subject,audience)
    WHERE s.account_id=$1 AND s.token_sha256=$2 AND s.revoked_at IS NULL AND s.epoch=$3
      AND s.expires_at>clock_timestamp() AND e.subject_expires_at>clock_timestamp()`,
  [id, digest(token), account?.revocation_epoch])).rows[0];
  if (!binding || account?.lifecycle_status !== 'ACTIVE') throw new Denied('SESSION_REQUIRED', 401);

  if (route === 'public') return publicCard(handle ? null : (target || id), handle);
  if ((target && target !== id) || (body.accountId !== undefined && body.accountId !== id)) throw new Denied('FORBIDDEN', 403);
  if (route === 'taxonomy/admin' || route === 'portfolio/review') {
    const cap = route === 'taxonomy/admin' ? 'taxonomy' : 'reels';
    const row = await one('SELECT mf_profile.b04_admin($1,$2,$3) AS result',digest(token),cap,JSON.stringify(body));
    return [200,row.result];
  }
  if (route === 'portfolio/reel') {
    if (!account.age_eligible || !account.email_verified_at || !account.phone_verified_at) throw new Denied('REGISTRATION_INCOMPLETE',403);
    let url; try { url=approvedReelUrl(body.url); } catch { throw new Denied('INVALID_REEL_URL'); }
    if (body.rightsDeclared !== true || !String(body.title ?? '').trim()) throw new Denied('RIGHTS_AND_TITLE_REQUIRED');
    const row=await one('INSERT INTO mf_profile.portfolio_item(id,account_id,title,rights_declared,reel_url) VALUES($1,$2,$3,true,$4) RETURNING id,title,reference_status',randomUUID(),id,String(body.title).trim(),url);
    return [201,{...row,scanStatus:'NOT_APPLICABLE',previewAllowed:false}];
  }
  if (route === 'availability') {
    if (!body.city || !body.workMode || !body.timezone || !Array.isArray(body.intervals)) throw new Denied('INVALID_AVAILABILITY');
    await query(`INSERT INTO mf_profile.availability(account_id,city,work_mode,timezone,intervals) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(account_id) DO UPDATE SET city=excluded.city,work_mode=excluded.work_mode,timezone=excluded.timezone,intervals=excluded.intervals`, id, String(body.city), String(body.workMode), String(body.timezone), JSON.stringify(body.intervals));
    return [200, { accountId:id, city:String(body.city), workMode:String(body.workMode), timezone:String(body.timezone), intervals:body.intervals }];
  }
  if (route === 'skills') {
    const crafts = Array.isArray(body.craftIds) ? [...new Set(body.craftIds.map(String))] : [];
    const languages = Array.isArray(body.languages) ? [...new Set(body.languages.map(v => String(v).trim().toLowerCase()).filter(Boolean))] : [];
    await query('DELETE FROM mf_profile.account_skill WHERE account_id=$1', id);
    for (const craftId of crafts) for (const language of languages) await query('INSERT INTO mf_profile.account_skill(account_id,craft_id,language) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', id, craftId, language);
    return [200, { accountId:id, craftIds:crafts, languages }];
  }
  if (route === 'block') {
    if (!body.blockedId || body.blockedId === id) throw new Denied('INVALID_BLOCK');
    await query('INSERT INTO mf_profile.safety_block(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING', id, body.blockedId);
    return [200, { blocked:true }];
  }
  if (route === 'credential') {
    if (!body.title) throw new Denied('TITLE_REQUIRED');
    const credential = (await query('INSERT INTO mf_profile.credential(id,account_id,title,tier,establishes_identity) VALUES($1,$2,$3,\'SELF_REPORTED\',false) RETURNING id,title,tier,establishes_identity', randomUUID(),id,String(body.title))).rows[0];
    return [201, credential];
  }
  if (route === 'badge/review') {
    if (!body.caseId || !['ISSUE','REVOKE'].includes(body.action)) throw new Denied('INVALID_REVIEW');
    if (body.action === 'ISSUE' && !Number.isFinite(body.expiresAt)) throw new Denied('INVALID_REVIEW');
    const badgeId = body.action === 'ISSUE' ? randomUUID() : body.badgeId;
    if (!/^[0-9a-f-]{36}$/i.test(badgeId ?? '')) throw new Denied('INVALID_REVIEW');
    const row = await one('SELECT mf_profile.review_badge($1,$2,$3,$4,$5,$6,$7,$8) AS id',
      digest(token),body.caseId,body.action,badgeId,body.tier ?? null,body.scope ?? null,
      body.action === 'ISSUE' ? new Date(body.expiresAt) : null,body.verificationSource ?? null);
    return [200,{ badgeId:row.id, action:body.action }];
  }
  if (route === 'badge') {
    throw new Denied('BADGE_ISSUANCE_FORBIDDEN', 403);
  }
  if (route === 'help/case' || route === 'safety/report') {
    const help = route === 'help/case';
    if (!help && !body.reportedId) throw new Denied('REPORT_TARGET_REQUIRED');
    if (help && !body.correlationId) throw new Denied('CORRELATION_REQUIRED');
    const details = help ? { id: randomUUID(), ...createContextualHelp().openSupportCase({
      ...body, consentToShareNarrative: body.consentToShareNarrative === true,
    }) } : createBadgesAndTaxonomy().fileSafetyReport({ ...body, reporterId: id });
    await query('INSERT INTO mf_profile.support_request(id,account_id,kind,details) VALUES ($1,$2,$3,$4)',
      details.id,id,help ? 'help' : 'safety',details);
    return [201,details];
  }
  if (!account.age_eligible || !account.email_verified_at || !account.phone_verified_at) throw new Denied('REGISTRATION_INCOMPLETE',403);
  switch (route) {
    case 'onboarding/step':
    case 'onboarding/resume': {
      const wizard = createOnboardingWizard();
      const apply = ({ step, data, skipped }) => skipped ? wizard.skipStep({ accountId: id, step, data }) :
        wizard.saveStep({ accountId: id, step, data });
      for (const row of await run('SELECT * FROM mf_profile.onboarding_step WHERE account_id=$1 ORDER BY step',id)) {
        if (row.step === 'credits') {
          const d = row.data && typeof row.data === 'object' && !Array.isArray(row.data) ? row.data : {};
          if (!row.skipped && (d.decision !== 'RECORDED' || !UUID_RE.test(String(d.creditId ?? '')))) {
            continue;
          }
          if (row.skipped && d.decision !== undefined && d.decision !== 'ADD_LATER') {
            continue;
          }
          apply({ ...row, data: d });
          continue;
        }
        apply(row);
      }
      if (route === 'onboarding/step') {
        const { step, data = {} } = body;
        if (!data || Array.isArray(data) || typeof data !== 'object') throw new Denied('INVALID_STEP');
        const skipped = body.skip === true;
        if (!skipped && !['craft','languages','goals','credits'].includes(step)) throw new Denied('INVALID_STEP');
        let creditRow = null;
        let stepPayloadData = data;
        if (step === 'credits' && !skipped) {
          for (const key of Object.keys(data)) {
            if (['isStaff','role','capabilities','permissions','admin'].includes(key)) {
              throw new Denied('PRIVILEGE_ESCALATION_DENIED', 403);
            }
          }
          const decision = data.decision;
          const requestedCreditId = typeof data.creditId === 'string' ? data.creditId.trim() : '';
          if (decision !== 'RECORDED' || !UUID_RE.test(requestedCreditId)) {
            throw new Denied('CREDITS_DECISION_REQUIRED', 400);
          }
          const creditRls = await one("SELECT row_security_active('mf_orgs.screen_credit'::regclass) AS ok");
          if (!creditRls?.ok) throw new Denied('PROFILE_UNAVAILABLE', 503);
          creditRow = await one(
            `SELECT id, project_title, role_title, department, credit_year, status
             FROM mf_orgs.screen_credit WHERE id=$1 AND account_id=$2`,
            requestedCreditId,
            id,
          );
          if (!creditRow) throw new Denied('CREDIT_NOT_FOUND', 400);
          stepPayloadData = { decision: 'RECORDED', creditId: creditRow.id };
        }
        let state;
        try { state = apply({ step, data: stepPayloadData, skipped }); }
        catch (e) {
          if (e.message === 'PRIVILEGE_ESCALATION_DENIED') throw new Denied(e.message,403);
          if (e.message === 'CREDITS_DECISION_REQUIRED') throw new Denied(e.message,400);
          throw new Denied('INVALID_STEP');
        }
        const key = step === 'craft' ? 'craftId' : step;
        if (step === 'craft' && !await one('SELECT id FROM mf_profile.taxonomy_node WHERE id=$1 AND NOT retired',state.craftId)) {
          throw new Denied('INVALID_PERSONA');
        }
        const persistedData = step === 'credits'
          ? (skipped ? { decision: 'ADD_LATER' } : { decision: 'RECORDED', creditId: creditRow.id })
          : (skipped ? {} : { [key]: state[key] });
        await query(`INSERT INTO mf_profile.onboarding_step(account_id,step,data,skipped) VALUES ($1,$2,$3,$4)
          ON CONFLICT (account_id,step) DO UPDATE SET data=excluded.data,skipped=excluded.skipped`,
        id,step,persistedData,skipped);
      }
      const resume = wizard.resume({ accountId: id });
      let credit = null;
      if (resume.creditsDecision === 'RECORDED' && resume.creditId && UUID_RE.test(resume.creditId)) {
        const creditRls = await one("SELECT row_security_active('mf_orgs.screen_credit'::regclass) AS ok");
        if (!creditRls?.ok) throw new Denied('PROFILE_UNAVAILABLE', 503);
        const found = await one(
          `SELECT id, project_title, role_title, department, credit_year, status
           FROM mf_orgs.screen_credit WHERE id=$1 AND account_id=$2`,
          resume.creditId,
          id,
        );
        if (found) {
          credit = {
            id: found.id,
            projectTitle: found.project_title,
            roleTitle: found.role_title,
            department: found.department,
            creditYear: found.credit_year,
            status: found.status,
          };
        }
      }
      const handleRow = await one(
        'SELECT handle_canonical FROM mf_profile.handle_reservation WHERE account_id=$1',
        id,
      );
      return [200, { ...resume, credit, reservedHandle: handleRow?.handle_canonical ?? null }];
    }
    case 'handles/rename': {
      let canonical;
      try { canonical = normalizeHandle(body.newHandle ?? body.handle); } catch (e) { throw new Denied(e.message, 400); }
      const current = await one('SELECT account_id, handle_canonical, last_renamed_at, cooldown_seconds FROM mf_profile.handle_reservation WHERE account_id=$1 FOR UPDATE', id);
      if (!current) throw new Denied('HANDLE_NOT_FOUND', 404);
      if (canonical === current.handle_canonical) throw new Denied('HANDLE_UNCHANGED', 400);
      const elapsedSeconds = (Date.now() - current.last_renamed_at.getTime()) / 1000;
      if (elapsedSeconds < current.cooldown_seconds) {
        return [409, { error: 'RENAME_COOLDOWN_ACTIVE', nextAllowedAt: current.last_renamed_at.getTime() + current.cooldown_seconds * 1000, handle: current.handle_canonical }];
      }
      await query("SELECT set_config('manfund.requested_handle',$1,true)", canonical);
      const retired = await run('SELECT 1 FROM mf_profile.unavailable_handle');
      if (retired.length > 0) return [409, { error: 'HANDLE_RETIRED', handle: canonical }];
      await query('INSERT INTO mf_profile.retired_handle(handle_canonical, former_account_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', current.handle_canonical, id);
      const updated = (await client.query(
        'UPDATE mf_profile.handle_reservation SET handle_canonical=$2, last_renamed_at=clock_timestamp() WHERE account_id=$1 RETURNING account_id, handle_canonical, last_renamed_at, cooldown_seconds',
        [id, canonical],
      )).rows[0];
      return [200, {
        status: 'RENAMED',
        accountId: updated.account_id,
        previousHandle: current.handle_canonical,
        handle: updated.handle_canonical,
        lastRenamedAt: updated.last_renamed_at.getTime(),
        cooldownSeconds: updated.cooldown_seconds,
      }];
    }
    case 'handles/reserve': {
      let canonical;
      try { canonical = normalizeHandle(body.handle); } catch (e) { throw new Denied(e.message, 400); }
      const existing = await run('SELECT handle_canonical FROM mf_profile.handle_reservation WHERE account_id=$1', id);
      if (existing.length > 0) {
        return [409, { error: 'ACCOUNT_ALREADY_HAS_HANDLE', handle: existing[0].handle_canonical }];
      }
      await query("SELECT set_config('manfund.requested_handle',$1,true)",canonical);
      const retired = await run('SELECT 1 FROM mf_profile.unavailable_handle');
      if (retired.length > 0) return [409, { error: 'HANDLE_RETIRED', handle: canonical }];
      const inserted = (await client.query(
        'INSERT INTO mf_profile.handle_reservation(account_id, handle_canonical) VALUES ($1,$2) RETURNING account_id, handle_canonical, last_renamed_at',
        [id, canonical],
      )).rows[0];
      return [201, {
        status: 'RESERVED',
        accountId: inserted.account_id,
        handle: inserted.handle_canonical,
        lastRenamedAt: inserted.last_renamed_at.getTime(),
      }];
    }
    case 'crafts/details': {
      if (method === 'GET') {
        const rows = await run(`SELECT d.craft_id, t.department, t.label, d.attributes, d.public_fields, d.updated_at,d.catalogue_revision,h.snapshot->>'label' AS historical_label
          FROM mf_profile.profile_craft_detail d JOIN mf_profile.taxonomy_node t ON t.id = d.craft_id
          LEFT JOIN mf_profile.taxonomy_history h ON h.node_id=d.craft_id AND h.revision=d.catalogue_revision
          WHERE d.account_id=$1 ORDER BY t.department, t.label`, id);
        return [200, {
          crafts: rows.map(r => ({
            craftId: r.craft_id,
            department: r.department,
            label: r.label, historicalLabel:r.historical_label,catalogueRevision:r.catalogue_revision,
            attributes: r.attributes,
            publicFields: r.public_fields,
            publicAttributes: projectPublicCraftAttributes(r.attributes, r.public_fields),
            updatedAt: r.updated_at.getTime(),
          })),
        }];
      }
      let validated;
      try {
        validated = validateCraftAttributes(String(body.craftId ?? ''), body.attributes ?? {}, body.publicFields ?? []);
      } catch (e) {
        throw new Denied(e.message, 400);
      }
      const saved = (await client.query(`
        INSERT INTO mf_profile.profile_craft_detail(account_id, craft_id, attributes, public_fields, updated_at)
        VALUES ($1,$2,$3,$4,clock_timestamp())
        ON CONFLICT (account_id, craft_id) DO UPDATE SET
          attributes=EXCLUDED.attributes,
          public_fields=EXCLUDED.public_fields,
          updated_at=clock_timestamp()
        RETURNING craft_id, attributes, public_fields, updated_at`,
      [id, validated.craftId, JSON.stringify(validated.attributes), validated.publicFields])).rows[0];
      return [200, {
        craftId: saved.craft_id,
        department: validated.department,
        attributes: saved.attributes,
        publicFields: saved.public_fields,
        publicAttributes: projectPublicCraftAttributes(saved.attributes, saved.public_fields),
        updatedAt: saved.updated_at.getTime(),
      }];
    }
    case 'create': {
      const stageName = String(body.stageName ?? '').trim();
      if (!stageName) throw new Denied('STAGE_NAME_REQUIRED', 400);
      let links;
      try { links = sanitizeLinks(body.links); } catch { throw new Denied('UNSAFE_LINK_SCHEME'); }
      const legalName = String(body.legalName ?? '').trim();
      const pronouns = body.pronouns ? String(body.pronouns).trim() : null;
      const bio = String(body.bio ?? '').trim();
      const bioPublic = body.visibility?.bio === 'PUBLIC';
      const requestedPersona = String(body.activePersona ?? 'actor').trim();
      const validPersona = await one('SELECT id FROM mf_profile.taxonomy_node WHERE id=$1 AND NOT retired', requestedPersona);
      if (!validPersona) throw new Denied('INVALID_PERSONA', 400);
      const activePersona = validPersona.id;
      const row = (await client.query(`
        INSERT INTO mf_profile.person_profile(account_id, stage_name, legal_name_private, pronouns, bio, bio_public, active_persona, links, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())
        ON CONFLICT (account_id) DO UPDATE SET
          stage_name=EXCLUDED.stage_name,
          legal_name_private=EXCLUDED.legal_name_private,
          pronouns=EXCLUDED.pronouns,
          bio=EXCLUDED.bio,
          bio_public=EXCLUDED.bio_public,
          active_persona=EXCLUDED.active_persona, links=EXCLUDED.links,
          updated_at=clock_timestamp()
        RETURNING account_id, stage_name, pronouns, bio, bio_public, active_persona`,
      [id, stageName, legalName || null, pronouns, bio, bioPublic, activePersona, links])).rows[0];
      const portfolio = await run('SELECT id,title,png FROM mf_profile.public_portfolio_derivative ORDER BY id');
    const json = {
        accountId: row.account_id,
        stageName: row.stage_name,
        pronouns: row.pronouns, links,
        ...(row.bio_public ? { bio: row.bio } : {}),
      };
      return [201, {
        json,
        html: `<article><h1>${escapeHtml(json.stageName)}</h1>${json.bio ? `<p>${escapeHtml(json.bio)}</p>` : ''}</article>`,
        activePersona: row.active_persona,
      }];
    }
    case 'portfolio': {
      const title = String(body.title ?? '').trim();
      if (!title) throw new Denied('TITLE_REQUIRED', 400);
      if (typeof body.rightsDeclared !== 'boolean') throw new Denied('RIGHTS_DECLARATION_REQUIRED');
      const rightsDeclared = body.rightsDeclared;
      let bytes;
      if (body.png !== undefined) {
        if (!rightsDeclared || typeof body.png !== 'string' || body.png.length > 54616) throw new Denied('INVALID_IMAGE');
        bytes = Buffer.from(body.png, 'base64');
        if (bytes.length < 24 || bytes.length > 40960 || bytes.toString('base64') !== body.png ||
            bytes.subarray(0,16).toString('hex') !== '89504e470d0a1a0a0000000d49484452') throw new Denied('INVALID_IMAGE');
        const pixels = bytes.readUInt32BE(16) * bytes.readUInt32BE(20);
        if (!pixels || pixels > 12000000) throw new Denied('PIXEL_LIMIT');
        if (!await one(`UPDATE mf_identity.account SET upload_bytes=upload_bytes+$2
          WHERE id=$1 AND upload_bytes+$2<=10485760 RETURNING id`,id,bytes.length)) throw new Denied('QUOTA_EXCEEDED',413);
      }
      const itemId = randomUUID();
      const row = (await client.query(`
        INSERT INTO mf_profile.portfolio_item(id, account_id, title, rights_declared)
        VALUES ($1,$2,$3,$4)
        RETURNING id, title, rights_declared, scan_status, preview_allowed`,
      [itemId, id, title, rightsDeclared])).rows[0];
      if (bytes) {
        await query(`INSERT INTO mf_uploads.media_object(id,owner_id,bucket,object_key,original_sha256,byte_size,private_bytes,portfolio_id)
          VALUES ($1,$2,'QUARANTINE',$3,$4,$5,$6,$7)`, randomUUID(),id,'private/' + itemId,digest(bytes).toString('hex'),bytes.length,bytes,itemId);
      }
      return [201, {
        quarantined: Boolean(bytes),
        id: row.id,
        title: row.title,
        rightsDeclared: row.rights_declared,
        scanStatus: row.scan_status,
        previewAllowed: row.preview_allowed,
      }];
    }
    case 'me': {
      const row = (await client.query(
        'SELECT account_id, stage_name, legal_name_private, pronouns, bio, bio_public, active_persona, links FROM mf_profile.person_profile WHERE account_id=$1',
        [id],
      )).rows[0];
      if (!row) throw new Denied('PROFILE_NOT_FOUND', 404);
      const handleRow = (await client.query(
        'SELECT handle_canonical, last_renamed_at, cooldown_seconds FROM mf_profile.handle_reservation WHERE account_id=$1',
        [id],
      )).rows[0];
      const portfolio = (await client.query(
        'SELECT id, title, rights_declared, scan_status, preview_allowed,reel_url,reference_status FROM mf_profile.portfolio_item WHERE account_id=$1 ORDER BY created_at',
        [id],
      )).rows;
      const craftDetails = (await client.query(
        `SELECT d.craft_id, t.department, t.label, d.attributes, d.public_fields
         FROM mf_profile.profile_craft_detail d JOIN mf_profile.taxonomy_node t ON t.id = d.craft_id
         WHERE d.account_id=$1 ORDER BY t.department, t.label`,
        [id],
      )).rows;
      const availabilityRow = (await client.query(
        'SELECT city, work_mode, timezone, intervals FROM mf_profile.availability WHERE account_id=$1',
        [id],
      )).rows[0];
      const skillRows = (await client.query(
        'SELECT craft_id, language FROM mf_profile.account_skill WHERE account_id=$1 ORDER BY craft_id, language',
        [id],
      )).rows;
      const credentials = (await client.query(
        'SELECT id, title, tier, establishes_identity, created_at FROM mf_profile.credential WHERE account_id=$1 ORDER BY created_at DESC',
        [id],
      )).rows;
      const badges = (await client.query(
        'SELECT id, tier, issuer, scope, expires_at, disclosure FROM mf_profile.badge WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() ORDER BY expires_at DESC',
        [id],
      )).rows;
      const blockedRows = (await client.query(
        'SELECT blocked_id, created_at FROM mf_profile.safety_block WHERE blocker_id=$1 ORDER BY created_at DESC',
        [id],
      )).rows;
      return [200, {
        accountId: row.account_id,
        handle: handleRow?.handle_canonical ?? null,
        handleLastRenamedAt: handleRow?.last_renamed_at?.getTime() ?? null,
        handleCooldownSeconds: handleRow?.cooldown_seconds ?? 2592000,
        stageName: row.stage_name,
        links: row.links,
        legalName: row.legal_name_private,
        pronouns: row.pronouns,
        bio: row.bio,
        bioPublic: row.bio_public,
        activePersona: row.active_persona,
        uploadBytes: Number(account.upload_bytes ?? 0),
        uploadQuotaBytes: 10485760,
        availability: availabilityRow ? {
          city: availabilityRow.city,
          workMode: availabilityRow.work_mode,
          timezone: availabilityRow.timezone,
          intervals: availabilityRow.intervals,
        } : null,
        skills: {
          craftIds: [...new Set(skillRows.map(s => s.craft_id))],
          languages: [...new Set(skillRows.map(s => s.language))],
        },
        credentials: credentials.map(c => ({
          id: c.id, title: c.title, tier: c.tier, establishesIdentity: c.establishes_identity, createdAt: c.created_at.getTime(),
        })),
        badges: badges.map(b => ({
          id: b.id, tier: b.tier, issuer: b.issuer, scope: b.scope, expiresAt: b.expires_at.getTime(), disclosure: b.disclosure,
        })),
        blockedAccounts: blockedRows.map(b => ({ blockedId: b.blocked_id, createdAt: b.created_at.getTime() })),
        portfolio: portfolio.map(p => ({
          id: p.id, title: p.title, rightsDeclared: p.rights_declared,
          scanStatus: p.reel_url ? 'NOT_APPLICABLE' : p.scan_status, previewAllowed: p.preview_allowed, reelUrl:p.reel_url,referenceStatus:p.reference_status,
        })),
        crafts: craftDetails.map(c => ({
          craftId: c.craft_id, department: c.department, label: c.label,
          attributes: c.attributes, publicFields: c.public_fields,
        })),
      }];
    }
    default: {

      throw new Denied('NOT_FOUND', 404);
    }
  }
}
