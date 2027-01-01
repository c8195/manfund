import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const { Pool } = pg;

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

function deterministicUuid(tag) {
  const hex = createHash('sha256').update(`manfund-synthetic-seed-v1:${tag}`, 'utf8').digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const LOCAL_ENV = loadLocalEnv();
const ISSUER = (LOCAL_ENV.OIDC_ISSUER || 'http://127.0.0.1:18080/realms/manfund').replace(/\/+$/, '');
const AUDIENCE = LOCAL_ENV.OIDC_CLIENT_ID || 'manfund-web';
const DEMO_PASSWORD = LOCAL_ENV.SYNTHETIC_DEMO_PASSWORD || 'SyntheticDemo!2026';

export const SYNTHETIC_USERS = [
  {
    key: 'director',
    email: 'ananya.director@example.invalid',
    handle: 'ananya_rao',
    stageName: 'Ananya Rao',
    persona: 'director',
    pronouns: 'she/her',
    bio: 'Feature film & neo-noir director based in Hyderabad. Building Monsoon Noir with independent regional crews.',
  },
  {
    key: 'producer',
    email: 'vikram.producer@example.invalid',
    handle: 'vikram_menon',
    stageName: 'Vikram Menon',
    persona: 'producer',
    pronouns: 'he/him',
    bio: 'Creative producer focused on grounded South Asian thrillers, tight schedules, and transparent crew credits.',
  },
  {
    key: 'dop',
    email: 'meera.dop@example.invalid',
    handle: 'meera_lens',
    stageName: 'Meera Iyer',
    persona: 'director',
    pronouns: 'she/her',
    bio: 'Cinematographer working across anamorphic night exteriors and natural-light character dramas.',
  },
  {
    key: 'editor',
    email: 'kabir.editor@example.invalid',
    handle: 'kabir_cuts',
    stageName: 'Kabir Sharma',
    persona: 'editor',
    pronouns: 'he/him',
    bio: 'Offline/online picture editor passionate about rhythm, sound-led transitions, and long-form series arcs.',
  },
  {
    key: 'sound',
    email: 'priya.sound@example.invalid',
    handle: 'priya_sound',
    stageName: 'Priya Nair',
    persona: 'sound',
    pronouns: 'she/her',
    bio: 'Production sound mixer & supervising sound designer capturing live room tone and atmospheric foley.',
  },
  {
    key: 'writer',
    email: 'rohan.writer@example.invalid',
    handle: 'rohan_scripts',
    stageName: 'Rohan Deshmukh',
    persona: 'screenwriter',
    pronouns: 'he/him',
    bio: 'Screenwriter & dialogue writer developing bilingual mystery series and intimate chamber shorts.',
  },
  {
    key: 'casting',
    email: 'divya.casting@example.invalid',
    handle: 'divya_casts',
    stageName: 'Divya Krishnan',
    persona: 'casting_director',
    pronouns: 'she/her',
    bio: 'Casting director discovering first-time theatre actors and multilingual ensemble performers.',
  },
  {
    key: 'actor',
    email: 'arjun.actor@example.invalid',
    handle: 'arjun_verma',
    stageName: 'Arjun Verma',
    persona: 'actor',
    pronouns: 'he/him',
    bio: 'Stage and screen actor fluent in Telugu, Hindi, and English. Available for indie features and shorts.',
  },
  {
    key: 'lineprod',
    email: 'sana.lineprod@example.invalid',
    handle: 'sana_lineprod',
    stageName: 'Sana Siddiqui',
    persona: 'line_producer',
    pronouns: 'she/her',
    bio: 'Line producer & UPM specializing in night-shoot permits, multi-location logistics, and budget discipline.',
  },
  {
    key: 'upm',
    email: 'karthik.upm@example.invalid',
    handle: 'karthik_upm',
    stageName: 'Karthik Reddy',
    persona: 'upm',
    pronouns: 'he/him',
    bio: 'Unit production manager coordinating camera/lighting packages and safety-first location workflows.',
  },
  {
    key: 'critic',
    email: 'tara.critic@example.invalid',
    handle: 'tara_cinema',
    stageName: 'Tara Chatterjee',
    persona: 'actor',
    pronouns: 'she/her',
    bio: 'Independent film critic covering festival shorts, restoration screenings, and debut filmmakers.',
  },
  {
    key: 'reviewer',
    email: 'nisha.reviewer@example.invalid',
    handle: 'nisha_review',
    stageName: 'Nisha Kulkarni',
    persona: 'producer',
    pronouns: 'she/her',
    bio: 'Independent project verification & community standards reviewer (synthetic local demo account).',
  },
].map((u) => ({
  ...u,
  id: deterministicUuid(`user:${u.key}`),
  subject: `synth-${u.key}`,
}));

const userByKey = Object.fromEntries(SYNTHETIC_USERS.map((u) => [u.key, u]));

export const SYNTHETIC_PROJECTS = [
  {
    key: 'monsoon-noir',
    id: deterministicUuid('project:monsoon-noir'),
    ownerKey: 'director',
    title: 'Monsoon Noir',
    format: 'film',
    region: 'Hyderabad',
    primaryLanguage: 'Telugu',
    summary: 'Atmospheric neo-noir feature set over four rainy nights in Old City Hyderabad.',
  },
  {
    key: 'deccan-echoes',
    id: deterministicUuid('project:deccan-echoes'),
    ownerKey: 'producer',
    title: 'Deccan Echoes',
    format: 'series',
    region: 'Bengaluru',
    primaryLanguage: 'Hindi',
    summary: 'Six-episode anthology mystery tracing forgotten radio recordings across the Deccan plateau.',
    episodes: [
      { num: 1, title: 'Episode 1: Static at Midnight' },
      { num: 2, title: 'Episode 2: The Lost Repeater' },
      { num: 3, title: 'Episode 3: Signal Across the Dam' },
    ],
  },
  {
    key: 'rhythm-madras',
    id: deterministicUuid('project:rhythm-madras'),
    ownerKey: 'writer',
    title: 'Rhythm of Marina',
    format: 'short',
    region: 'Chennai',
    primaryLanguage: 'Tamil',
    summary: 'Intimate 18-minute short film following a percussionist and a night-shift sound recordist.',
  },
];

export const SYNTHETIC_OPPORTUNITIES = [
  {
    key: 'mn-dop',
    projectKey: 'monsoon-noir',
    ownerKey: 'director',
    department: 'camera_dit',
    craftId: 'cinematographer',
    title: 'Director of Photography (Night Exteriors)',
    duties: 'Lead lighting & visual language for 18 rainy night exterior shooting days.',
    language: 'Telugu',
    region: 'Hyderabad',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 180000,
    amountMax: 240000,
    payBasis: 'PROJECT',
  },
  {
    key: 'mn-sound',
    projectKey: 'monsoon-noir',
    ownerKey: 'director',
    department: 'production_sound',
    craftId: 'sound',
    title: 'Production Sound Mixer',
    duties: 'Capture clean dialogue and rain ambience with boom and dual-lav rigs.',
    language: 'Telugu',
    region: 'Hyderabad',
    engagementType: 'FREELANCE',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 95000,
    amountMax: 130000,
    payBasis: 'PROJECT',
  },
  {
    key: 'de-editor',
    projectKey: 'deccan-echoes',
    ownerKey: 'producer',
    department: 'post_vfx_color',
    craftId: 'editor',
    title: 'Series Offline Editor (Ep 1–3)',
    duties: 'Assemble, refine, and lock picture for the first three episodes with showrunner notes.',
    language: 'Hindi',
    region: 'Bengaluru',
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 220000,
    amountMax: 300000,
    payBasis: 'PROJECT',
  },
  {
    key: 'de-lead',
    projectKey: 'deccan-echoes',
    ownerKey: 'producer',
    department: 'casting_acting',
    craftId: 'actor',
    title: 'Supporting Actor — Archivist Role',
    duties: 'Featured recurring role across episodes 1, 3, and 5; bilingual Hindi/English.',
    language: 'Hindi',
    region: 'Bengaluru',
    engagementType: 'FREELANCE',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 8000,
    amountMax: 12000,
    payBasis: 'DAY',
  },
  {
    key: 'rm-ad',
    projectKey: 'rhythm-madras',
    ownerKey: 'writer',
    department: 'directing_onset',
    craftId: 'first_ad',
    title: '1st Assistant Director (Weekend Shoot)',
    duties: 'Prepare stripboard, call sheets, and safety brief for a 4-day Chennai shoot.',
    language: 'Tamil',
    region: 'Chennai',
    engagementType: 'VOLUNTEER',
    payStatus: 'UNPAID',
    currency: null,
    amountMin: null,
    amountMax: null,
    payBasis: null,
  },
  {
    key: 'rm-pa',
    projectKey: 'rhythm-madras',
    ownerKey: 'writer',
    department: 'production_office',
    craftId: 'production_assistant',
    title: 'On-Set Production Assistant (Internship)',
    duties: 'Assist unit coordination, props log, and crew hospitality during 4-day shoot.',
    language: 'Tamil',
    region: 'Chennai',
    engagementType: 'INTERNSHIP',
    payStatus: 'PAID',
    currency: 'INR',
    amountMin: 6000,
    amountMax: 8000,
    payBasis: 'PROJECT',
    compensationPeriod: '4-day shoot stipend',
  },
].map((o) => ({ ...o, id: deterministicUuid(`opp:${o.key}`) }));

export const SYNTHETIC_POSTS = [
  ['p1', 'director', 'UPDATE', 'Monsoon Noir Night Test Complete', 'Wrapped our rain-bar camera test at Charminar outskirts last night. Sodium-vapor practicals paired with a 35mm T2 held skin tones beautifully.', ['cinematography', 'monsoon-noir', 'hyderabad']],
  ['p2', 'dop', 'QUESTION', 'Best low-cost rain protection for matte box?', 'Shooting four consecutive monsoon nights soon. What are your favorite DIY or rental deflector setups that keep noise down for sync sound?', ['camera', 'sound', 'diy']],
  ['p3', 'producer', 'UPDATE', 'Deccan Echoes Writers Room Locked', 'All six episode outlines are locked and moving into casting & location scout week. Huge respect to everyone who shared archival radio stories.', ['series', 'writing', 'bengaluru']],
  ['p4', 'sound', 'UPDATE', 'Live Room Tone Checklist', 'Reminder for indie crews: always reserve 60 uninterrupted seconds at each location before strike. Your dialogue editor will thank you later.', ['sound', 'post-production']],
  ['p5', 'editor', 'REVIEW', 'Notes on Pacing in Regional Thrillers', 'Watched three debut festival shorts this week. The strongest cuts trusted silence over temp score and held reactions two beats longer.', ['editing', 'review', 'festival']],
  ['p6', 'writer', 'UPDATE', 'Rhythm of Marina Script Locked (v3)', 'Trimmed two transition scenes to keep the runtime crisp at 18 minutes. Next step: table read with percussionists in Mylapore.', ['short-film', 'script', 'chennai']],
  ['p7', 'casting', 'UPDATE', 'Why Self-Tape Lighting Beats Gear', 'A bright window at 45 degrees and a quiet room beat a rented studio every time. Skip heavy color grades on auditions—let us see your natural expression.', ['casting', 'actors']],
  ['p8', 'actor', 'QUESTION', 'Tips for bilingual Hindi-Telugu continuity?', 'Prepping for a scene that switches mid-monologue. How do other performers stay anchored when shifting cadence between languages?', ['acting', 'bilingual']],
  ['p9', 'lineprod', 'UPDATE', 'Night Shoot Permit Buffer', 'Always pad municipal permit applications by at least 10 working days during festival months. Keeps unit schedules calm and crew rest intact.', ['production', 'permits']],
  ['p10', 'upm', 'NEWS_SUBMISSION', 'Independent Short Film Screening Lineup', 'Our local collective is hosting a free community screening of 5 debut shorts next Friday. Open Q&A with camera and sound crews afterwards.', ['events', 'screening']],
  ['p11', 'critic', 'REVIEW', 'Indie Spotlight: Sound-First Storytelling', 'This season’s standout regional shorts treat environmental sound as a co-lead character rather than wallpaper behind dialogue.', ['criticism', 'sound']],
  ['p12', 'reviewer', 'UPDATE', 'Synthetic Demo Environment Live', 'All accounts ending in @example.invalid are synthetic local demo profiles created for testing Studio Vault, hiring, and community flows.', ['demo', 'synthetic']],
  ['p13', 'director', 'UPDATE', 'Studio Vault Watermark Verification', 'Uploaded our revised Scene 12 lighting ref into the encrypted Studio Vault. Safe Exam Browser launch keeps scripts strictly read-only.', ['vault', 'security']],
  ['p14', 'producer', 'QUESTION', 'Preferred call-sheet format for small crews?', 'Do you prefer a single-page mobile-friendly PDF or a structured board view synced with department tasks?', ['workflow', 'callsheet']],
].map(([key, authorKey, kind, title, body, tags]) => ({
  id: deterministicUuid(`post:${key}`),
  key,
  authorKey,
  kind,
  title,
  body,
  tags,
}));

export const SYNTHETIC_EVENTS = [
  ['e1', 'director', 'Old City Night Lighting Walkthrough (Free)', 'Informal lens and practical lighting breakdown before Monsoon Noir starts principal photography.', 3, 2, 40, false, 'Hyderabad, Banjara Hills'],
  ['e2', 'sound', 'Sync Sound & Foley Online Workshop', 'Hands-on Q&A covering boom placement in noisy urban apartments and dialogue cleanup.', 6, 1.5, 120, true, 'Online'],
  ['e3', 'casting', 'Indie Actors Open Table Read', 'Read two scenes from upcoming shorts and swap constructive feedback with directors.', 10, 2, 50, true, 'Online'],
  ['e4', 'critic', 'Deccan Indie Shorts Free Screening', 'Community screening of four regional short films followed by an audience discussion.', 14, 2.5, 80, false, 'Bengaluru, Indiranagar'],
].map(([key, organizerKey, title, description, daysAhead, durationHours, capacity, isOnline, publicArea]) => ({
  id: deterministicUuid(`event:${key}`),
  key,
  organizerKey,
  title,
  description,
  daysAhead,
  durationHours,
  capacity,
  isOnline,
  publicArea,
}));

export const SYNTHETIC_LISTINGS = [
  ['l1', 'upm', 'EQUIPMENT', 'Compact Anamorphic Lens Set (35/50/75mm)', 'Well-maintained vintage-coated primes available for indie feature introductions.', 'Hyderabad', 'Jubilee Hills'],
  ['l2', 'lineprod', 'LOCATION', 'Heritage Courtyard House (Day/Night Friendly)', 'Quiet tiled courtyard with generator access and parking for 2 unit vans.', 'Hyderabad', 'Secunderabad'],
  ['l3', 'sound', 'EQUIPMENT', 'Field Sound Kit (Dual Lav + Shotgun + Recorder)', 'Timecode-ready portable sound kit ideal for shorts and documentaries.', 'Bengaluru', 'Koramangala'],
  ['l4', 'producer', 'PROP', '1970s Broadcast Radio Console & Props', 'Authentic restored vintage studio props suitable for period dramas.', 'Chennai', 'Adyar'],
].map(([key, ownerKey, resourceType, title, description, region, area]) => ({
  id: deterministicUuid(`listing:${key}`),
  key,
  ownerKey,
  resourceType,
  title,
  description,
  region,
  area,
}));

function assertLoopbackIssuer(rawIssuer) {
  const match = /^(http:\/\/(?:127\.0\.0\.1|localhost):\d+)\/realms\/([a-zA-Z0-9_-]+)$/.exec(rawIssuer);
  if (!match) {
    throw new Error(`REFUSING_NON_LOOPBACK_KEYCLOAK_ISSUER:${rawIssuer}`);
  }
  return { origin: match[1], realm: match[2] };
}

async function provisionKeycloakUsers() {
  const { origin, realm } = assertLoopbackIssuer(ISSUER);
  const adminUser = (LOCAL_ENV.KC_BOOTSTRAP_ADMIN_USERNAME || '').trim();
  const adminPass = LOCAL_ENV.KC_BOOTSTRAP_ADMIN_PASSWORD || '';
  if (!adminUser || !adminPass) {
    throw new Error('Missing KC_BOOTSTRAP_ADMIN_USERNAME or KC_BOOTSTRAP_ADMIN_PASSWORD in env/.env.local.');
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

  // Align live local Keycloak realm lifespans with infra/keycloak/manfund-realm.json
  const realmRes = await fetch(`${origin}/admin/realms/${realm}`, { headers, signal: AbortSignal.timeout(5000) });
  if (!realmRes.ok) throw new Error(`Failed to read realm ${realm} (HTTP ${realmRes.status}).`);
  const realmJson = await realmRes.json();
  const beforeLifespans = {
    accessTokenLifespan: realmJson.accessTokenLifespan,
    ssoSessionIdleTimeout: realmJson.ssoSessionIdleTimeout,
    ssoSessionMaxLifespan: realmJson.ssoSessionMaxLifespan,
  };
  realmJson.accessTokenLifespan = 3600;
  realmJson.ssoSessionIdleTimeout = 43200;
  realmJson.ssoSessionMaxLifespan = 86400;
  realmJson.loginWithEmailAllowed = true;
  const updRealmRes = await fetch(`${origin}/admin/realms/${realm}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(realmJson),
    signal: AbortSignal.timeout(5000),
  });
  if (!updRealmRes.ok) throw new Error(`Failed to update realm lifespans (HTTP ${updRealmRes.status}).`);
  console.log('Updated local Keycloak realm lifespans:', JSON.stringify({
    before: beforeLifespans,
    after: {
      accessTokenLifespan: realmJson.accessTokenLifespan,
      ssoSessionIdleTimeout: realmJson.ssoSessionIdleTimeout,
      ssoSessionMaxLifespan: realmJson.ssoSessionMaxLifespan,
    },
  }));

  const subjectByKey = {};
  for (const u of SYNTHETIC_USERS) {
    const [firstName, ...rest] = u.stageName.split(' ');
    const lastName = rest.join(' ') || 'Demo';
    const lookupRes = await fetch(
      `${origin}/admin/realms/${realm}/users?exact=true&email=${encodeURIComponent(u.email)}`,
      { headers, signal: AbortSignal.timeout(5000) },
    );
    if (!lookupRes.ok) throw new Error(`Keycloak user lookup failed for ${u.email} (HTTP ${lookupRes.status}).`);
    const matches = await lookupRes.json();
    let kcUserId = matches[0]?.id ?? null;

    if (!kcUserId) {
      const createRes = await fetch(`${origin}/admin/realms/${realm}/users`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          username: u.email,
          email: u.email,
          firstName,
          lastName,
          enabled: true,
          emailVerified: true,
          requiredActions: [],
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!createRes.ok && createRes.status !== 409) {
        throw new Error(`Keycloak user create failed for ${u.email} (HTTP ${createRes.status}).`);
      }
      const loc = createRes.headers.get('location') || '';
      kcUserId = loc.split('/').pop() || null;
      if (!kcUserId) {
        const retryRes = await fetch(
          `${origin}/admin/realms/${realm}/users?exact=true&email=${encodeURIComponent(u.email)}`,
          { headers, signal: AbortSignal.timeout(5000) },
        );
        const retryMatches = await retryRes.json();
        kcUserId = retryMatches[0]?.id ?? null;
      }
    } else {
      await fetch(`${origin}/admin/realms/${realm}/users/${encodeURIComponent(kcUserId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ...matches[0],
          firstName,
          lastName,
          enabled: true,
          emailVerified: true,
          requiredActions: [],
        }),
        signal: AbortSignal.timeout(5000),
      });
    }
    if (!kcUserId) throw new Error(`Could not resolve Keycloak user ID for ${u.email}`);

    const pwRes = await fetch(`${origin}/admin/realms/${realm}/users/${encodeURIComponent(kcUserId)}/reset-password`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        type: 'password',
        value: DEMO_PASSWORD,
        temporary: false,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!pwRes.ok) {
      throw new Error(`Keycloak password set failed for ${u.email} (HTTP ${pwRes.status}).`);
    }
    subjectByKey[u.key] = kcUserId;
  }
  console.log(`Provisioned/updated ${Object.keys(subjectByKey).length} synthetic users in local Keycloak realm '${realm}'.`);
  return subjectByKey;
}

