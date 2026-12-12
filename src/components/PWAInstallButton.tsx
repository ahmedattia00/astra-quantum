import { useState } from 'react';
import { Download, Smartphone, Sparkles, WifiOff, X } from 'lucide-react';
import type { Lang } from '../types/market';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  lang: Lang;
  onOpenObsidianWidget?: () => void;
  compact?: boolean;
}

export function PWAInstallButton({
  lang,
  onOpenObsidianWidget,
  compact = false,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleTrigger = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleTrigger}
        className={`flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/12 hover:bg-cyan-500/22 text-cyan-100 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[38px] px-2.5' : 'px-3 py-1.5'
        }`}
        title={lang === 'ar' ? 'تثبيت كتطبيق موبايل على الشاشة الرئيسية' : 'Install as Mobile Web App'}
      >
        {isIOS ? <Smartphone className="w-3.5 h-3.5 text-cyan-300" /> : <Download className="w-3.5 h-3.5 text-cyan-300" />}
        <span>{lang === 'ar' ? 'تثبيت التطبيق' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-3"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#070B16] border border-cyan-400/25 p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Smartphone className="w-4 h-4 text-cyan-300" />
                <span>
                  {lang === 'ar' ? 'تثبيت أسترال كوانت وويدجت أوبسيدن' : 'Install Astral Quant & Obsidian Widget'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-w-[36px] min-h-[36px] rounded-lg bg-white/5 hover:bg-white/10 flex items-center justify-center text-slate-300 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
              {isIOS ? (
                <p>
                  {lang === 'ar'
                    ? 'على آيفون (Safari): اضغط زر المشاركة (Share) أسفل الشاشة ← اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).'
                    : 'On iPhone / iPad (Safari): tap the Share button in the toolbar, then select Add to Home Screen.'}
                </p>
              ) : (
                <p>
                  {lang === 'ar'
                    ? 'على أندرويد (Chrome): افتح قائمة المتصفح (⋮) ← اختر «تثبيت التطبيق» أو «الإضافة إلى الشاشة الرئيسية». بعد التثبيت اضغط مطوّلاً على الأيقونة للوصول الفوري لويدجت أوبسيدن.'
                    : 'On Android (Chrome): open the browser menu (⋮) and choose Install App or Add to Home Screen. Long-press the app icon anytime for direct Obsidian Widget shortcuts.'}
                </p>
              )}

              {onOpenObsidianWidget && (
                <button
                  type="button"
                  onClick={() => {
                    setShowGuide(false);
                    onOpenObsidianWidget();
                  }}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-100 font-semibold transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-cyan-300" />
                  <span>
                    {lang === 'ar'
                      ? 'فتح ويدجت أوبسيدن الحي للموبايل الآن'
                      : 'Launch Mobile Obsidian Live Widget'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator({ lang }: { lang: Lang }) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 start-4 z-50 flex items-center gap-2 rounded-xl bg-amber-500/95 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-xl backdrop-blur-md">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        {lang === 'ar'
          ? 'وضع عدم الاتصال — يتم عرض آخر بيانات محفوظة'
          : 'Offline Mode — Showing cached market data'}
      </span>
    </div>
  );
}
