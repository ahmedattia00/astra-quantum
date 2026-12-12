import { useState } from 'react';
import { ExternalLink, Globe, Loader2, Search } from 'lucide-react';
import type {
  DeepResearchResult,
  FuturesMetrics,
  Lang,
  MarketMode,
  QuantAnalysis,
  Timeframe,
} from '../types/market';
import { formatPrice, tDict } from '../lib/i18n';

interface DeepResearchViewProps {
  symbol: string;
  interval: Timeframe;
  marketMode: MarketMode;
  analysis: QuantAnalysis | null;
  futures: FuturesMetrics | null;
  lang: Lang;
}

// Safe line-by-line institutional markdown renderer (zero dangerouslySetInnerHTML)
function FormattedResearchProse({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-200">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;

        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-sm font-semibold text-cyan-300 pt-2">
              {line.slice(4).replace(/\*\*/g, '')}
            </h4>
          );
        }
        if (line.startsWith('## ') || line.startsWith('# ')) {
          return (
            <h3
              key={idx}
              className="text-base font-semibold text-slate-100 pt-3 pb-1 border-b border-slate-800/80"
            >
              {line.replace(/^#+\s*/, '').replace(/\*\*/g, '')}
            </h3>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          const content = line.slice(2);
          return (
            <div key={idx} className="flex items-start gap-2.5 ps-1">
              <span className="text-cyan-400 mt-1 text-xs shrink-0">▪</span>
              <p className="text-slate-300">{renderInlineBold(content)}</p>
            </div>
          );
        }
        return (
          <p key={idx} className="text-slate-300">
            {renderInlineBold(line)}
          </p>
        );
      })}
    </div>
  );
}

function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