function printCredentialsTable() {
  console.log('\n=== MAN-FUND Synthetic Local Demo Accounts (@example.invalid ONLY) ===');
  console.log('Keycloak demo password (if provisioned via --keycloak):', DEMO_PASSWORD);
  console.log('Role'.padEnd(11), 'Handle'.padEnd(16), 'Persona'.padEnd(17), 'Email'.padEnd(36), 'Seeded ownership');
  console.log('-'.repeat(110));
  const ownershipNote = {
    director: 'Project: Monsoon Noir (Vault READY, 2 roles)',
    producer: 'Project: Deccan Echoes (Vault READY, 2 roles)',
    writer: 'Project: Rhythm of Marina (2 roles)',
    dop: 'App: mn-dop (SHORTLISTED)',
    sound: 'App: mn-sound (INTERVIEWING), Listing: l3',
    editor: 'App: de-editor (SUBMITTED)',
    actor: 'App: de-lead (SHORTLISTED)',
    upm: 'App: rm-ad (SUBMITTED), Listing: l1',
    lineprod: 'Listing: l2 (Heritage Courtyard)',
    casting: 'Event: e3 (Open Table Read)',
    critic: 'Event: e4 (Indie Shorts Screening)',
    reviewer: 'Non-candidate Vault grant (READ_METADATA)',
  };
  for (const u of SYNTHETIC_USERS) {
    console.log(
      u.key.padEnd(11),
      `@${u.handle}`.padEnd(16),
      u.persona.padEnd(17),
      u.email.padEnd(36),
      ownershipNote[u.key] || '',
    );
  }
  console.log('');
  console.log(`Projects      : ${SYNTHETIC_PROJECTS.length} (${SYNTHETIC_PROJECTS.map((p) => p.title).join(', ')})`);
  console.log(`Opportunities : ${SYNTHETIC_OPPORTUNITIES.length}`);
  console.log(`Feed posts    : ${SYNTHETIC_POSTS.length}`);
  console.log(`Events (free) : ${SYNTHETIC_EVENTS.length}`);
  console.log(`Listings      : ${SYNTHETIC_LISTINGS.length}`);
  console.log('Studio Vaults : 2 READY (Monsoon Noir w/ folder+script+3 tasks+grant, Deccan Echoes w/ folder+2 tasks)');
}

function assertLoopbackDatabaseUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error(`REFUSING_NON_LOOPBACK_DB_HOST:${host}`);
  }
  if (parsed.pathname.replace(/^\//, '') !== 'manfund_synthetic') {
    throw new Error(`REFUSING_NON_SYNTHETIC_DB:${parsed.pathname}`);
  }
}

async function seedDatabase(connectionString, subjectOverrides = {}) {
  assertLoopbackDatabaseUrl(connectionString);
  const pool = new Pool({ connectionString, max: 2, ssl: false });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const dbCheck = await client.query("SELECT current_database() AS db");
    if (dbCheck.rows[0]?.db !== 'manfund_synthetic') {
      throw new Error('SYNTHETIC_DB_ONLY');
    }

    // 1. 12 Synthetic Accounts, External Identities, Handles & Profiles
    for (const u of SYNTHETIC_USERS) {
      const boundSubject = subjectOverrides[u.key] || u.subject;
      await client.query(
        `INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status)
         VALUES ($1, $2, clock_timestamp(), clock_timestamp(), true, 'ACTIVE')
         ON CONFLICT (id) DO NOTHING`,
        [u.id, u.email],
      );
      if (subjectOverrides[u.key]) {
        await client.query(
          `DELETE FROM mf_identity.external_identity
           WHERE account_id = $1 AND issuer = $2 AND subject <> $3`,
          [u.id, ISSUER, boundSubject],
        );
      }
      await client.query(
        `INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at)
         VALUES ($1, $2, $3, $4, clock_timestamp() + interval '30 days')
         ON CONFLICT (issuer, subject) DO UPDATE SET
           audience = EXCLUDED.audience,
           subject_expires_at = EXCLUDED.subject_expires_at`,
        [ISSUER, boundSubject, u.id, AUDIENCE],
      );
      await client.query(
        `INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
         VALUES ($1, $2)
         ON CONFLICT (account_id) DO NOTHING`,
        [u.id, u.handle],
      );
      await client.query(
        `INSERT INTO mf_profile.person_profile (account_id, stage_name, pronouns, bio, bio_public, active_persona)
         VALUES ($1, $2, $3, $4, true, $5)
         ON CONFLICT (account_id) DO NOTHING`,
        [u.id, u.stageName, u.pronouns, u.bio, u.persona],
      );
    }

    // 2. 3 Verified Synthetic Projects + Series Episodes
    for (const p of SYNTHETIC_PROJECTS) {
      const owner = userByKey[p.ownerKey];
      await client.query(
        `INSERT INTO mf_opportunities.project
           (id, owner_id, title, format, region, primary_language, summary, publisher_verified, photo_id_live_match, evidence_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, true, 'APPROVED')
         ON CONFLICT (id) DO NOTHING`,
        [p.id, owner.id, p.title, p.format, p.region, p.primaryLanguage, p.summary],
      );
      if (p.episodes) {
        for (const ep of p.episodes) {
          await client.query(
            `INSERT INTO mf_opportunities.episode (id, project_id, owner_id, episode_number, title)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (project_id, episode_number) DO NOTHING`,
            [deterministicUuid(`ep:${p.key}:${ep.num}`), p.id, owner.id, ep.num, ep.title],
          );
        }
      }
    }

    // 3. 6 Published Role Calls / Opportunities
    const projectByKey = Object.fromEntries(SYNTHETIC_PROJECTS.map((p) => [p.key, p]));
    for (const o of SYNTHETIC_OPPORTUNITIES) {
      const proj = projectByKey[o.projectKey];
      const owner = userByKey[o.ownerKey];
      await client.query(
        `INSERT INTO mf_opportunities.opportunity
           (id, project_id, owner_id, department, craft_id, title, duties, language, region, engagement_type,
            pay_status, currency, amount_min, amount_max, pay_basis, compensation_period, status, published_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'PUBLISHED',clock_timestamp())
         ON CONFLICT (id) DO NOTHING`,
        [
          o.id, proj.id, owner.id, o.department, o.craftId, o.title, o.duties, o.language, o.region,
          o.engagementType, o.payStatus, o.currency, o.amountMin, o.amountMax, o.payBasis, o.compensationPeriod ?? null,
        ],
      );
    }

    // 4. Sample Applications (human actor metadata preserved per MF-098)
    const apps = [
      ['app1', 'mn-dop', 'dop', 'SHORTLISTED', 'Shortlisted after reviewing night-exterior anamorphic reel.'],
      ['app2', 'mn-sound', 'sound', 'INTERVIEWING', 'Strong live-rain dialogue experience; round 1 scheduled.'],
      ['app3', 'de-editor', 'editor', 'SUBMITTED', 'Portfolio includes two 6-episode anthology thrillers.'],
      ['app4', 'de-lead', 'actor', 'SHORTLISTED', 'Strong bilingual audition self-tape.'],
      ['app5', 'rm-ad', 'upm', 'SUBMITTED', 'Happy to assist weekend shoot logistics in Chennai.'],
    ];
    for (const [key, oppKey, applicantKey, status, coverNote] of apps) {
      const opp = SYNTHETIC_OPPORTUNITIES.find((x) => x.key === oppKey);
      const proj = projectByKey[opp.projectKey];
      const owner = userByKey[opp.ownerKey];
      const applicant = userByKey[applicantKey];
      await client.query(
        `INSERT INTO mf_hiring.application
           (id, opportunity_id, project_id, owner_id, applicant_id, cover_note, qualifying_basis, status, human_actor_id, submitted_at)
         VALUES ($1,$2,$3,$4,$5,$6,'CLEARED_PORTFOLIO',$7,$8,clock_timestamp())
         ON CONFLICT (id) DO NOTHING`,
        [
          deterministicUuid(`app:${key}`), opp.id, proj.id, owner.id, applicant.id,
          coverNote, status, status === 'SUBMITTED' ? null : owner.id,
        ],
      );
    }

    // 5. Follow Graph
    const follows = [
      ['director', 'dop'], ['director', 'sound'], ['director', 'editor'], ['director', 'producer'],
      ['producer', 'writer'], ['producer', 'editor'], ['producer', 'casting'], ['producer', 'actor'],
      ['dop', 'director'], ['sound', 'director'], ['editor', 'producer'], ['critic', 'director'],
      ['critic', 'writer'], ['actor', 'casting'], ['lineprod', 'upm'], ['upm', 'lineprod'],
    ];
    for (const [fKey, tKey] of follows) {
      await client.query(
        `INSERT INTO mf_community.follow_edge (follower_id, target_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [userByKey[fKey].id, userByKey[tKey].id],
      );
    }

    // 6. 14 Community Feed Posts + Comments + 2 Non-Financial Polls
    for (let i = 0; i < SYNTHETIC_POSTS.length; i += 1) {
      const p = SYNTHETIC_POSTS[i];
      await client.query(
        `INSERT INTO mf_community.feed_post
           (id, author_id, post_kind, title, body, visibility, tags, moderation_state, reaction_count, created_at)
         VALUES ($1,$2,$3,$4,$5,'PUBLIC',$6,'VISIBLE',$7,clock_timestamp() - make_interval(hours => $8))
         ON CONFLICT (id) DO NOTHING`,
        [p.id, userByKey[p.authorKey].id, p.kind, p.title, p.body, p.tags, (i % 7) + 2, (i + 1) * 3],
      );
    }
    const comments = [
      ['c1', 'p1', 'dop', 'Those sodium practicals saved us two stops in the rain test!'],
      ['c2', 'p2', 'sound', 'Neoprene cover plus an angled clear hood keeps patter noise way down.'],
      ['c3', 'p3', 'editor', 'Excited to jump into the Episode 1 assembly next month.'],
      ['c4', 'p7', 'actor', 'Thank you—switching to natural window light improved my callbacks immediately.'],
    ];
    for (const [key, postKey, authorKey, body] of comments) {
      const post = SYNTHETIC_POSTS.find((x) => x.key === postKey);
      await client.query(
        `INSERT INTO mf_community.post_comment (id, post_id, author_id, body)
         VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
        [deterministicUuid(`comment:${key}`), post.id, userByKey[authorKey].id, body],
      );
    }
    const polls = [
      ['poll1', 'director', 'Favorite aspect ratio for night-rain urban noir?', ['2.39:1 Scope', '1.85:1 Flat', '4:3 Academy', '16:9']],
      ['poll2', 'producer', 'Preferred format for crew call sheets?', ['Single-page PDF', 'Interactive Task Board', 'Both synced']],
    ];
    for (const [key, creatorKey, question, options] of polls) {
      await client.query(
        `INSERT INTO mf_community.creative_poll (id, creator_id, question, options, is_financial_offering)
         VALUES ($1,$2,$3,$4,false) ON CONFLICT (id) DO NOTHING`,
        [deterministicUuid(`poll:${key}`), userByKey[creatorKey].id, question, options],
      );
    }

    // 7. 4 Free Community Events (ticket_price_enabled = false)
    for (const ev of SYNTHETIC_EVENTS) {
      await client.query(
        `INSERT INTO mf_events.community_event
           (id, organizer_id, title, description, starts_at, ends_at, capacity, is_online, public_area, ticket_price_enabled, status)
         VALUES (
           $1,$2,$3,$4,
           clock_timestamp() + make_interval(days => $5),
           clock_timestamp() + make_interval(days => $5, hours => $6),
           $7,$8,$9,false,'PUBLISHED'
         )
         ON CONFLICT (id) DO NOTHING`,
        [ev.id, userByKey[ev.organizerKey].id, ev.title, ev.description, ev.daysAhead, Math.ceil(ev.durationHours), ev.capacity, ev.isOnline, ev.publicArea],
      );
    }

    // 8. 4 Introductions-Only Marketplace Listings
    for (const l of SYNTHETIC_LISTINGS) {
      await client.query(
        `INSERT INTO mf_marketplace.resource_listing
           (id, owner_id, resource_type, title, description, region, privacy_safe_area, status, inventory_state)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'PUBLISHED','AVAILABLE')
         ON CONFLICT (id) DO NOTHING`,
        [l.id, userByKey[l.ownerKey].id, l.resourceType, l.title, l.description, l.region, l.area],
      );
    }

    // 9. 2 READY Studio Vaults + Folders + Immutable Script Doc + Tasks + Non-Candidate Grant
    const mnProj = projectByKey['monsoon-noir'];
    const deProj = projectByKey['deccan-echoes'];
    const mnVaultId = deterministicUuid('vault:monsoon-noir');
    const deVaultId = deterministicUuid('vault:deccan-echoes');
    await client.query(
      `INSERT INTO mf_vault.studio_vault (id, project_id, owner_id, status, storage_policy_ok, access_policy_ok)
       VALUES ($1,$2,$3,'READY',true,true), ($4,$5,$6,'READY',true,true)
       ON CONFLICT (project_id) DO NOTHING`,
      [mnVaultId, mnProj.id, userByKey.director.id, deVaultId, deProj.id, userByKey.producer.id],
    );
    await client.query(
      `INSERT INTO mf_vault.vault_grant (id, vault_id, owner_id, grantee_id, scope, is_candidate_membership, expires_at)
       VALUES ($1,$2,$3,$4,'READ_METADATA',false,clock_timestamp() + interval '7 days')
       ON CONFLICT (id) DO NOTHING`,
      [deterministicUuid('grant:mn-reviewer'), mnVaultId, userByKey.director.id, userByKey.reviewer.id],
    );
    const mnScriptsFolder = deterministicUuid('folder:mn-scripts');
    const mnScheduleFolder = deterministicUuid('folder:mn-schedule');
    const deFolder = deterministicUuid('folder:de-room');
    await client.query(
      `INSERT INTO mf_engagements.vault_folder (id, vault_id, project_id, owner_id, name, visibility, department, requires_lockdown)
       VALUES
         ($1,$2,$3,$4,'Production Scripts','DEPARTMENT_ONLY','Camera',true),
         ($5,$2,$3,$4,'Call Sheets & Schedule','ALL_ACTIVE_MEMBERS',NULL,false),
         ($6,$7,$8,$9,'Writers Room Notes','ALL_ACTIVE_MEMBERS',NULL,false)
       ON CONFLICT (id) DO NOTHING`,
      [
        mnScriptsFolder, mnVaultId, mnProj.id, userByKey.director.id,
        mnScheduleFolder,
        deFolder, deVaultId, deProj.id, userByKey.producer.id,
      ],
    );
    const mnDocId = deterministicUuid('doc:mn-script-v4');
    const mnDocVerId = deterministicUuid('docver:mn-script-v4:1');
    const mnPageJson = JSON.stringify([
      'MONSOON NOIR — SYNTHETIC SHOOTING SCRIPT EXCERPT\nINT. OLD CITY TEA STALL - NIGHT (RAIN)\nSodium practicals shimmer across wet basalt. Fictional demo page 1.',
      'EXT. CHARMINAR ALLEY - NIGHT (RAIN)\nSound cue: distant thunder, steady boom room tone. Fictional demo page 2.',
    ]);
    const mnDocSha = createHash('sha256').update(mnPageJson, 'utf8').digest('hex');
    await client.query(
      `INSERT INTO mf_engagements.vault_document (id, vault_id, project_id, folder_id, owner_id, title, doc_kind, current_version_id)
       VALUES ($1,$2,$3,$4,$5,'Monsoon Noir — Shooting Script (Draft 4)','SCRIPT',NULL)
       ON CONFLICT (id) DO NOTHING`,
      [mnDocId, mnVaultId, mnProj.id, mnScriptsFolder, userByKey.director.id],
    );
    await client.query(
      `INSERT INTO mf_engagements.document_version (id, document_id, project_id, version_number, revision_label, sha256_digest, page_count, synthetic_pages, created_by)
       VALUES ($1,$2,$3,1,'Rev 1 (Synthetic)',$4,2,$5::jsonb,$6)
       ON CONFLICT (document_id, version_number) DO NOTHING`,
      [mnDocVerId, mnDocId, mnProj.id, mnDocSha, mnPageJson, userByKey.director.id],
    );
    await client.query(
      `UPDATE mf_engagements.vault_document SET current_version_id = $2
       WHERE id = $1 AND current_version_id IS NULL`,
      [mnDocId, mnDocVerId],
    );
    const tasks = [
      ['t1', mnProj.id, userByKey.director.id, 'Camera', 'Lock rain-bar night lighting test', 'IN_PROGRESS', true],
      ['t2', mnProj.id, userByKey.director.id, 'Sound', 'Confirm dual-lav waterproof packs', 'TODO', false],
      ['t3', mnProj.id, userByKey.director.id, 'Production', 'Finalize Old City night-shoot permits', 'TODO', false],
      ['t4', deProj.id, userByKey.producer.id, 'Post', 'Prepare Episode 1 assembly ingest checklist', 'TODO', true],
      ['t5', deProj.id, userByKey.producer.id, 'Casting', 'Confirm callbacks for Archivist role', 'IN_PROGRESS', false],
    ];
    for (const [tKey, projId, ownerId, dept, title, status, firstResp] of tasks) {
      await client.query(
        `INSERT INTO mf_engagements.project_task (id, project_id, owner_id, department, title, status, is_first_responsibility, due_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,CURRENT_DATE + 7)
         ON CONFLICT (id) DO NOTHING`,
        [deterministicUuid(`task:${tKey}`), projId, ownerId, dept, title, status, firstResp],
      );
    }

    await client.query('COMMIT');
    console.log('Seeded synthetic dataset cleanly into manfund_synthetic (idempotent).');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const useKeycloak = args.includes('--keycloak');
const dbUrl = LOCAL_ENV.SYNTHETIC_ADMIN_DATABASE_URL || LOCAL_ENV.DATABASE_URL || '';

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed-synthetic-app.mjs')) {
  printCredentialsTable();
  if (!apply && !useKeycloak) {
    console.log('Dry-run complete. Re-run with --apply (and optional --keycloak) plus SYNTHETIC_ADMIN_DATABASE_URL pointing to loopback manfund_synthetic.');
  } else {
    (async () => {
      const subjectOverrides = useKeycloak ? await provisionKeycloakUsers() : {};
      if (apply) {
        if (!dbUrl) {
          throw new Error('Missing SYNTHETIC_ADMIN_DATABASE_URL or DATABASE_URL.');
        }
        await seedDatabase(dbUrl, subjectOverrides);
      }
    })().catch((err) => {
      console.error('Seed failed:', err?.message || err);
      process.exit(1);
    });
  }
}
