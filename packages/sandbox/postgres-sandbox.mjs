import { createHash, randomBytes } from 'node:crypto';
import { createSandboxPorts } from './sandbox-ports.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_HTTPS_RE = /^https:\/\/[a-z0-9.-]+(\/[^@\s]*)?$/i;

const CATALOG_SOURCES = new Set([
  'RELEASE_CALENDAR', 'TMDB_CATALOG', 'IMDB_DATA', 'BOOKMYSHOW_LINKOUT',
  'AUTHORIZED_TRAILERS', 'CRITIC_SUMMARIES', 'BOX_OFFICE_DATA', 'MASS_AUDITION_ENTERPRISE',
]);

function sha256(str) {
  return createHash('sha256').update(String(str)).digest();
}

function sha256Hex(str) {
  return createHash('sha256').update(String(str)).digest('hex');
}

function cleanStr(val, min, max, code = 'INVALID_INPUT') {
  if (typeof val !== 'string') throw new Error(code);
  const trimmed = val.trim();
  if (trimmed.length < min || trimmed.length > max) throw new Error(code);
  return trimmed;
}

function cleanInt(val, min, max, code = 'INVALID_AMOUNT') {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(code);
  return n;
}

function cleanCurrency(val) {
  const c = String(val || 'INR').toUpperCase();
  if (c !== 'INR' && c !== 'USD') throw new Error('INVALID_CURRENCY');
  return c;
}

function buildMockHlsManifest(title, durationSeconds, resolution) {
  const segCount = Math.max(1, Math.min(30, Math.ceil(durationSeconds / 6)));
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:6`,
    `#EXT-X-MEDIA-SEQUENCE:0`,
    `#MANFUND-SANDBOX-TITLE:${title.replace(/[\r\n]/g, ' ')}`,
    `#MANFUND-SANDBOX-RES:${resolution}`,
  ];
  for (let i = 0; i < segCount; i += 1) {
    lines.push('#EXTINF:6.000,');
    lines.push(`sandbox-segment-${i}.ts`);
  }
  lines.push('#EXT-X-ENDLIST');
  return lines.join('\n');
}

