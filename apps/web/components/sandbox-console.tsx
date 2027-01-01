'use client';

import { Lock } from 'lucide-react';
import { useCallback, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { apiFetch, type ProxyApiPostEndpoint } from '../lib/api';
import { useI18n, type Locale } from '../lib/i18n';
import { DisabledReason } from './tooltip';
import { Alert, Badge } from './ui';

type TabKey = 'adr012' | 'adr019' | 'adr020' | 'federation' | 'catalog' | 'pilot';

interface EscrowRow { id: string; title: string; counterparty_label: string; currency: string; amount_minor: number; status: string; }
interface TicketRow { id: string; event_title: string; tier_name: string; quantity: number; unit_price_minor: number; currency: string; ticket_code: string; status: string; }
interface InvoiceRow { id: string; invoice_number: string; vendor_name: string; subtotal_minor: number; gst_rate_pct: number; total_minor: number; currency: string; status: string; }
interface SponsorRow { id: string; sponsor_name: string; campaign_title: string; budget_minor: number; currency: string; status: string; }
interface InvestmentRow { id: string; project_title: string; investor_label: string; principal_minor: number; preferred_return_pct: number; projected_revenue_minor: number; eligibility_status: string; }
interface AttendanceRow { id: string; production_title: string; attendee_label: string; check_in_method: string; qr_token: string; mock_biometric_sha256: string | null; status: string; }
interface VideoRow { id: string; title: string; duration_seconds: number; size_bytes: number; resolution: string; transcode_status: string; hls_manifest: string; }
interface FedActivityRow { id: string; direction: string; activity_type: string; object_uri: string; summary: string; withdrawn_at: string | null; }
interface FaspRow { id: string; provider_name: string; base_url: string; status: string; }
interface CatalogRow { id: string; source_key: string; external_ref: string; title: string; release_date: string | null; attribution_text: string; status: string; takedown_reason: string; }
interface PilotConfig { enrollment_open: boolean; kill_switch_active: boolean; cohort_cap: number; status_note: string; }
interface PilotReqRow { id: string; applicant_label: string; craft_role: string; city: string; status: string; decision_note: string; }

interface OverviewData {
  notice: string;
  adr012: { escrows: EscrowRow[]; tickets: TicketRow[]; invoices: InvoiceRow[]; sponsors: SponsorRow[]; investments: InvestmentRow[] };
  adr019: { attendance: AttendanceRow[] };
  adr020: { videos: VideoRow[] };
  federation: { activities: FedActivityRow[]; providers: FaspRow[] };
  catalog: { items: CatalogRow[] };
  pilot: { config: PilotConfig; requests: PilotReqRow[] };
}

const CATALOG_KEYS = [
  'RELEASE_CALENDAR', 'TMDB_CATALOG', 'IMDB_DATA', 'BOOKMYSHOW_LINKOUT',
  'AUTHORIZED_TRAILERS', 'CRITIC_SUMMARIES', 'BOX_OFFICE_DATA', 'MASS_AUDITION_ENTERPRISE',
];

const GATE_COPY: Record<
  Locale,
  {
    sandboxBadge: string;
    liveProdClosedLabel: string;
    liveProdClosedReason: string;
    adr012Label: string;
    adr012Reason: string;
    adr019Label: string;
    adr019Reason: string;
    adr020Label: string;
    adr020Reason: string;
    federationLabel: string;
    federationReason: string;
    catalogLabel: string;
    catalogReason: string;
    pilotLabel: string;
    pilotReason: string;
  }
> = {
  en: {
    sandboxBadge: 'SANDBOX / MOCK ONLY',
    liveProdClosedLabel: 'Live production: CLOSED',
    liveProdClosedReason: 'All gated production capabilities remain closed in this build; only isolated local sandbox simulations are enabled.',
    adr012Label: 'Live ADR-012 payout (CLOSED)',
    adr012Reason: 'ADR-012 real-money escrow, ticketing, GST payouts, and investments are strictly disabled in production.',
    adr019Label: 'Live biometric capture (CLOSED)',
    adr019Reason: 'ADR-019 live biometric templates are disabled; only synthetic QR or opt-in simulated hashes run here.',
    adr020Label: 'Live unbounded video (CLOSED)',
    adr020Reason: 'ADR-020 unbounded video ingestion and live transcoding pipelines remain closed; only bounded previews are simulated.',
    federationLabel: 'Live ActivityPub / FASP egress (CLOSED)',
    federationReason: 'federation_gate is locked OFF; outbound federation and FASP calls never leave the local sandbox.',
    catalogLabel: 'Live external catalog sync (CLOSED)',
    catalogReason: 'MF-069..077 and MF-099 live external provider connectors remain closed until licensed credentials and gate approvals are enabled.',
    pilotLabel: 'Live mf_pilot enrollment (CLOSED)',
    pilotReason: 'B09 live public pilot enrollment in mf_pilot remains CLOSED; toggles here affect local sandbox state only.',
  },
  hi: {
    sandboxBadge: 'केवल सैंडबॉक्स / मॉक',
    liveProdClosedLabel: 'लाइव प्रोडक्शन: बंद',
    liveProdClosedReason: 'इस बिल्ड में सभी गेटेड प्रोडक्शन क्षमताएँ बंद हैं; केवल अलग स्थानीय सैंडबॉक्स सिमुलेशन सक्षम हैं।',
    adr012Label: 'लाइव ADR-012 भुगतान (बंद)',
    adr012Reason: 'ADR-012 वास्तविक धन एस्क्रो, टिकटिंग, GST भुगतान और निवेश प्रोडक्शन में सख्ती से बंद हैं।',
    adr019Label: 'लाइव बायोमेट्रिक कैप्चर (बंद)',
    adr019Reason: 'ADR-019 लाइव बायोमेट्रिक टेम्पलेट अक्षम हैं; यहाँ केवल सिंथेटिक QR या वैकल्पिक सिम्युलेटेड हैश चलते हैं।',
    adr020Label: 'लाइव असीमित वीडियो (बंद)',
    adr020Reason: 'ADR-020 असीमित वीडियो अपलोड और लाइव ट्रांसकोडिंग बंद हैं; केवल सीमित प्रीव्यू सिम्युलेट किए जाते हैं।',
    federationLabel: 'लाइव ActivityPub / FASP आउटबाउंड (बंद)',
    federationReason: 'federation_gate बंद (OFF) है; कोई भी फेडरेशन या FASP कॉल स्थानीय सैंडबॉक्स से बाहर नहीं जाता।',
    catalogLabel: 'लाइव बाहरी कैटलॉग सिंक (बंद)',
    catalogReason: 'MF-069..077 और MF-099 लाइव बाहरी प्रदाता कनेक्टर लाइसेंस और गेट अनुमोदन तक बंद हैं।',
    pilotLabel: 'लाइव mf_pilot नामांकन (बंद)',
    pilotReason: 'mf_pilot में B09 लाइव सार्वजनिक नामांकन बंद (CLOSED) है; यहाँ के टॉगल केवल स्थानीय सैंडबॉक्स को बदलते हैं।',
  },
  te: {
    sandboxBadge: 'శాండ్‌బాక్స్ / మాక్ మాత్రమే',
    liveProdClosedLabel: 'లైవ్ ప్రొడక్షన్: మూసివేయబడింది',
    liveProdClosedReason: 'ఈ బిల్డ్‌లో గేటెడ్ ప్రొడక్షన్ సామర్థ్యాలన్నీ మూసివేయబడ్డాయి; స్థానిక శాండ్‌బాక్స్ అనుకరణలు మాత్రమే అందుబాటులో ఉన్నాయి.',
    adr012Label: 'లైవ్ ADR-012 చెల్లింపు (మూసివేయబడింది)',
    adr012Reason: 'ADR-012 నిజమైన డబ్బు ఎస్క్రో, టికెటింగ్, GST చెల్లింపులు మరియు పెట్టుబడులు ప్రొడక్షన్‌లో పూర్తిగా నిలిపివేయబడ్డాయి.',
    adr019Label: 'లైవ్ బయోమెట్రిక్ క్యాప్చర్ (మూసివేయబడింది)',
    adr019Reason: 'ADR-019 లైవ్ బయోమెట్రిక్ టెంప్లేట్లు నిలిపివేయబడ్డాయి; ఇక్కడ కృత్రిమ QR లేదా అనుకరణ హాష్‌లు మాత్రమే నడుస్తాయి.',
    adr020Label: 'లైవ్ అపరిమిత వీడియో (మూసివేయబడింది)',
    adr020Reason: 'ADR-020 అపరిమిత వీడియో మరియు లైవ్ ట్రాన్స్‌కోడింగ్ మూసివేయబడ్డాయి; పరిమిత ప్రివ్యూలు మాత్రమే అనుకరించబడతాయి.',
    federationLabel: 'లైవ్ ActivityPub / FASP ఎగ్రెస్ (మూసివేయబడింది)',
    federationReason: 'federation_gate OFF లో లాక్ చేయబడింది; బయటి ఫెడరేషన్ లేదా FASP కాల్‌లు జరగవు.',
    catalogLabel: 'లైవ్ బాహ్య కేటలాగ్ సింక్ (మూసివేయబడింది)',
    catalogReason: 'MF-069..077 మరియు MF-099 లైవ్ బాహ్య ప్రొవైడర్ కనెక్టర్లు గేట్ ఆమోదం వరకు మూసివేయబడ్డాయి.',
    pilotLabel: 'లైవ్ mf_pilot నమోదు (మూసివేయబడింది)',
    pilotReason: 'mf_pilot లో B09 లైవ్ పబ్లిక్ నమోదు మూసివేయబడింది (CLOSED); ఇక్కడి టోగుల్స్ స్థానిక శాండ్‌బాక్స్‌కు మాత్రమే.',
  },
  ta: {
    sandboxBadge: 'சாண்ட்பாக்ஸ் / மாதிரி மட்டும்',
    liveProdClosedLabel: 'நேரலை உற்பத்தி: மூடப்பட்டது',
    liveProdClosedReason: 'இந்தப் பதிப்பில் கட்டுப்படுத்தப்பட்ட நேரலை அம்சங்கள் அனைத்தும் மூடப்பட்டுள்ளன; உள்ளூர் சாண்ட்பாக்ஸ் உருவகப்படுத்துதல்கள் மட்டுமே இயங்குகின்றன.',
    adr012Label: 'நேரலை ADR-012 பணம் செலுத்தல் (மூடப்பட்டது)',
    adr012Reason: 'ADR-012 உண்மையான பண எஸ்க்ரோ, டிக்கெட் விற்பனை, GST பணம் மற்றும் முதலீடுகள் உற்பத்தியில் கண்டிப்பாக முடக்கப்பட்டுள்ளன.',
    adr019Label: 'நேரலை பயோமெட்ரிக் பதிவு (மூடப்பட்டது)',
    adr019Reason: 'ADR-019 நேரலை பயோமெட்ரிக் தரவு முடக்கப்பட்டுள்ளது; இங்கே செயற்கை QR அல்லது மாதிரி ஹாஷ்கள் மட்டுமே இயங்கும்.',
    adr020Label: 'நேரலை வரம்பற்ற வீடியோ (மூடப்பட்டது)',
    adr020Reason: 'ADR-020 வரம்பற்ற வீடியோ மற்றும் நேரலை டிரான்ஸ்கோடிங் மூடப்பட்டுள்ளன; வரையறுக்கப்பட்ட முன்னோட்டங்கள் மட்டுமே உருவகப்படுத்தப்படும்.',
    federationLabel: 'நேரலை ActivityPub / FASP வெளியீடு (மூடப்பட்டது)',
    federationReason: 'federation_gate OFF நிலையில் பூட்டப்பட்டுள்ளது; வெளிப்புற இணைப்புகள் எதுவும் அனுப்பப்படாது.',
    catalogLabel: 'நேரலை வெளிப்புற பட்டியல் ஒத்திசைவு (மூடப்பட்டது)',
    catalogReason: 'MF-069..077 மற்றும் MF-099 நேரலை வெளிப்புற இணைப்பிகள் ஒப்புதல் பெறும் வரை மூடப்பட்டுள்ளன.',
    pilotLabel: 'நேரலை mf_pilot பதிவு (மூடப்பட்டது)',
    pilotReason: 'mf_pilot இல் B09 நேரலை பொதுப் பதிவு மூடப்பட்டுள்ளது (CLOSED); இங்கே உள்ள மாற்றிகள் உள்ளூர் சாண்ட்பாக்ஸிற்கு மட்டுமே.',
  },
};

function ClosedGateIndicator({ label, reason }: { label: string; reason: string }) {
  return (
    <DisabledReason disabled={true} reason={reason}>
      <span
        className="mf-btn mf-btn-secondary mf-btn-sm"
        style={{ opacity: 0.65, cursor: 'not-allowed' }}
        data-gate-closed="true"
      >
        <Lock size={13} aria-hidden="true" />
        <span>{label}</span>
      </span>
    </DisabledReason>
  );
}

const fmtMoney = (minor: number, currency: string) => `${currency} ${(Number(minor || 0) / 100).toFixed(2)}`;

function Card({ children }: { children: ReactNode }) {
  return <section className="mf-card" style={{ padding: 16 }}>{children}</section>;
}

function Button({ variant = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' }) {
  return <button {...props} className={`mf-btn ${variant === 'secondary' ? 'mf-btn-secondary' : 'mf-btn-primary'} ${className}`.trim()} />;
}

function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`mf-input ${props.className ?? ''}`.trim()} />;
}