export function DeepResearchView({
  symbol,
  interval,
  marketMode,
  analysis,
  futures,
  lang,
}: DeepResearchViewProps) {
  const t = tDict(lang);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DeepResearchResult | null>(null);

  const presets =
    lang === 'ar'
      ? [
          'تحليل تدفقات صناديق ETF والسيولة المؤسسية وخريطة التصفيات الحية',
          'مقارنة الدورة الحالية بالدورات التاريخية منذ 2010 ومناطق الانعطاف الزمني',
          'اكتشاف فرص المراجحة الخفية (Funding Arbitrage) وأسرار صناع السوق',
          'خطة رافعة مالية آمنة على فريم 4H و 1D لحصد دخل سلبي منتظم',
        ]
      : [
          'Analyze live ETF institutional flows, whale movements, and liquidation clusters',
          'Compare current structure with 2010–present halving cycles and time inflections',
          'Uncover hidden funding-rate carry arbitrage and market-maker positioning',
          'Construct an isolated-margin high-conviction Spot & Futures passive income plan',
        ];

  async function triggerResearch(customFocus?: string) {
    setLoading(true);
    setError(null);
    const focus = customFocus !== undefined ? customFocus : question;
    try {
      const res = await fetch('/api/quant/deep-research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          interval,
          marketMode,
          lang,
          question: focus,
          metrics: {
            price: analysis?.lastPrice ?? 0,
            conviction: analysis?.conviction ?? 50,
            direction: analysis?.direction ?? 'NEUTRAL',
            rsi: analysis?.indicators.rsi14 ?? 50,
            hurst: analysis?.indicators.hurst ?? 0.5,
            recommendedLeverage: analysis?.recommendedLeverage ?? 1,
            fundingRate: futures?.fundingRate ?? 0,
            dominantCycleBars: analysis?.indicators.dominantCycleBars ?? 24,
          },
        }),
      });
      const rawText = await res.text();
      let data: (DeepResearchResult & { error?: string }) | null = null;
      try {
        data = JSON.parse(rawText) as DeepResearchResult & { error?: string };
      } catch {
        // Server or upstream proxy returned non-JSON (e.g., 502/504 HTML timeout page)
        throw new Error(
          lang === 'ar'
            ? `استجاب الخادم أو البوابة بمهلة مؤقتة (HTTP ${res.status}) بدلاً من بيانات JSON — يرجى الضغط على تشغيل المسح مجدداً.`
            : `Gateway returned a temporary non-JSON response (HTTP ${res.status}) — please retry the deep scan.`
        );
      }

      if (!res.ok || !data) {
        throw new Error(
          data?.error ||
            (lang === 'ar'
              ? `فشل المسح الشبكي العميق (HTTP ${res.status})`
              : `Deep research request failed (HTTP ${res.status})`)
        );
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete web-grounded research.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Query & Telemetry Context Column */}
      <div className="lg:col-span-4 space-y-4">
        <div className="obsidian-surface p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">{t.researchTitle}</h2>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">{t.researchSubtitle}</p>
          </div>

          {/* Live Context Snapshot */}
          <div className="border-t border-slate-800/80 pt-3 grid grid-cols-2 gap-3 text-xs font-mono-num">
            <div>
              <div className="text-slate-500">{lang === 'ar' ? 'الأصل / الفريم' : 'Asset / TF'}</div>
              <div className="text-slate-100 font-semibold mt-0.5">
                {symbol} · {interval}
              </div>
            </div>
            <div>
              <div className="text-slate-500">{lang === 'ar' ? 'السعر الحي' : 'Live Price'}</div>
              <div className="text-cyan-400 font-semibold mt-0.5">
                ${analysis ? formatPrice(analysis.lastPrice) : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">{t.conviction}</div>
              <div className="text-slate-100 mt-0.5">
                {analysis ? `${analysis.conviction}% (${analysis.direction})` : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">{t.hurstExponent}</div>
              <div className="text-slate-100 mt-0.5">
                {analysis ? `${analysis.indicators.hurst} · ${analysis.indicators.dominantCycleBars}b` : '—'}
              </div>
            </div>
          </div>

          {/* Custom focus input */}
          <div className="space-y-2 pt-2">
            <textarea
              rows={3}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t.customFocusPlaceholder}
              className="w-full bg-[#07090E] border border-slate-800 p-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 resize-none"
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => triggerResearch()}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>{loading ? t.scanningWeb : t.runDeepResearch}</span>
            </button>
          </div>

          {/* Quick Institutional Presets */}
          <div className="border-t border-slate-800/80 pt-3 space-y-1.5">
            <div className="text-[11px] text-slate-400 mb-2">
              {lang === 'ar' ? 'ملفات بحث مؤسسية جاهزة:' : 'Institutional Research Prompts:'}
            </div>
            {presets.map((p, idx) => (
              <button
                key={idx}
                type="button"
                disabled={loading}
                onClick={() => {
                  setQuestion(p);
                  triggerResearch(p);
                }}
                className="w-full text-start px-3 py-2 text-xs text-slate-300 bg-[#07090E] hover:bg-slate-800/70 border border-slate-800/70 transition-colors cursor-pointer"
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right Intelligence Briefing & Verified Grounding Sources */}
      <div className="lg:col-span-8 obsidian-surface flex flex-col min-h-[520px] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-100 flex items-center gap-2">
            <Globe className="w-4 h-4 text-cyan-400" />
            {lang === 'ar'
              ? `مذكرة الاستخبارات الكمية الحية — ${symbol} (${interval})`
              : `Live Institutional Quant Memo — ${symbol} (${interval})`}
          </span>
          {result && (
            <span className="font-mono-num text-slate-500">
              {new Date(result.generatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="p-6 flex-1 overflow-y-auto">
          {error && (
            <div className="p-4 border border-rose-500/40 bg-rose-500/10 text-xs text-rose-300 mb-4">
              {error}
            </div>
          )}

          {loading ? (
            <div className="space-y-4 py-8">
              <div className="text-xs font-mono-num text-cyan-400">{t.scanningWeb}</div>
              <div className="h-4 w-3/4 bg-slate-800/60 animate-pulse" />
              <div className="h-4 w-full bg-slate-800/50 animate-pulse" />
              <div className="h-4 w-5/6 bg-slate-800/50 animate-pulse" />
              <div className="h-4 w-2/3 bg-slate-800/40 animate-pulse" />
            </div>
          ) : result ? (
            <div className="space-y-6">
              <FormattedResearchProse text={result.analysis} />

              {result.sources.length > 0 && (
                <div className="pt-4 border-t border-slate-800/80">
                  <div className="text-xs font-semibold text-slate-300 mb-3">{t.sourcesTitle}</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {result.sources.map((src, i) => (
                      <a
                        key={i}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 px-3 py-2 border border-slate-800 bg-[#07090E] hover:border-cyan-500/50 text-xs text-slate-300 hover:text-cyan-300 transition-colors"
                      >
                        <span className="truncate">{src.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center py-16 max-w-md mx-auto">
              <Globe className="w-8 h-8 text-slate-600 mb-3" />
              <h3 className="text-sm font-semibold text-slate-200">
                {lang === 'ar'
                  ? 'جاهز للمسح الشبكي العميق وتوليد خطة التفوق الكمي'
                  : 'Ready for Live Web-Grounded Quant Synthesis'}
              </h3>
              <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                {lang === 'ar'
                  ? 'اضغط على تشغيل المسح العميق لسحب أحدث بيانات السيولة العالمية، تدفقات الصناديق، معدلات التمويل، ومقارنتها بالدورات التاريخية.'
                  : 'Trigger a live scan to pull current macro liquidity, ETF flows, whale metrics, and cross-reference against historical market cycles.'}
              </p>
              <button
                type="button"
                onClick={() => triggerResearch()}
                className="mt-5 px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
              >
                {t.runDeepResearch}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
