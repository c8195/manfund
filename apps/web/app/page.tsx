import { createHealthClient } from "../.generated/health.mjs";

export const dynamic = "force-dynamic";
const translations = {
  en: ["Service status", "Ready", "Unavailable"],
  te: ["సేవ స్థితి", "సిద్ధంగా ఉంది", "అందుబాటులో లేదు"],
  hi: ["सेवा की स्थिति", "तैयार", "उपलब्ध नहीं"],
};

export default async function Page({ searchParams }: {
  searchParams: Promise<{lang?: string}>
}) {
  const { lang } = await searchParams;
  const locale = lang === "te" || lang === "hi" ? lang : "en";
  const [title, up, down] = translations[locale];
  const port = Number(process.env.API_PORT ?? 3001);
  const client = createHealthClient("http://127.0.0.1:" + port, (url, init) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(2000) }));
  const ready = await client.getReadiness().then(r => r.code === 200, () => false);
  return <main lang={locale}>
    <strong>MAN-FUND</strong>
    <h1>{title}</h1>
    <p data-ready={ready}>{ready ? up : down}</p>
    <nav aria-label="Language">
      <a href="?lang=en">English</a><a href="?lang=te">తెలుగు</a><a href="?lang=hi">हिन्दी</a>
    </nav>
  </main>;
}