function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`mf-select ${props.className ?? ''}`.trim()} />;
}

export function SandboxConsole() {
  const { locale } = useI18n();
  const gateCopy = GATE_COPY[locale] ?? GATE_COPY.en;
  const [tab, setTab] = useState<TabKey>('adr012');
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [escrowTitle, setEscrowTitle] = useState('');
  const [escrowCounterparty, setEscrowCounterparty] = useState('');
  const [escrowAmount, setEscrowAmount] = useState('25000');
  const [ticketEvent, setTicketEvent] = useState('');
  const [ticketPrice, setTicketPrice] = useState('499');
  const [invoiceVendor, setInvoiceVendor] = useState('');
  const [invoiceSubtotal, setInvoiceSubtotal] = useState('10000');
  const [sponsorName, setSponsorName] = useState('');
  const [sponsorCampaign, setSponsorCampaign] = useState('');
  const [sponsorBudget, setSponsorBudget] = useState('50000');
  const [invProject, setInvProject] = useState('');
  const [invInvestor, setInvInvestor] = useState('');
  const [invPrincipal, setInvPrincipal] = useState('100000');
  const [invRevenue, setInvRevenue] = useState('150000');
  const [invAck, setInvAck] = useState(false);

  const [attProd, setAttProd] = useState('');
  const [attPerson, setAttPerson] = useState('');
  const [attMethod, setAttMethod] = useState('QR_TOKEN');
  const [attOptIn, setAttOptIn] = useState(false);

  const [vidTitle, setVidTitle] = useState('');
  const [vidDur, setVidDur] = useState('45');
  const [vidRes, setVidRes] = useState('720p');

  const [fedType, setFedType] = useState('Note');
  const [fedSummary, setFedSummary] = useState('');
  const [faspName, setFaspName] = useState('');

  const [catSource, setCatSource] = useState('TMDB_CATALOG');
  const [catTitle, setCatTitle] = useState('');
  const [catDate, setCatDate] = useState('2027-01-15');

  const [pilotApplicant, setPilotApplicant] = useState('');
  const [pilotRole, setPilotRole] = useState('Cinematographer');
  const [pilotCity, setPilotCity] = useState('Hyderabad');
  const [pilotCap, setPilotCap] = useState('100');

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiFetch<OverviewData>('sandbox/overview');
    if (res.ok) setData(res.data);
    else setMsg({ kind: 'error', text: res.error || 'Could not load sandbox overview.' });
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: ProxyApiPostEndpoint, body: Record<string, unknown>, okText: string) {
    setBusy(true);
    setMsg(null);
    const res = await apiFetch(path, { method: 'POST', body });
    setBusy(false);
    if (!res.ok) {
      setMsg({ kind: 'error', text: res.error || 'Sandbox action failed.' });
      return false;
    }
    setMsg({ kind: 'success', text: okText });
    await load();
    return true;
  }

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'adr012', label: 'ADR-012 Finance Mock' },
    { key: 'adr019', label: 'ADR-019 Attendance' },
    { key: 'adr020', label: 'ADR-020 Video Preview' },
    { key: 'federation', label: 'Federation Sim' },
    { key: 'catalog', label: 'MF-069..099 Catalog' },
    { key: 'pilot', label: 'B09 Pilot Control' },
  ];

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 650, margin: 0 }}>Gated Features Sandbox</h1>
          <p style={{ margin: '6px 0 0', opacity: 0.78, fontSize: 14 }}>
            Local portfolio-safe simulations of all 6 gated workflows. Zero real money, real biometrics, external API calls, or live public intake.
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Badge tone="warning">{gateCopy.sandboxBadge}</Badge>
          <ClosedGateIndicator label={gateCopy.liveProdClosedLabel} reason={gateCopy.liveProdClosedReason} />
        </div>
      </div>

      {msg && <Alert tone={msg.kind === 'error' ? 'danger' : 'success'}>{msg.text}</Alert>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {tabs.map((t) => (
          <Button
            key={t.key}
            variant={tab === t.key ? 'primary' : 'secondary'}
            onClick={() => setTab(t.key)}
            type="button"
          >
            {t.label}
          </Button>
        ))}
      </div>

      {loading && !data ? <Card><p>Loading sandbox state…</p></Card> : null}

      {data && tab === 'adr012' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card>
            <div className="mf-row-between" style={{ marginBottom: 10 }}>
              <h2 style={{ margin: 0 }}>Mock Escrow Hold Ledger</h2>
              <ClosedGateIndicator label={gateCopy.adr012Label} reason={gateCopy.adr012Reason} />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <Input placeholder="Milestone title" value={escrowTitle} onChange={(e) => setEscrowTitle(e.target.value)} />
              <Input placeholder="Counterparty label" value={escrowCounterparty} onChange={(e) => setEscrowCounterparty(e.target.value)} />
              <Input type="number" placeholder="Amount (INR)" value={escrowAmount} onChange={(e) => setEscrowAmount(e.target.value)} />
              <Button disabled={busy} onClick={() => void act('sandbox/adr012/escrow/hold', { title: escrowTitle, counterpartyLabel: escrowCounterparty, currency: 'INR', amountMinor: Math.round(Number(escrowAmount) * 100) }, 'Mock escrow hold created.').then((ok) => { if (ok) { setEscrowTitle(''); setEscrowCounterparty(''); } })}>Create Hold</Button>
            </div>
            {data.adr012.escrows.map((row) => (
              <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
                <div><strong>{row.title}</strong> · {row.counterparty_label} · {fmtMoney(row.amount_minor, row.currency)} <Badge>{row.status}</Badge></div>
                {row.status === 'HELD' && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/adr012/escrow/transition', { id: row.id, status: 'RELEASED' }, 'Mock escrow released.')}>Release</Button>
                    <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/adr012/escrow/transition', { id: row.id, status: 'REFUNDED' }, 'Mock escrow refunded.')}>Refund</Button>
                  </div>
                )}
              </div>
            ))}
          </Card>

          <Card>
            <h2 style={{ marginTop: 0 }}>Mock Event Ticketing & GST Invoices</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <Input placeholder="Screening / event title" value={ticketEvent} onChange={(e) => setTicketEvent(e.target.value)} />
              <Input type="number" placeholder="Price (INR)" value={ticketPrice} onChange={(e) => setTicketPrice(e.target.value)} />
              <Button disabled={busy} onClick={() => void act('sandbox/adr012/tickets/purchase', { eventTitle: ticketEvent, quantity: 1, unitPriceMinor: Math.round(Number(ticketPrice) * 100), currency: 'INR' }, 'Mock ticket issued.').then((ok) => { if (ok) setTicketEvent(''); })}>Issue Mock Ticket</Button>
            </div>
            {data.adr012.tickets.map((row) => (
              <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
                <div><strong>{row.event_title}</strong> · <code>{row.ticket_code}</code> · {fmtMoney(row.unit_price_minor * row.quantity, row.currency)} <Badge>{row.status}</Badge></div>
                {row.status === 'ISSUED' && <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/adr012/tickets/refund', { id: row.id }, 'Mock ticket refunded.')}>Refund</Button>}
              </div>
            ))}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '16px 0 12px' }}>
              <Input placeholder="Vendor name" value={invoiceVendor} onChange={(e) => setInvoiceVendor(e.target.value)} />
              <Input type="number" placeholder="Subtotal (INR)" value={invoiceSubtotal} onChange={(e) => setInvoiceSubtotal(e.target.value)} />
              <Button disabled={busy} onClick={() => void act('sandbox/adr012/invoices/create', { vendorName: invoiceVendor, subtotalMinor: Math.round(Number(invoiceSubtotal) * 100), gstRatePct: 18, currency: 'INR' }, 'Mock GST invoice created.').then((ok) => { if (ok) setInvoiceVendor(''); })}>Create GST Invoice</Button>
            </div>
            {data.adr012.invoices.map((row) => (
              <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
                <div><code>{row.invoice_number}</code> · {row.vendor_name} · Total {fmtMoney(row.total_minor, row.currency)} (incl. {row.gst_rate_pct}% GST) <Badge>{row.status}</Badge></div>
                {row.status === 'DRAFT' && <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/adr012/invoices/pay', { id: row.id }, 'Mock payout recorded.')}>Pay (Mock)</Button>}
              </div>
            ))}
          </Card>

          <Card>
            <h2 style={{ marginTop: 0 }}>Mock Sponsors & Recoupment Waterfall</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <Input placeholder="Sponsor name" value={sponsorName} onChange={(e) => setSponsorName(e.target.value)} />
              <Input placeholder="Campaign title" value={sponsorCampaign} onChange={(e) => setSponsorCampaign(e.target.value)} />
              <Input type="number" placeholder="Budget (INR)" value={sponsorBudget} onChange={(e) => setSponsorBudget(e.target.value)} />
              <Button disabled={busy} onClick={() => void act('sandbox/adr012/sponsors/create', { sponsorName, campaignTitle: sponsorCampaign, budgetMinor: Math.round(Number(sponsorBudget) * 100), currency: 'INR' }, 'Mock sponsor campaign created.').then((ok) => { if (ok) { setSponsorName(''); setSponsorCampaign(''); } })}>Create Campaign</Button>
            </div>
            {data.adr012.sponsors.map((row) => (
              <div key={row.id} style={{ padding: '6px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
                <strong>{row.campaign_title}</strong> · {row.sponsor_name} · {fmtMoney(row.budget_minor, row.currency)} <Badge>{row.status}</Badge>
              </div>
            ))}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '16px 0 8px', alignItems: 'center' }}>
              <Input placeholder="Project title" value={invProject} onChange={(e) => setInvProject(e.target.value)} />
              <Input placeholder="Investor label" value={invInvestor} onChange={(e) => setInvInvestor(e.target.value)} />
              <Input type="number" placeholder="Principal (INR)" value={invPrincipal} onChange={(e) => setInvPrincipal(e.target.value)} />
              <Input type="number" placeholder="Projected Rev (INR)" value={invRevenue} onChange={(e) => setInvRevenue(e.target.value)} />
              <label style={{ fontSize: 13 }}><input type="checkbox" checked={invAck} onChange={(e) => setInvAck(e.target.checked)} /> Risk checklist ack</label>
              <Button disabled={busy} onClick={() => void act('sandbox/adr012/investments/create', { projectTitle: invProject, investorLabel: invInvestor, principalMinor: Math.round(Number(invPrincipal) * 100), projectedRevenueMinor: Math.round(Number(invRevenue) * 100), preferredReturnPct: 15, acknowledgedRisks: invAck }, 'Mock waterfall recorded.').then((ok) => { if (ok) { setInvProject(''); setInvInvestor(''); } })}>Simulate Waterfall</Button>
            </div>
            {data.adr012.investments.map((row) => (
              <div key={row.id} style={{ padding: '6px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
                <strong>{row.project_title}</strong> · {row.investor_label} · Principal {fmtMoney(row.principal_minor, 'INR')} · Rev {fmtMoney(row.projected_revenue_minor, 'INR')} <Badge>{row.eligibility_status}</Badge>
              </div>
            ))}
          </Card>
        </div>
      )}

      {data && tab === 'adr019' && (
        <Card>
          <div className="mf-row-between" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>QR Check-In &amp; Opt-In Mock Biometric Attendance</h2>
            <ClosedGateIndicator label={gateCopy.adr019Label} reason={gateCopy.adr019Reason} />
          </div>
          <p style={{ fontSize: 13, opacity: 0.8 }}>Stores zero real biometric images or templates — only a random QR token and an optional simulated SHA-256 token hash.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}>
            <Input placeholder="Production title" value={attProd} onChange={(e) => setAttProd(e.target.value)} />
            <Input placeholder="Crew / attendee label" value={attPerson} onChange={(e) => setAttPerson(e.target.value)} />
            <Select value={attMethod} onChange={(e) => setAttMethod(e.target.value)}>
              <option value="QR_TOKEN">QR Check-In Token</option>
              <option value="MOCK_BIOMETRIC_TOKEN">Mock Biometric Token (opt-in)</option>
            </Select>
            {attMethod === 'MOCK_BIOMETRIC_TOKEN' && (
              <label style={{ fontSize: 13 }}><input type="checkbox" checked={attOptIn} onChange={(e) => setAttOptIn(e.target.checked)} /> Simulated opt-in</label>
            )}
            <Button disabled={busy} onClick={() => void act('sandbox/adr019/attendance/issue', { productionTitle: attProd, attendeeLabel: attPerson, checkInMethod: attMethod, biometricOptIn: attOptIn }, 'Attendance token issued.').then((ok) => { if (ok) { setAttProd(''); setAttPerson(''); } })}>Issue Pass</Button>
          </div>
          {data.adr019.attendance.map((row) => (
            <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
              <div>
                <strong>{row.production_title}</strong> · {row.attendee_label} · <code>{row.qr_token}</code> <Badge>{row.check_in_method}</Badge> <Badge>{row.status}</Badge>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {row.status === 'ISSUED' && <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/adr019/attendance/checkin', { id: row.id, action: 'CHECKED_IN' }, 'Checked in.')}>Check In</Button>}
                {row.status === 'CHECKED_IN' && <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/adr019/attendance/checkin', { id: row.id, action: 'CHECKED_OUT' }, 'Checked out.')}>Check Out</Button>}
              </div>
            </div>
          ))}
        </Card>
      )}

      {data && tab === 'adr020' && (
        <Card>
          <div className="mf-row-between" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Bounded Video Preview &amp; Mock HLS Transcoder</h2>
            <ClosedGateIndicator label={gateCopy.adr020Label} reason={gateCopy.adr020Reason} />
          </div>
          <p style={{ fontSize: 13, opacity: 0.8 }}>Bounded preview caps: ≤ 180 seconds, ≤ 100 MB. Generates a simulated HLS `.m3u8` manifest locally.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Input placeholder="Preview title" value={vidTitle} onChange={(e) => setVidTitle(e.target.value)} />
            <Input type="number" placeholder="Duration (sec, <=180)" value={vidDur} onChange={(e) => setVidDur(e.target.value)} />
            <Select value={vidRes} onChange={(e) => setVidRes(e.target.value)}>
              <option value="360p">360p</option>
              <option value="480p">480p</option>
              <option value="720p">720p</option>
              <option value="1080p">1080p</option>
            </Select>
            <Button disabled={busy} onClick={() => void act('sandbox/adr020/videos/create', { title: vidTitle, durationSeconds: Number(vidDur), sizeBytes: 4 * 1024 * 1024, resolution: vidRes }, 'Preview queued for mock transcode.').then((ok) => { if (ok) setVidTitle(''); })}>Queue Preview</Button>
          </div>
          {data.adr020.videos.map((row) => (
            <div key={row.id} style={{ padding: '8px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div><strong>{row.title}</strong> · {row.duration_seconds}s · {row.resolution} <Badge>{row.transcode_status}</Badge></div>
                {row.transcode_status !== 'READY' && <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/adr020/videos/transcode', { id: row.id }, 'Transcode job advanced.')}>Advance Job</Button>}
              </div>
              {row.hls_manifest && <pre style={{ fontSize: 11, opacity: 0.8, marginTop: 6, overflowX: 'auto' }}>{row.hls_manifest}</pre>}
            </div>
          ))}
        </Card>
      )}

      {data && tab === 'federation' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card>
            <div className="mf-row-between" style={{ marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>ActivityPub Simulator &amp; R06 Tombstone Withdrawal</h2>
              <ClosedGateIndicator label={gateCopy.federationLabel} reason={gateCopy.federationReason} />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <Select value={fedType} onChange={(e) => setFedType(e.target.value)}>
                <option value="Note">Note</option>
                <option value="Create">Create</option>
                <option value="Announce">Announce</option>
              </Select>
              <Input placeholder="Activity summary" value={fedSummary} onChange={(e) => setFedSummary(e.target.value)} />
              <Button disabled={busy} onClick={() => void act('sandbox/federation/activity/publish', { direction: 'OUTBOX', activityType: fedType, summary: fedSummary }, 'Simulated ActivityPub object published.').then((ok) => { if (ok) setFedSummary(''); })}>Publish (Local)</Button>
            </div>
            {data.federation.activities.map((row) => (
              <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
                <div><strong>{row.summary}</strong> · <code>{row.activity_type}</code> · {row.object_uri}</div>
                {!row.withdrawn_at && <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/federation/activity/withdraw', { id: row.id }, 'Withdrawn as R06 Tombstone.')}>Withdraw (Tombstone)</Button>}
              </div>
            ))}
          </Card>
          <Card>
            <h2 style={{ marginTop: 0 }}>Mock FASP Providers</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <Input placeholder="Provider name" value={faspName} onChange={(e) => setFaspName(e.target.value)} />
              <Button disabled={busy} onClick={() => void act('sandbox/federation/fasp/register', { providerName: faspName }, 'Mock FASP provider synced.').then((ok) => { if (ok) setFaspName(''); })}>Register & Sync</Button>
            </div>
            {data.federation.providers.map((row) => (
              <div key={row.id} style={{ padding: '6px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
                <strong>{row.provider_name}</strong> · {row.base_url} <Badge>{row.status}</Badge>
              </div>
            ))}
          </Card>
        </div>
      )}

      {data && tab === 'catalog' && (
        <Card>
          <div className="mf-row-between" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Mock Licensed Catalog &amp; Enterprise Auditions (MF-069–MF-077, MF-099)</h2>
            <ClosedGateIndicator label={gateCopy.catalogLabel} reason={gateCopy.catalogReason} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Select value={catSource} onChange={(e) => setCatSource(e.target.value)}>
              {CATALOG_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}
            </Select>
            <Input placeholder="Title / casting label" value={catTitle} onChange={(e) => setCatTitle(e.target.value)} />
            <Input type="date" value={catDate} onChange={(e) => setCatDate(e.target.value)} />
            <Button disabled={busy} onClick={() => void act('sandbox/catalog/ingest', { sourceKey: catSource, title: catTitle, releaseDate: catDate }, 'Mock catalog item ingested.').then((ok) => { if (ok) setCatTitle(''); })}>Ingest Mock Item</Button>
          </div>
          {data.catalog.items.map((row) => (
            <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
              <div>
                <strong>{row.title}</strong> · <Badge>{row.source_key}</Badge> · <Badge>{row.status}</Badge>
                <div style={{ fontSize: 12, opacity: 0.75 }}>{row.attribution_text}</div>
              </div>
              {row.status === 'ACTIVE' && <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/catalog/takedown', { id: row.id, reason: 'Mock attribution review takedown' }, 'Catalog item taken down.')}>Takedown</Button>}
            </div>
          ))}
        </Card>
      )}

      {data && tab === 'pilot' && (
        <Card>
          <div className="mf-row-between" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>B09 Sandbox Pilot Enrollment Control</h2>
            <ClosedGateIndicator label={gateCopy.pilotLabel} reason={gateCopy.pilotReason} />
          </div>
          <p style={{ fontSize: 13, opacity: 0.8 }}>Simulates kill-switch & cohort cap locally. Live public enrollment in <code>mf_pilot</code> remains CLOSED.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 14 }}>
            <Badge tone={data.pilot.config.kill_switch_active ? 'danger' : 'success'}>
              {data.pilot.config.kill_switch_active ? 'KILL SWITCH ACTIVE' : 'KILL SWITCH OFF (SANDBOX)'}
            </Badge>
            <Badge tone={data.pilot.config.enrollment_open ? 'success' : 'neutral'}>
              {data.pilot.config.enrollment_open ? 'SANDBOX OPEN' : 'SANDBOX CLOSED'}
            </Badge>
            <Input type="number" value={pilotCap} onChange={(e) => setPilotCap(e.target.value)} style={{ width: 100 }} />
            <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/pilot/config', { killSwitchActive: false, enrollmentOpen: true, cohortCap: Number(pilotCap) }, 'Sandbox pilot enrollment opened.')}>Open (Sandbox)</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/pilot/config', { killSwitchActive: true, enrollmentOpen: false, cohortCap: Number(pilotCap) }, 'Sandbox kill switch activated.')}>Stop Kill Switch</Button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Input placeholder="Synthetic applicant name" value={pilotApplicant} onChange={(e) => setPilotApplicant(e.target.value)} />
            <Input placeholder="Craft role" value={pilotRole} onChange={(e) => setPilotRole(e.target.value)} />
            <Input placeholder="City" value={pilotCity} onChange={(e) => setPilotCity(e.target.value)} />
            <Button disabled={busy} onClick={() => void act('sandbox/pilot/requests/create', { applicantLabel: pilotApplicant, craftRole: pilotRole, city: pilotCity }, 'Synthetic applicant queued.').then((ok) => { if (ok) setPilotApplicant(''); })}>Queue Applicant</Button>
          </div>
          {data.pilot.requests.map((row) => (
            <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid rgba(128,128,128,0.2)' }}>
              <div><strong>{row.applicant_label}</strong> · {row.craft_role} · {row.city} <Badge>{row.status}</Badge></div>
              {row.status === 'PENDING' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/pilot/requests/decide', { id: row.id, status: 'APPROVED' }, 'Applicant approved in sandbox.')}>Approve</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => void act('sandbox/pilot/requests/decide', { id: row.id, status: 'WAITLISTED' }, 'Applicant waitlisted.')}>Waitlist</Button>
                </div>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
