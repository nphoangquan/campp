import { Fragment, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Segmented from '../../components/ui/controls/Segmented';
import { useAuthStore } from '../../stores/useAuthStore';
import { ChevronDown } from '../../components/ui/icons';
import { Wordmark } from '../../components/firstrun/RailShell';
import { LEGAL_DOCS, type Block, type Lang, type LegalDoc, type LegalKind } from './legalContent';

const LANG_KEY = 'camp-legal-lang';
const PLACEHOLDER = /(\[[A-Z ]+\])/;

function readLang(param: string | null): Lang {
  if (param === 'vi' || param === 'en') return param;
  try {
    return localStorage.getItem(LANG_KEY) === 'vi' ? 'vi' : 'en';
  } catch {
    return 'en';
  }
}

/** Text with the not-yet-filled [PLACEHOLDERS] marked, so they can't slip through unnoticed. */
function Text({ children }: { children: string }) {
  return (
    <>
      {children.split(PLACEHOLDER).map((part, i) =>
        PLACEHOLDER.test(part) ? (
          <mark key={i} className="bg-unread/25 text-fg font-medium rounded-sm px-1">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </>
  );
}

function Body({ block }: { block: Block }) {
  if (typeof block === 'string')
    return (
      <p>
        <Text>{block}</Text>
      </p>
    );
  return (
    <ul className="list-disc pl-5 space-y-2 marker:text-fg-4">
      {block.map((item) => (
        <li key={item}>
          <Text>{item}</Text>
        </li>
      ))}
    </ul>
  );
}

/**
 * Terms of Service and Privacy Policy (/terms, /privacy): public, readable signed in or out, in
 * English or Vietnamese. The choice is kept per browser; ?lang=vi opens the Vietnamese text.
 */
export default function LegalPage({ kind }: { kind: LegalKind }) {
  const [params] = useSearchParams();
  const [lang, setLang] = useState<Lang>(() => readLang(params.get('lang')));
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const doc = LEGAL_DOCS[kind][lang];
  const current = useCurrentSection(doc);

  useEffect(() => {
    document.title = `${doc.title} · Camp`;
    document.documentElement.lang = lang;
    return () => {
      document.title = 'Camp';
      document.documentElement.lang = 'en';
    };
  }, [doc.title, lang]);

  useEffect(() => {
    // a link to a section (/terms#plus) lands on it; the page wasn't there yet when the browser tried
    const section = document.getElementById(window.location.hash.slice(1));
    if (section) section.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [kind]);

  const pick = (next: Lang) => {
    setLang(next);
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      // private mode: the choice just isn't remembered
    }
  };

  const vi = lang === 'vi';
  const contents = vi ? 'Mục lục' : 'Contents';

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-10 bg-bg shadow-[0_1px_0_var(--line)]">
        <div className="max-w-[1040px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <Wordmark />
          <Segmented
            size="sm"
            ariaLabel="Language"
            value={lang}
            onChange={pick}
            options={[
              { value: 'en', label: 'English' },
              { value: 'vi', label: 'Tiếng Việt' },
            ]}
          />
        </div>
      </header>

      <div className="max-w-[1040px] mx-auto px-5 sm:px-8 pt-10 lg:pt-14 pb-24 lg:grid lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-x-16">
        <main className="min-w-0 max-w-[68ch] text-[15px] lg:col-start-2 lg:row-start-1 [overflow-wrap:anywhere]">
          <div className="lg:hidden mb-8 grid gap-2">
            <Documents kind={kind} lang={lang} />
            <details key={kind} className="group rounded-lg bg-surface">
              <summary className="min-h-11 px-3 flex items-center justify-between gap-3 rounded-lg text-[14px] font-semibold cursor-pointer list-none hover:bg-surface-2 transition-colors [&::-webkit-details-marker]:hidden">
                {contents}
                <ChevronDown className="w-4 h-4 text-fg-3 transition-transform duration-150 group-open:rotate-180" />
              </summary>
              <nav aria-label={contents} className="px-1 pb-2">
                <Contents doc={doc} />
              </nav>
            </details>
          </div>
          <h1 className="text-[clamp(30px,3.4vw,40px)] font-bold leading-[1.1] tracking-[-0.025em] [text-wrap:balance]">
            {doc.title}
          </h1>
          <p className="mt-3 text-[13px] text-fg-4">{doc.updated}</p>
          <p className="mt-6 text-[17px] leading-[1.65] text-fg">
            <Text>{doc.intro}</Text>
          </p>

          {doc.sections.map((s, i) => (
            <section key={s.id} id={s.id} className="mt-12 scroll-mt-24">
              <h2 className="text-[20px] font-bold leading-snug tracking-[-0.01em] [text-wrap:balance]">
                <span className="text-fg-4 tabular-nums mr-2">{i + 1}.</span>
                {s.heading}
              </h2>
              <div className="mt-3 space-y-3 leading-[1.7] text-fg-2">
                {s.body.map((b, j) => (
                  <Body key={j} block={b} />
                ))}
              </div>
            </section>
          ))}

          <p className="mt-16">
            <Link
              to={signedIn ? '/channels' : '/login'}
              className="btn-secondary !bg-surface hover:!bg-raised text-sm h-10 py-0 inline-flex items-center"
            >
              {signedIn ? (vi ? 'Quay lại Camp' : 'Back to Camp') : vi ? 'Đăng nhập' : 'Sign in'}
            </Link>
          </p>
          <p className="mt-10 text-[13px] text-fg-4">
            {vi ? 'Hình emoji: ' : 'Emoji artwork: '}
            <a
              href="https://github.com/jdecked/twemoji"
              target="_blank"
              rel="noopener"
              className="text-link hover:underline"
            >
              Twemoji
            </a>
            {vi
              ? ' của Twitter, Inc. và những người đóng góp, giấy phép '
              : ' by Twitter, Inc. and other contributors, '}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noopener"
              className="text-link hover:underline"
            >
              CC-BY 4.0
            </a>
            .
          </p>
        </main>

        {/* Beside the text on wide screens, following along; on smaller ones it folds above the text */}
        <div className="max-lg:hidden lg:col-start-1 lg:row-start-1">
          <div className="sticky top-28 max-h-[calc(100dvh-8rem)] overflow-y-auto -mx-3 px-1 py-1">
            <Documents kind={kind} lang={lang} />
            <nav aria-label={contents} className="mt-6">
              <Contents doc={doc} current={current} />
            </nav>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Switch between the two documents. */
function Documents({ kind, lang }: { kind: LegalKind; lang: Lang }) {
  return (
    <nav aria-label="Legal documents" className="grid gap-0.5 max-lg:grid-cols-2 max-lg:gap-2">
      {(['terms', 'privacy'] as const).map((k) => (
        <Link
          key={k}
          to={`/${k}`}
          aria-current={k === kind ? 'page' : undefined}
          className={`min-h-9 px-3 py-1.5 flex items-center rounded-lg text-[14px] transition-colors ${
            k === kind ? 'bg-surface text-fg font-semibold' : 'text-fg-3 hover:text-fg hover:bg-surface'
          }`}
        >
          {LEGAL_DOCS[k][lang].title}
        </Link>
      ))}
    </nav>
  );
}

function Contents({ doc, current }: { doc: LegalDoc; current?: string }) {
  return (
    <ol className="text-[13px]">
      {doc.sections.map((s, i) => {
        const on = s.id === current;
        return (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              aria-current={on ? 'location' : undefined}
              className={`flex gap-2 px-3 py-1.5 rounded-lg transition-colors ${
                on ? 'text-fg font-semibold' : 'text-fg-3 hover:text-fg hover:bg-surface'
              }`}
            >
              <span className={`w-5 shrink-0 text-right tabular-nums ${on ? '' : 'text-fg-4'}`}>{i + 1}.</span>
              <span className="min-w-0">{s.heading}</span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

/** The section being read: the last one whose heading has passed under the header. */
function useCurrentSection(doc: LegalDoc): string | undefined {
  const [current, setCurrent] = useState<string>();
  useEffect(() => {
    const read = () => {
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const passed = doc.sections.filter(
        (s) => (document.getElementById(s.id)?.getBoundingClientRect().top ?? Infinity) < 140
      );
      const list = atEnd && window.scrollY > 0 ? doc.sections : passed;
      setCurrent(list[list.length - 1]?.id);
    };
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => window.removeEventListener('scroll', read);
  }, [doc]);
  return current;
}