export async function postgresSandbox(authPool, { route, method, body = {}, token }) {
  if (!token) return [401, { error: 'AUTH_REQUIRED' }];
  if (!authPool) return [503, { error: 'DATABASE_UNAVAILABLE' }];

  const ports = createSandboxPorts();
  const client = await authPool.connect();
  try {
    await client.query('BEGIN');
    const bearerHash = sha256(token);
    await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const authRes = await client.query(
      'SELECT mf_engagements.require_active_actor($1) AS actor_id',
      [bearerHash],
    );
    const actorId = authRes.rows[0]?.actor_id;
    if (!actorId) {
      await client.query('ROLLBACK');
      return [401, { error: 'AUTH_REQUIRED' }];
    }
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    // ---------- Overview ----------
    if (method === 'GET' && route === 'overview') {
      const escrows = await client.query('SELECT * FROM mf_sandbox.adr012_escrow_hold ORDER BY created_at DESC LIMIT 50');
      const tickets = await client.query('SELECT * FROM mf_sandbox.adr012_ticket_order ORDER BY created_at DESC LIMIT 50');
      const invoices = await client.query('SELECT * FROM mf_sandbox.adr012_invoice_payout ORDER BY created_at DESC LIMIT 50');
      const sponsors = await client.query('SELECT * FROM mf_sandbox.adr012_sponsor_campaign ORDER BY created_at DESC LIMIT 50');
      const investments = await client.query('SELECT * FROM mf_sandbox.adr012_investment_waterfall ORDER BY created_at DESC LIMIT 50');
      const attendance = await client.query('SELECT * FROM mf_sandbox.adr019_attendance_session ORDER BY created_at DESC LIMIT 50');
      const videos = await client.query('SELECT * FROM mf_sandbox.adr020_video_preview ORDER BY created_at DESC LIMIT 50');
      const activities = await client.query('SELECT * FROM mf_sandbox.federation_activity ORDER BY created_at DESC LIMIT 50');
      const fasp = await client.query('SELECT * FROM mf_sandbox.federation_fasp_provider ORDER BY created_at DESC LIMIT 50');
      const catalog = await client.query('SELECT * FROM mf_sandbox.catalog_item ORDER BY created_at DESC LIMIT 100');
      const pilotCfg = await client.query("SELECT * FROM mf_sandbox.pilot_enrollment_config WHERE config_key = 'default'");
      const pilotReqs = await client.query('SELECT * FROM mf_sandbox.pilot_enrollment_request ORDER BY created_at DESC LIMIT 100');
      await client.query('COMMIT');
      return [200, {
        sandbox: true,
        notice: 'Local portfolio sandbox only. Zero real money, real biometrics, external network calls, or live public intake.',
        adr012: {
          escrows: escrows.rows,
          tickets: tickets.rows,
          invoices: invoices.rows,
          sponsors: sponsors.rows,
          investments: investments.rows,
        },
        adr019: { attendance: attendance.rows },
        adr020: { videos: videos.rows },
        federation: { activities: activities.rows, providers: fasp.rows },
        catalog: { items: catalog.rows },
        pilot: {
          config: pilotCfg.rows[0] || { config_key: 'default', enrollment_open: false, kill_switch_active: true, cohort_cap: 100 },
          requests: pilotReqs.rows,
        },
      }];
    }

    // ---------- 1. ADR-012 Mock Escrow ----------
    if (method === 'POST' && route === 'adr012/escrow/hold') {
      const title = cleanStr(body.title, 3, 120, 'INVALID_TITLE');
      const counterpartyLabel = cleanStr(body.counterpartyLabel, 2, 80, 'INVALID_COUNTERPARTY');
      const currency = cleanCurrency(body.currency);
      const amountMinor = cleanInt(body.amountMinor, 1, 1000000000, 'INVALID_AMOUNT');
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
      await ports.PaymentEscrowPort.authorizeHold({ amountMinor, currency });
      const res = await client.query(
        `INSERT INTO mf_sandbox.adr012_escrow_hold (owner_id, title, counterparty_label, currency, amount_minor, status, notes)
         VALUES ($1, $2, $3, $4, $5, 'HELD', $6) RETURNING *`,
        [actorId, title, counterpartyLabel, currency, amountMinor, notes],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'adr012/escrow/transition') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      const target = String(body.status || '').toUpperCase();
      if (target !== 'RELEASED' && target !== 'REFUNDED') throw new Error('INVALID_STATUS');
      if (target === 'RELEASED') await ports.PaymentEscrowPort.releaseMilestone({ holdRef: id });
      else await ports.PaymentEscrowPort.refundEscrow({ holdRef: id });
      const res = await client.query(
        `UPDATE mf_sandbox.adr012_escrow_hold
         SET status = $2, updated_at = clock_timestamp()
         WHERE id = $1 AND status = 'HELD' RETURNING *`,
        [id, target],
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        return [409, { error: 'ESCROW_NOT_HELD' }];
      }
      await client.query('COMMIT');
      return [200, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 1b. ADR-012 Mock Ticketing ----------
    if (method === 'POST' && route === 'adr012/tickets/purchase') {
      const eventTitle = cleanStr(body.eventTitle, 3, 120, 'INVALID_TITLE');
      const tierName = cleanStr(body.tierName || 'General', 2, 60, 'INVALID_TIER');
      const quantity = cleanInt(body.quantity ?? 1, 1, 20, 'INVALID_QUANTITY');
      const unitPriceMinor = cleanInt(body.unitPriceMinor ?? 0, 0, 50000000, 'INVALID_AMOUNT');
      const currency = cleanCurrency(body.currency);
      const issued = await ports.TicketingCheckoutPort.issuePaidTicket({ eventTitle, quantity, unitPriceMinor });
      const res = await client.query(
        `INSERT INTO mf_sandbox.adr012_ticket_order (owner_id, event_title, tier_name, quantity, unit_price_minor, currency, ticket_code, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'ISSUED') RETURNING *`,
        [actorId, eventTitle, tierName, quantity, unitPriceMinor, currency, issued.ticketCode],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'adr012/tickets/refund') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      const res = await client.query(
        `UPDATE mf_sandbox.adr012_ticket_order
         SET status = 'REFUNDED', updated_at = clock_timestamp()
         WHERE id = $1 AND status = 'ISSUED' RETURNING *`,
        [id],
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        return [409, { error: 'TICKET_NOT_ISSUED' }];
      }
      await ports.TicketingCheckoutPort.reconcileRefund({ ticketCode: res.rows[0].ticket_code });
      await client.query('COMMIT');
      return [200, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 1c. ADR-012 Mock Invoices & Payouts ----------
    if (method === 'POST' && route === 'adr012/invoices/create') {
      const vendorName = cleanStr(body.vendorName, 2, 100, 'INVALID_VENDOR');
      const description = typeof body.description === 'string' ? body.description.trim().slice(0, 300) : '';
      const subtotalMinor = cleanInt(body.subtotalMinor, 1, 1000000000, 'INVALID_AMOUNT');
      const gstRatePct = Math.min(28, Math.max(0, Number(body.gstRatePct ?? 18)));
      if (!Number.isFinite(gstRatePct)) throw new Error('INVALID_GST_RATE');
      const currency = cleanCurrency(body.currency);
      const gen = await ports.ExpensePayoutPort.generateGstInvoice({ subtotalMinor, gstRatePct });
      const res = await client.query(
        `INSERT INTO mf_sandbox.adr012_invoice_payout (owner_id, invoice_number, vendor_name, description, subtotal_minor, gst_rate_pct, total_minor, currency, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'DRAFT') RETURNING *`,
        [actorId, gen.invoiceNumber, vendorName, description, subtotalMinor, gstRatePct, gen.totalMinor, currency],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'adr012/invoices/pay') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      await ports.ExpensePayoutPort.executeVendorPayout({ id });
      const res = await client.query(
        `UPDATE mf_sandbox.adr012_invoice_payout
         SET status = 'PAID_MOCK', updated_at = clock_timestamp()
         WHERE id = $1 AND status = 'DRAFT' RETURNING *`,
        [id],
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        return [409, { error: 'INVOICE_NOT_DRAFT' }];
      }
      await client.query('COMMIT');
      return [200, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 1d. ADR-012 Mock Sponsor Campaigns ----------
    if (method === 'POST' && route === 'adr012/sponsors/create') {
      const sponsorName = cleanStr(body.sponsorName, 2, 100, 'INVALID_SPONSOR');
      const campaignTitle = cleanStr(body.campaignTitle, 3, 120, 'INVALID_TITLE');
      const budgetMinor = cleanInt(body.budgetMinor, 1, 1000000000, 'INVALID_AMOUNT');
      const currency = cleanCurrency(body.currency);
      await ports.SponsorBillingPort.createBillboardCampaign({ sponsorName, campaignTitle, budgetMinor });
      const res = await client.query(
        `INSERT INTO mf_sandbox.adr012_sponsor_campaign (owner_id, sponsor_name, campaign_title, budget_minor, currency, status)
         VALUES ($1, $2, $3, $4, $5, 'ACTIVE_MOCK') RETURNING *`,
        [actorId, sponsorName, campaignTitle, budgetMinor, currency],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 1e. ADR-012 Mock Investment Waterfall ----------
    if (method === 'POST' && route === 'adr012/investments/create') {
      const projectTitle = cleanStr(body.projectTitle, 3, 120, 'INVALID_TITLE');
      const investorLabel = cleanStr(body.investorLabel, 2, 80, 'INVALID_INVESTOR');
      const principalMinor = cleanInt(body.principalMinor, 1, 1000000000, 'INVALID_AMOUNT');
      const preferredReturnPct = Math.min(100, Math.max(0, Number(body.preferredReturnPct ?? 15)));
      const projectedRevenueMinor = cleanInt(body.projectedRevenueMinor ?? 0, 0, 10000000000, 'INVALID_AMOUNT');
      const acknowledgedRisks = body.acknowledgedRisks === true;
      const elig = await ports.InvestmentCompliancePort.verifyInvestorEligibility({ acknowledgedRisks });
      const waterfall = await ports.InvestmentCompliancePort.calculateRecoupmentWaterfall({
        principalMinor, preferredReturnPct, projectedRevenueMinor,
      });
      const res = await client.query(
        `INSERT INTO mf_sandbox.adr012_investment_waterfall
           (owner_id, project_title, investor_label, principal_minor, preferred_return_pct, projected_revenue_minor, eligibility_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [actorId, projectTitle, investorLabel, principalMinor, preferredReturnPct, projectedRevenueMinor, elig.status],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0], waterfall }];
    }

    // ---------- 2. ADR-019 QR & Opt-in Mock Biometric Attendance ----------
    if (method === 'POST' && route === 'adr019/attendance/issue') {
      const productionTitle = cleanStr(body.productionTitle, 2, 120, 'INVALID_TITLE');
      const attendeeLabel = cleanStr(body.attendeeLabel, 2, 80, 'INVALID_ATTENDEE');
      const methodType = String(body.checkInMethod || 'QR_TOKEN').toUpperCase();
      if (methodType !== 'QR_TOKEN' && methodType !== 'MOCK_BIOMETRIC_TOKEN') throw new Error('INVALID_METHOD');
      const biometricOptIn = methodType === 'MOCK_BIOMETRIC_TOKEN' && body.biometricOptIn === true;
      if (methodType === 'MOCK_BIOMETRIC_TOKEN' && !biometricOptIn) throw new Error('OPT_IN_REQUIRED');
      const qrToken = `QR-MOCK-${randomBytes(6).toString('hex').toUpperCase()}`;
      const mockBioHash = biometricOptIn ? sha256Hex(`mock-bio:${actorId}:${qrToken}`) : null;
      const res = await client.query(
        `INSERT INTO mf_sandbox.adr019_attendance_session
           (owner_id, production_title, attendee_label, check_in_method, qr_token, mock_biometric_sha256, biometric_opt_in, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'ISSUED') RETURNING *`,
        [actorId, productionTitle, attendeeLabel, methodType, qrToken, mockBioHash, biometricOptIn],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'adr019/attendance/checkin') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      const action = String(body.action || 'CHECKED_IN').toUpperCase();
      if (action !== 'CHECKED_IN' && action !== 'CHECKED_OUT') throw new Error('INVALID_STATUS');
      const col = action === 'CHECKED_IN' ? 'checked_in_at' : 'checked_out_at';
      const res = await client.query(
        `UPDATE mf_sandbox.adr019_attendance_session
         SET status = $2, ${col} = clock_timestamp(), updated_at = clock_timestamp()
         WHERE id = $1 RETURNING *`,
        [id, action],
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      await client.query('COMMIT');
      return [200, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 3. ADR-020 Bounded Video Preview & Mock HLS ----------
    if (method === 'POST' && route === 'adr020/videos/create') {
      const title = cleanStr(body.title, 2, 120, 'INVALID_TITLE');
      const durationSeconds = cleanInt(body.durationSeconds ?? 30, 1, 180, 'INVALID_DURATION');
      const sizeBytes = cleanInt(body.sizeBytes ?? 5 * 1024 * 1024, 1, 104857600, 'INVALID_SIZE');
      const resolution = String(body.resolution || '720p');
      if (!['360p', '480p', '720p', '1080p'].includes(resolution)) throw new Error('INVALID_RESOLUTION');
      const res = await client.query(
        `INSERT INTO mf_sandbox.adr020_video_preview (owner_id, title, duration_seconds, size_bytes, resolution, transcode_status)
         VALUES ($1, $2, $3, $4, $5, 'QUEUED') RETURNING *`,
        [actorId, title, durationSeconds, sizeBytes, resolution],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'adr020/videos/transcode') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      const existing = await client.query('SELECT * FROM mf_sandbox.adr020_video_preview WHERE id = $1', [id]);
      if (existing.rowCount === 0) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      const row = existing.rows[0];
      const nextStatus = row.transcode_status === 'QUEUED' ? 'TRANSCODING' : 'READY';
      const manifest = nextStatus === 'READY'
        ? buildMockHlsManifest(row.title, row.duration_seconds, row.resolution)
        : '';
      const res = await client.query(
        `UPDATE mf_sandbox.adr020_video_preview
         SET transcode_status = $2, hls_manifest = $3, updated_at = clock_timestamp()
         WHERE id = $1 RETURNING *`,
        [id, nextStatus, manifest],
      );
      await client.query('COMMIT');
      return [200, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 4. Federation Simulator (ActivityPub + R06 Tombstone + FASP) ----------
    if (method === 'POST' && route === 'federation/activity/publish') {
      const direction = String(body.direction || 'OUTBOX').toUpperCase();
      if (direction !== 'OUTBOX' && direction !== 'INBOX') throw new Error('INVALID_DIRECTION');
      const activityType = String(body.activityType || 'Note');
      if (!['Create', 'Note', 'Announce'].includes(activityType)) throw new Error('INVALID_ACTIVITY_TYPE');
      const summary = cleanStr(body.summary, 1, 500, 'INVALID_SUMMARY');
      const published = await ports.ExternalFederationPort.publishActivityPubObject({ summary });
      const payload = {
        '@context': 'https://www.w3.org/ns/activitystreams',
        type: activityType,
        id: `${published.objectUri}#activity`,
        object: { id: published.objectUri, type: 'Note', content: summary },
        sandbox: true,
      };
      const res = await client.query(
        `INSERT INTO mf_sandbox.federation_activity (owner_id, direction, activity_type, object_uri, summary, payload_json)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [actorId, direction, activityType, published.objectUri, summary, JSON.stringify(payload)],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'federation/activity/withdraw') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      const orig = await client.query('SELECT * FROM mf_sandbox.federation_activity WHERE id = $1', [id]);
      if (orig.rowCount === 0) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      const row = orig.rows[0];
      const tombstonePayload = {
        '@context': 'https://www.w3.org/ns/activitystreams',
        type: 'Delete',
        object: { type: 'Tombstone', id: row.object_uri, deleted: new Date().toISOString(), reason: 'R06_MEDIA_WITHDRAWAL_SIMULATED' },
        sandbox: true,
      };
      const updated = await client.query(
        `UPDATE mf_sandbox.federation_activity
         SET activity_type = 'Tombstone', summary = '[withdrawn tombstone]', payload_json = $2, withdrawn_at = clock_timestamp()
         WHERE id = $1 RETURNING *`,
        [id, JSON.stringify(tombstonePayload)],
      );
      await client.query('COMMIT');
      return [200, { sandbox: true, item: updated.rows[0] }];
    }

    if (method === 'POST' && route === 'federation/fasp/register') {
      const providerName = cleanStr(body.providerName, 2, 80, 'INVALID_PROVIDER');
      const baseUrl = cleanStr(body.baseUrl || 'https://fasp-mock.manfund.invalid', 10, 200, 'INVALID_URL');
      if (!SAFE_HTTPS_RE.test(baseUrl)) throw new Error('INVALID_URL');
      const synced = await ports.ExternalFederationPort.syncFaspProvider({ providerName });
      const res = await client.query(
        `INSERT INTO mf_sandbox.federation_fasp_provider (owner_id, provider_name, base_url, status, last_synced_at)
         VALUES ($1, $2, $3, $4, clock_timestamp()) RETURNING *`,
        [actorId, providerName, baseUrl, synced.status],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 5. MF-069..MF-077 / MF-099 Mock Licensed Catalog ----------
    if (method === 'POST' && route === 'catalog/ingest') {
      const sourceKey = String(body.sourceKey || '').toUpperCase();
      if (!CATALOG_SOURCES.has(sourceKey)) throw new Error('INVALID_SOURCE_KEY');
      const title = cleanStr(body.title, 2, 140, 'INVALID_TITLE');
      const attributionText = cleanStr(body.attributionText || `Mock ${sourceKey} Attribution (Portfolio Sandbox)`, 3, 200, 'INVALID_ATTRIBUTION');
      const externalRef = cleanStr(body.externalRef || `mock-${randomBytes(4).toString('hex')}`, 2, 80, 'INVALID_REF');
      const releaseDate = typeof body.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.releaseDate)
        ? body.releaseDate
        : null;
      const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : {};
      const res = await client.query(
        `INSERT INTO mf_sandbox.catalog_item (owner_id, source_key, external_ref, title, release_date, attribution_text, metadata, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE')
         ON CONFLICT (source_key, external_ref) DO UPDATE
           SET title = EXCLUDED.title, attribution_text = EXCLUDED.attribution_text, release_date = EXCLUDED.release_date, updated_at = clock_timestamp()
         RETURNING *`,
        [actorId, sourceKey, externalRef, title, releaseDate, attributionText, JSON.stringify(metadata)],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'catalog/takedown') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      const reason = cleanStr(body.reason || 'Mock attribution correction request', 5, 240, 'INVALID_REASON');
      const res = await client.query(
        `UPDATE mf_sandbox.catalog_item
         SET status = 'TAKEN_DOWN', takedown_reason = $2, updated_at = clock_timestamp()
         WHERE id = $1 RETURNING *`,
        [id, reason],
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      await client.query('COMMIT');
      return [200, { sandbox: true, item: res.rows[0] }];
    }

    // ---------- 6. B09 Sandbox Pilot Enrollment Control Panel ----------
    if (method === 'POST' && route === 'pilot/config') {
      const enrollmentOpen = body.enrollmentOpen === true;
      const killSwitchActive = body.killSwitchActive !== false;
      const cohortCap = cleanInt(body.cohortCap ?? 100, 1, 5000, 'INVALID_CAP');
      const statusNote = typeof body.statusNote === 'string' && body.statusNote.trim()
        ? body.statusNote.trim().slice(0, 240)
        : 'Sandbox pilot enrollment simulation (live public intake remains CLOSED)';
      const effectiveOpen = killSwitchActive ? false : enrollmentOpen;
      const res = await client.query(
        `INSERT INTO mf_sandbox.pilot_enrollment_config (config_key, enrollment_open, kill_switch_active, cohort_cap, status_note, updated_by, updated_at)
         VALUES ('default', $1, $2, $3, $4, $5, clock_timestamp())
         ON CONFLICT (config_key) DO UPDATE
           SET enrollment_open = EXCLUDED.enrollment_open,
               kill_switch_active = EXCLUDED.kill_switch_active,
               cohort_cap = EXCLUDED.cohort_cap,
               status_note = EXCLUDED.status_note,
               updated_by = EXCLUDED.updated_by,
               updated_at = clock_timestamp()
         RETURNING *`,
        [effectiveOpen, killSwitchActive, cohortCap, statusNote, actorId],
      );
      await client.query('COMMIT');
      return [200, { sandbox: true, config: res.rows[0] }];
    }

    if (method === 'POST' && route === 'pilot/requests/create') {
      const applicantLabel = cleanStr(body.applicantLabel, 2, 80, 'INVALID_APPLICANT');
      const craftRole = cleanStr(body.craftRole, 2, 60, 'INVALID_ROLE');
      const city = cleanStr(body.city || 'Hyderabad', 2, 60, 'INVALID_CITY');
      const res = await client.query(
        `INSERT INTO mf_sandbox.pilot_enrollment_request (owner_id, applicant_label, craft_role, city, status)
         VALUES ($1, $2, $3, $4, 'PENDING') RETURNING *`,
        [actorId, applicantLabel, craftRole, city],
      );
      await client.query('COMMIT');
      return [201, { sandbox: true, item: res.rows[0] }];
    }

    if (method === 'POST' && route === 'pilot/requests/decide') {
      const id = cleanStr(body.id, 36, 36, 'INVALID_ID');
      if (!UUID_RE.test(id)) throw new Error('INVALID_ID');
      const status = String(body.status || '').toUpperCase();
      if (!['APPROVED', 'WAITLISTED', 'REJECTED'].includes(status)) throw new Error('INVALID_STATUS');
      const decisionNote = typeof body.decisionNote === 'string' ? body.decisionNote.trim().slice(0, 200) : '';
      if (status === 'APPROVED') {
        const cfg = await client.query("SELECT enrollment_open, kill_switch_active, cohort_cap FROM mf_sandbox.pilot_enrollment_config WHERE config_key = 'default'");
        const row = cfg.rows[0];
        if (!row || row.kill_switch_active || !row.enrollment_open) {
          await client.query('ROLLBACK');
          return [409, { error: 'SANDBOX_PILOT_CLOSED' }];
        }
        const countRes = await client.query("SELECT count(*)::int AS cnt FROM mf_sandbox.pilot_enrollment_request WHERE status = 'APPROVED'");
        if ((countRes.rows[0]?.cnt || 0) >= row.cohort_cap) {
          await client.query('ROLLBACK');
          return [409, { error: 'COHORT_CAP_REACHED' }];
        }
      }
      const res = await client.query(
        `UPDATE mf_sandbox.pilot_enrollment_request
         SET status = $2, decision_note = $3, updated_at = clock_timestamp()
         WHERE id = $1 RETURNING *`,
        [id, status, decisionNote],
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      await client.query('COMMIT');
      return [200, { sandbox: true, item: res.rows[0] }];
    }

    await client.query('ROLLBACK');
    return [404, { error: 'NOT_FOUND' }];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    const msg = String(err?.message || 'INVALID_REQUEST');
    if (msg === 'AUTH_REQUIRED' || err?.code === '42501') return [401, { error: 'AUTH_REQUIRED' }];
    return [400, { error: msg }];
  } finally {
    client.release();
  }
}
