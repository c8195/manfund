import { ExternalLink, Globe2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import { Badge } from '../../../components/ui';

export const dynamic = 'force-dynamic';

interface PublicCardResponse {
  handle: string;
  portfolioCount: number;
  json: {
    accountId: string;
    stageName: string;
    pronouns: string | null;
    links: string[];
    bio?: string;
    activePersonaLabel?: string;
    activeDepartment?: string;
    reels?: {id:string;title:string;url:string}[];
    portfolio?: { id: string; title: string; previewDataUrl: string }[];
    badges?: { tier: string; issuer: string; scope: string; expiresAt: number; disclosure: string }[];
  };
  crafts?: {
    craftId: string;
    department: string;
    label: string;
    attributes: Record<string, unknown>;
  }[];
}

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const rawPort = Number(process.env.API_PORT ?? '3001');
  let card: PublicCardResponse | null = null;
  let errorCode: number | null = null;

  try {
    const res = await fetch(
      `http://127.0.0.1:${rawPort}/api/v1/profile/public?handle=${encodeURIComponent(handle)}`,
      { cache: 'no-store', signal: AbortSignal.timeout(4000) },
    );
    if (res.ok) {
      card = (await res.json()) as PublicCardResponse;
    } else {
      errorCode = res.status;
    }
  } catch {
    errorCode = 503;
  }

  if (!card) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 600, margin: '2rem auto', textAlign: 'center' }}>
        <h1 className="mf-h1">Profile not available</h1>
        <p className="mf-lead">
          {errorCode === 503
            ? 'The local profile service is currently unavailable.'
            : `No active, verified public creator matches @${handle}.`}
        </p>
        <div className="mf-row" style={{ justifyContent: 'center' }}>
          <Link href="/" className="mf-btn mf-btn-secondary">Back to home</Link>
        </div>
      </div>
    );
  }

  const initials = card.json.stageName.trim().slice(0, 2).toUpperCase() || 'MF';

  return (
    <div style={{ maxWidth: 880, margin: '0 auto' }}>
      <section className="mf-public-banner">
        <div className="mf-row" style={{ alignItems: 'center', gap: '1.15rem' }}>
          <div className="mf-avatar" aria-hidden="true">{initials}</div>
          <div>
            <div className="mf-row" style={{ gap: '0.5rem' }}>
              <Badge tone="success"><Globe2 size={12} /> Public card</Badge>
              {card.json.activePersonaLabel && <Badge tone="info">{card.json.activePersonaLabel}</Badge>}
            </div>
            <h1 style={{ margin: '0.4rem 0 0.15rem', fontSize: 'clamp(1.6rem, 3.5vw, 2.3rem)' }}>
              {card.json.stageName}
            </h1>
            <div style={{ color: '#c7dad4', fontSize: '0.95rem' }}>
              @{card.handle}
              {card.json.pronouns ? ` · ${card.json.pronouns}` : ''}
            </div>
          </div>
        </div>
      </section>

      <div className="mf-grid-2">
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">About</h2>
          {card.json.bio ? (
            <p style={{ margin: 0 }}>{card.json.bio}</p>
          ) : (
            <p className="mf-muted" style={{ margin: 0 }}>This creator keeps their bio private.</p>
          )}
          <div className="mf-card-subtle mf-row-between">
            <span className="mf-muted">Cleared portfolio examples</span>
            <strong>{card.portfolioCount}</strong>
          </div>
          <div className="mf-row" style={{ fontSize: '0.82rem', color: '#435753' }}>
            <ShieldCheck size={15} color="#0f6b53" />
            <span>Strictly public projection · Legal name &amp; contacts omitted</span>
          </div>
        </div>

        <div className="mf-card mf-stack">
          <h2 className="mf-h2">Links</h2>
          {card.json.links?.length > 0 ? (
            <div className="mf-stack-sm">
              {card.json.links.map((url) => (
                <a key={url} href={url} rel="noopener noreferrer nofollow" target="_blank" className="mf-card-subtle mf-row-between" style={{ textDecoration: 'none' }}>
                  <span className="mf-mono" style={{ overflowWrap: 'anywhere' }}>{url}</span>
                  <ExternalLink size={15} />
                </a>
              ))}
            </div>
          ) : (
            <p className="mf-muted" style={{ margin: 0 }}>No public links shared.</p>
          )}
        </div>
      </div>

      {card.json.badges && card.json.badges.length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">Reviewed claims</h2>
          {card.json.badges.map(badge => (
            <div key={`${badge.tier}-${badge.issuer}-${badge.scope}`}>
              <strong>{badge.tier === 'ORG_REPRESENTATION' ? 'Organizational representation' : 'Identity check'}</strong>
              <p>{badge.disclosure}</p>
              <p>Scope {badge.scope}. Valid until {new Date(badge.expiresAt).toISOString().slice(0,10)}.</p>
            </div>
          ))}
        </section>
      )}
      {card.json.reels && card.json.reels.length>0 && <section className="mf-card mf-stack" style={{marginTop:'1.15rem'}}><h2 className="mf-h2">Approved showreels</h2>{card.json.reels.map(reel=><a key={reel.id} href={reel.url} rel="noopener noreferrer" target="_blank">{reel.title}</a>)}</section>}
      {card.json.portfolio && card.json.portfolio.length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">Portfolio</h2>
          {card.json.portfolio.map(item => (
            <figure key={item.id} style={{ margin: 0 }}>
              <Image src={item.previewDataUrl} alt={item.title} width={600} height={400} unoptimized style={{ maxWidth: '100%', height: 'auto', objectFit: 'contain' }} />
              <figcaption>{item.title}</figcaption>
            </figure>
          ))}
        </section>
      )}
      {card.crafts && card.crafts.length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">Public craft details</h2>
          <div className="mf-grid-2">
            {card.crafts.map((c) => (
              <div key={c.craftId} className="mf-card-subtle mf-stack-sm">
                <strong>{c.label}</strong>
                {Object.entries(c.attributes).map(([k, v]) => (
                  <div key={k} className="mf-muted">
                    <span style={{ fontWeight: 600 }}>{k}:</span> {Array.isArray(v) ? v.join(', ') : String(v)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
