import { useState } from 'react';
import type { Lang, LiveTrade, OrderBookData } from '../types/market';
import { formatPrice, tDict } from '../lib/i18n';

interface OrderBookAndTapeProps {
  orderBook: OrderBookData | null;
  trades: LiveTrade[];
  lang: Lang;
  onSelectPrice?: (price: number) => void;
}

export function OrderBookAndTape({
  orderBook,
  trades,
  lang,
  onSelectPrice,
}: OrderBookAndTapeProps) {
  const t = tDict(lang);
  const [activeTab, setActiveTab] = useState<'book' | 'tape'>('book');

  const maxBidTotal = orderBook?.bids[orderBook.bids.length - 1]?.total ?? 1;
  const maxAskTotal = orderBook?.asks[orderBook.asks.length - 1]?.total ?? 1;
  const maxDepth = Math.max(maxBidTotal, maxAskTotal, 1e-8);

  const imbalance = orderBook?.imbalance ?? 0;
  const buyPct = Math.min(95, Math.max(5, 50 + imbalance / 2));

  return (
    <div className="flex flex-col h-full bg-transparent">
      {/* Segmented header switcher */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.07] gap-2">
        <div className="flex items-center gap-1 bg-slate-950/35 p-0.5 rounded-lg border border-white/[0.1]">
          <button
            type="button"
            onClick={() => setActiveTab('book')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'book'
                ? 'bg-white/12 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.orderBook}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tape')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'tape'
                ? 'bg-white/12 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.liveTape}
          </button>
        </div>

        {orderBook && (
          <span className="font-mono-num text-[11px] text-slate-400 whitespace-nowrap">
            {t.spread}: {orderBook.spreadPct.toFixed(3)}%
          </span>
        )}
      </div>

      {/* Imbalance ratio bar */}
      <div className="px-3 py-2 border-b border-slate-800/60">
        <div className="flex items-center justify-between text-[11px] mb-1">
          <span className="text-emerald-400 font-mono-num">
            {t.bidDepth} {buyPct.toFixed(1)}%
          </span>
          <span className="text-rose-400 font-mono-num">
            {(100 - buyPct).toFixed(1)}% {t.askDepth}
          </span>
        </div>
        <div className="h-1.5 w-full bg-rose-500/25 rounded-sm overflow-hidden flex">
          <div
            className="h-full bg-emerald-500/80 transition-all duration-200"
            style={{ width: `${buyPct}%` }}
          />
        </div>
      </div>

      {activeTab === 'book' ? (
        <div className="flex-1 flex flex-col min-h-0 text-[11px] font-mono-num">
          {/* Column headers */}
          <div className="grid grid-cols-3 px-3 py-1.5 text-slate-500 border-b border-slate-800/50">
            <span className="text-start">{lang === 'ar' ? 'السعر' : 'Price'}</span>
            <span className="text-end">{lang === 'ar' ? 'الكمية' : 'Size'}</span>
            <span className="text-end">{lang === 'ar' ? 'التراكمي' : 'Total'}</span>
          </div>

          {!orderBook ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div key={idx} className="h-4 bg-slate-800/40 rounded animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between overflow-y-auto">
              {/* Asks (reversed so lowest ask sits nearest spread) */}
              <div className="divide-y divide-slate-900/40">
                {[...orderBook.asks].slice(0, 9).reverse().map((lvl) => {
                  const widthPct = Math.min(100, (lvl.total / maxDepth) * 100);
                  return (
                    <button
                      type="button"
                      key={`a-${lvl.price}`}
                      onClick={() => onSelectPrice?.(lvl.price)}
                      className="relative w-full grid grid-cols-3 px-3 py-1 hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <span
                        className="absolute inset-y-0 end-0 bg-rose-500/12 pointer-events-none"
                        style={{ width: `${widthPct}%` }}
                      />
                      <span className="relative text-start text-rose-400">{formatPrice(lvl.price)}</span>
                      <span className="relative text-end text-slate-300">{lvl.qty.toFixed(3)}</span>
                      <span className="relative text-end text-slate-400">{lvl.total.toFixed(2)}</span>
                    </button>
                  );
                })}
              </div>

              {/* Mid-spread hairline separator */}
              <div className="px-3 py-1.5 bg-slate-950/30 border-y border-cyan-500/15 flex items-center justify-between text-xs">
                <span className="text-slate-200 font-semibold">
                  {orderBook.bids[0] ? formatPrice(orderBook.bids[0].price) : '—'}
                </span>
                <span
                  className={
                    imbalance >= 0 ? 'text-emerald-400 text-[11px]' : 'text-rose-400 text-[11px]'
                  }
                >
                  {t.imbalance}: {imbalance >= 0 ? '+' : ''}
                  {imbalance.toFixed(1)}%
                </span>
              </div>

              {/* Bids */}
              <div className="divide-y divide-slate-900/40">
                {orderBook.bids.slice(0, 9).map((lvl) => {
                  const widthPct = Math.min(100, (lvl.total / maxDepth) * 100);
                  return (
                    <button
                      type="button"
                      key={`b-${lvl.price}`}
                      onClick={() => onSelectPrice?.(lvl.price)}
                      className="relative w-full grid grid-cols-3 px-3 py-1 hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <span
                        className="absolute inset-y-0 end-0 bg-emerald-500/12 pointer-events-none"
                        style={{ width: `${widthPct}%` }}
                      />
                      <span className="relative text-start text-emerald-400">{formatPrice(lvl.price)}</span>
                      <span className="relative text-end text-slate-300">{lvl.qty.toFixed(3)}</span>
                      <span className="relative text-end text-slate-400">{lvl.total.toFixed(2)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 text-[11px] font-mono-num">
          <div className="grid grid-cols-3 px-3 py-1.5 text-slate-500 border-b border-slate-800/50">
            <span className="text-start">{lang === 'ar' ? 'السعر' : 'Price'}</span>
            <span className="text-end">{lang === 'ar' ? 'الحجم' : 'Amount'}</span>
            <span className="text-end">{lang === 'ar' ? 'الوقت' : 'Time'}</span>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-900/50">
            {trades.map((tr) => {
              const dt = new Date(tr.time);
              const timeStr = dt.toTimeString().slice(0, 8);
              const isWhale = tr.quoteQty >= 25000;
              return (
                <div
                  key={tr.id}
                  className={`grid grid-cols-3 px-3 py-1 ${
                    isWhale ? 'bg-cyan-500/8' : ''
                  }`}
                >
                  <span className={tr.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>
                    {formatPrice(tr.price)}
                  </span>
                  <span className="text-end text-slate-200">{tr.qty.toFixed(4)}</span>
                  <span className="text-end text-slate-500">{timeStr}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
