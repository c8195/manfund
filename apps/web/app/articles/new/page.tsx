'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArticleEditor, type ArticleRecord } from '../../../components/article-editor';
import { ErrorBoundary } from '../../../components/ui';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';

const NEW_ARTICLE_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    backToArticles: string;
  }
> = {
  en: {
    eyebrow: 'Editorial Studio · AST-Safe Markdown',
    heading: 'Write an article',
    lead: 'Compose long-form articles with a keyboard-resizable split editor, live AST preview, series ordering, co-author invites, and transparent AI disclosure.',
    backToArticles: 'Back to articles',
  },
  hi: {
    eyebrow: 'संपादकीय स्टूडियो · AST-सुरक्षित मार्कडाउन',
    heading: 'लेख लिखें',
    lead: 'कीबोर्ड-रीसाइज़ेबल स्प्लिट संपादक, लाइव AST पूर्वावलोकन, श्रृंखला क्रम और पारदर्शी AI प्रकटीकरण के साथ लेख लिखें।',
    backToArticles: 'लेखों पर लौटें',
  },
  te: {
    eyebrow: 'ఎడిటోరియல் స్టూడియో · AST-సురక్షిత మార్క్‌డౌన్',
    heading: 'వ్యాసం రాయండి',
    lead: 'కీబోర్డ్-రీసైజబుల్ స్ప్లిట్ ఎడిటర్, లైవ్ AST ప్రివ్యూ, సిరీస్ క్రమం మరియు AI ప్రకటనతో వ్యాసాలు రాయండి.',
    backToArticles: 'వ్యాసాలకు తిరిగి వెళ్ళండి',
  },
  ta: {
    eyebrow: 'ஆசிரியர் ஸ்டுடியோ · AST-பாதுகாப்பான மார்க்டவுன்',
    heading: 'கட்டுரை எழுது',
    lead: 'விசைப்பலகை மூலம் அளவு மாற்றக்கூடிய இரு-பகுதித் திருத்தி, நேரலை AST முன்னோட்டம் மற்றும் AI வெளிப்பாடுடன் கட்டுரை எழுதுங்கள்.',
    backToArticles: 'கட்டுரைகளுக்குத் திரும்பு',
  },
};

export default function NewArticlePage() {
  const router = useRouter();
  const { account } = useAuth();
  const { locale } = useI18n();
  const c = NEW_ARTICLE_COPY[locale];

  function handleSaved(saved: ArticleRecord) {
    const target = `/articles/${encodeURIComponent(saved.slug)}${
      saved.authorHandle ? `?author=${encodeURIComponent(saved.authorHandle)}` : ''
    }`;
    router.push(target);
  }

  return (
    <ErrorBoundary>
      <div className="mf-stack">
        <div className="mf-page-head">
          <div>
            <p className="mf-eyebrow">{c.eyebrow}</p>
            <h1 className="mf-h1">{c.heading}</h1>
            <p className="mf-lead">{c.lead}</p>
          </div>
          <div>
            <Link href="/articles" className="mf-btn mf-btn-secondary mf-btn-sm">
              <ArrowLeft size={14} />
              <span>{c.backToArticles}</span>
            </Link>
          </div>
        </div>

        <ArticleEditor
          mode="create"
          viewerAccountId={account?.accountId ?? null}
          onSaved={handleSaved}
          onCancel={() => router.push('/articles')}
        />
      </div>
    </ErrorBoundary>
  );
}
