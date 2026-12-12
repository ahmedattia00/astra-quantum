import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ExternalLink,
  Landmark,
  Newspaper,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { CatalystCategory, CatalystIntelPayload, Lang } from '../types/market';

interface CatalystIntelPanelProps {
  lang: Lang;
  intel: CatalystIntelPayload | null;
  loading: boolean;
  activeSymbol: string;
  onRefresh: () => void;
  onSelectSymbol?: (sym: string) => void;
}

type FilterTab = 'ALL' | CatalystCategory;

export function CatalystIntelPanel({
  lang,
  intel,
  loading,
  activeSymbol,
  onRefresh,
  onSelectSymbol,
}: CatalystIntelPanelProps) {
  const [tab, setTab] = useState<FilterTab>('ALL');
  const activeBase = activeSymbol.replace('USDT', '');

  const filteredItems = useMemo(() => {
    if (!intel) return [];
    if (tab === 'ALL') return intel.items;
    return intel.items.filter((it) => it.category === tab);
  }, [intel, tab]);

  const formatRelativeTime = (ts: number, scheduled?: string) => {
    if (scheduled) {
      const d = new Date(ts);
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString().slice(5, 16).replace('T', ' ') + ' UTC';
      }
    }
    const diffMin = Math.round((Date.now() - ts) / 60000);
    if (diffMin < 0) {
      const hrs = Math.max(1, Math.round(Math.abs(diffMin) / 60));
      return lang === 'ar' ? `بعد ${hrs}س` : `in ${hrs}h`;
    }
    if (diffMin < 60) return lang === 'ar' ? `منذ ${Math.max(1, diffMin)}د` : `${Math.max(1, diffMin)}m ago`;
    const hrs = Math.round(diffMin / 60);
    if (hrs < 48) return lang === 'ar' ? `منذ ${hrs}س` : `${hrs}h ago`;
    const days = Math.round(hrs / 24);
    return lang === 'ar' ? `منذ ${days}ي` : `${days}d ago`;
  };

  const categoryMeta = (cat: CatalystCategory) => {
    if (cat === 'FED_MACRO') {
      return {
        label: lang === 'ar' ? 'الفيدرالي والماكرو' : 'Fed & Macro',
        color: 'text-amber-300 border-amber-500/35 bg-amber-500/10',
        Icon: Landmark,
      };
    }
    if (cat === 'COIN_EVENT') {
      return {
        label: lang === 'ar' ? 'حدث عملة' : 'Coin Event',
        color: 'text-indigo-300 border-indigo-400/35 bg-indigo-500/12',
        Icon: CalendarClock,
      };
    }
    return {
      label: lang === 'ar' ? 'أخبار السوق' : 'Market News',
      color: 'text-cyan-300 border-cyan-500/35 bg-cyan-500/10',
      Icon: Newspaper,
    };
  };

  return (
    <div className="obsidian-surface overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
          <h3 className="text-sm font-semibold text-white">
            {lang === 'ar'
              ? 'محرك الأحداث والأخبار وقرارات الفيدرالي الحية'
              : 'Live Coin Events, Market News & Federal Reserve Catalysts'}
          </h3>
          {intel && (
            <span
              className={`text-[11px] font-mono-num font-semibold ${
                intel.sentimentScore > 10
                  ? 'text-emerald-400'
                  : intel.sentimentScore < -10
                    ? 'text-rose-400'
                    : 'text-slate-300'
              }`}
            >
              {lang === 'ar' ? 'معنويات:' : 'Pulse:'}{' '}
              {intel.sentimentScore > 0 ? '+' : ''}
              {intel.sentimentScore}%
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Category Filter Tabs */}
          <div className="flex items-center bg-black/55 p-0.5 rounded-lg border border-white/[0.08] text-[11px]">
            {(
              [
                ['ALL', lang === 'ar' ? `الكل (${intel?.counts.total ?? 0})` : `All (${intel?.counts.total ?? 0})`],
                [
                  'COIN_EVENT',
                  lang === 'ar'
                    ? `أحداث العملات (${intel?.counts.coinEvents ?? 0})`
                    : `Coin Events (${intel?.counts.coinEvents ?? 0})`,
                ],
                [
                  'FED_MACRO',
                  lang === 'ar'
                    ? `الفيدرالي والماكرو (${intel?.counts.fedMacro ?? 0})`
                    : `Fed & Macro (${intel?.counts.fedMacro ?? 0})`,
                ],
                [
                  'CRYPTO_NEWS',
                  lang === 'ar'
                    ? `أخبار الكريبتو (${intel?.counts.cryptoNews ?? 0})`
                    : `Crypto News (${intel?.counts.cryptoNews ?? 0})`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  tab === key
                    ? 'bg-cyan-500/20 text-cyan-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] border border-white/10 hover:border-cyan-500/50 text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{lang === 'ar' ? 'تحديث' : 'Sync'}</span>
          </button>
        </div>
      </div>

      {/* High-Impact US Macro / Federal Reserve Volatility Banner */}
      {intel && (intel.highImpactMacroAlertAr || intel.highImpactMacroAlert) && (
        <div className="px-4 py-2 bg-amber-500/12 border-b border-amber-500/25 flex items-center gap-2 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="font-medium">
            {lang === 'ar' ? intel.highImpactMacroAlertAr : intel.highImpactMacroAlert}
          </span>
        </div>
      )}

      {/* Feed Cards Grid */}
      <div className="p-3.5">
        {loading && !intel ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="obsidian-inset p-3.5 space-y-2 animate-pulse">
                <div className="h-3 w-28 bg-white/10 rounded" />
                <div className="h-4 w-full bg-white/10 rounded" />
                <div className="h-3 w-3/4 bg-white/5 rounded" />
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            {lang === 'ar'
              ? 'لا توجد أحداث في هذا التصنيف حالياً — اضغط تحديث لسحب أحدث البيانات.'
              : 'No items in this category yet — click Sync to refresh live feeds.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pe-1">
            {filteredItems.slice(0, 18).map((item) => {
              const meta = categoryMeta(item.category);
              const Icon = meta.Icon;
              const isRelevantToActive = item.coins.includes(activeBase);
              return (
                <div
                  key={item.id}
                  className={`obsidian-inset p-3 flex flex-col justify-between gap-2 transition-colors ${
                    isRelevantToActive ? 'border-cyan-500/35' : 'hover:border-white/[0.15]'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono-num">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${meta.color} shrink-0`}
                        >
                          <Icon className="w-3 h-3" />
                          <span>{meta.label}</span>
                        </span>
                        {item.impact === 'HIGH' && (
                          <span className="text-rose-300 font-semibold shrink-0">
                            {lang === 'ar' ? 'تأثير قوي' : 'HIGH IMPACT'}
                          </span>
                        )}
                      </div>
                      <span className="text-slate-500 shrink-0">
                        {formatRelativeTime(item.publishedAt, item.scheduledFor)}
                      </span>
                    </div>

                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-xs font-semibold text-slate-100 hover:text-cyan-300 transition-colors leading-snug line-clamp-2"
                    >
                      {item.title}
                    </a>

                    {item.summary && (
                      <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">
                        {item.summary}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06] text-[10px] font-mono-num">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-slate-400">{item.source}</span>
                      <span
                        className={
                          item.sentiment === 'BULLISH'
                            ? 'text-emerald-400 font-semibold'
                            : item.sentiment === 'BEARISH'
                              ? 'text-rose-400 font-semibold'
                              : 'text-slate-500'
                        }
                      >
                        · {item.sentiment}
                      </span>
                      {item.coins.slice(0, 3).map((coin) => (
                        <button
                          key={coin}
                          type="button"
                          onClick={() => onSelectSymbol?.(`${coin}USDT`)}
                          className="px-1.5 py-0.5 rounded bg-white/[0.06] hover:bg-cyan-500/20 text-slate-200 hover:text-cyan-200 transition-colors cursor-pointer"
                        >
                          {coin}
                        </button>
                      ))}
                    </div>

                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-slate-400 hover:text-cyan-300 shrink-0"
                      aria-label="Open source"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Live Sources Footer */}
        {intel && intel.sourcesActive.length > 0 && (
          <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num text-slate-500">
            <span>
              {lang === 'ar' ? 'المصادر الحية المتصلة:' : 'Live Connected Engines:'}{' '}
              <strong className="text-slate-300 font-normal">{intel.sourcesActive.join(' · ')}</strong>
            </span>
            <span>{new Date(intel.updatedAt).toLocaleTimeString()}</span>
          </div>
        )}
      </div>
    </div>
  );
}
