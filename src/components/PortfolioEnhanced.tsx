import React, { useState } from 'react';
import Portfolio from './Portfolio';
import PortfolioPulseSection from './PortfolioPulseSection';
import PortfolioWatchlists from './PortfolioWatchlists';
import WatchlistAlerts from './WatchlistAlerts';
import StockProfile from './StockProfile';
import SmartScore from './SmartScore';
import CodalIntelligence from './CodalIntelligence';
import CodalSensitiveEvents from './CodalSensitiveEvents';
import CodalPeriodAnalysis from './CodalPeriodAnalysis';
import PortfolioIntelligence from './PortfolioIntelligence';
import PortfolioHistoryAccuracy from './PortfolioHistoryAccuracy';
import PortfolioReturnAnalysis from './PortfolioReturnAnalysis';
import PortfolioRiskAnalysis from './PortfolioRiskAnalysis';
import PortfolioCorrelationAnalysis from './PortfolioCorrelationAnalysis';
import PortfolioRiskContributionAnalysis from './PortfolioRiskContributionAnalysis';
import { BriefcaseIcon, SparklesIcon, CalendarDaysIcon, ChartBarIcon, ShieldCheckIcon, ArrowsPointingOutIcon, ScaleIcon, EyeIcon, BellAlertIcon, UserCircleIcon, CpuChipIcon, BuildingLibraryIcon, ExclamationTriangleIcon, DocumentTextIcon } from './Icons';
import type { PortfolioAlertType } from '../types';
import type { StoredUser } from '../services/authService';

interface PortfolioEnhancedProps {
  onAlertChange: (alertType: PortfolioAlertType) => void;
  currentUser: StoredUser;
  isOnline: boolean;
  focusWatchlistAlertId?: string | null;
  onWatchlistAlertFocused?: () => void;
  focusWatchlistRequest?: number;
}

const PortfolioEnhanced: React.FC<PortfolioEnhancedProps> = ({ onAlertChange, currentUser, isOnline, focusWatchlistAlertId, onWatchlistAlertFocused, focusWatchlistRequest = 0 }) => {
  const [activeSection, setActiveSection] = useState<'portfolio' | 'portfolioPulse' | 'portfolioIntelligence' | 'portfolioHistory' | 'portfolioReturn' | 'portfolioRisk' | 'portfolioCorrelation' | 'portfolioRiskContribution' | 'watchlist' | 'alerts' | 'profile' | 'smartScore' | 'codal' | 'codalSensitive' | 'codalAnalysis'>('portfolio');
  const [smartScoreSymbol, setSmartScoreSymbol] = useState('');
  React.useEffect(() => { if (focusWatchlistAlertId) setActiveSection('alerts'); }, [focusWatchlistAlertId]);
  React.useEffect(() => { if (focusWatchlistRequest > 0) setActiveSection('watchlist'); }, [focusWatchlistRequest]);
  const tabClass = (key: string) => `inline-flex shrink-0 items-center gap-2 px-5 py-3 rounded-t-xl font-bold transition ${activeSection === key ? 'bg-cyan-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'}`;

  return (
    <div dir="rtl" className="page-shell portfolio-enhanced-page space-y-5">
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--color-border)]">
        <button type="button" onClick={() => setActiveSection('portfolio')} className={tabClass('portfolio') }><BriefcaseIcon className="h-5 w-5 shrink-0" />سبد سهام</button>
        <button type="button" onClick={() => setActiveSection('portfolioPulse')} className={tabClass('portfolioPulse')}><span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">⌁</span>نبض سبد</button>
        <button type="button" onClick={() => setActiveSection('portfolioIntelligence')} className={tabClass('portfolioIntelligence') }><SparklesIcon className="h-5 w-5 shrink-0" />هوشمندی سبد</button>
        <button type="button" onClick={() => setActiveSection('portfolioHistory')} className={tabClass('portfolioHistory') }><CalendarDaysIcon className="h-5 w-5 shrink-0" />تاریخچه سرمایه</button>
        <button type="button" onClick={() => setActiveSection('portfolioReturn')} className={tabClass('portfolioReturn') }><ChartBarIcon className="h-5 w-5 shrink-0" />بازدهی واقعی</button>
        <button type="button" onClick={() => setActiveSection('portfolioRisk')} className={tabClass('portfolioRisk') }><ShieldCheckIcon className="h-5 w-5 shrink-0" />ریسک سبد</button>
        <button type="button" onClick={() => setActiveSection('portfolioCorrelation')} className={tabClass('portfolioCorrelation') }><ArrowsPointingOutIcon className="h-5 w-5 shrink-0" />همبستگی سبد</button>
        <button type="button" onClick={() => setActiveSection('portfolioRiskContribution')} className={tabClass('portfolioRiskContribution') }><ScaleIcon className="h-5 w-5 shrink-0" />سهم ریسک نمادها</button>
        <button type="button" onClick={() => setActiveSection('watchlist')} className={tabClass('watchlist') }><EyeIcon className="h-5 w-5 shrink-0" />دیده‌بان حرفه‌ای</button>
        <button type="button" onClick={() => setActiveSection('alerts')} className={tabClass('alerts') }><BellAlertIcon className="h-5 w-5 shrink-0" />هشدارهای دیده‌بان</button>
        <button type="button" onClick={() => setActiveSection('profile')} className={tabClass('profile') }><UserCircleIcon className="h-5 w-5 shrink-0" />پروفایل سهم</button>
        <button type="button" onClick={() => setActiveSection('smartScore')} className={tabClass('smartScore') }><CpuChipIcon className="h-5 w-5 shrink-0" />امتیاز هوشمند</button>
        <button type="button" onClick={() => setActiveSection('codal')} className={tabClass('codal') }><BuildingLibraryIcon className="h-5 w-5 shrink-0" />هوش کدال</button>
        <button type="button" onClick={() => setActiveSection('codalSensitive')} className={tabClass('codalSensitive') }><ExclamationTriangleIcon className="h-5 w-5 shrink-0" style={{ width: '1.25rem', height: '1.25rem' }} />رویدادهای حساس کدال</button>
        <button type="button" onClick={() => setActiveSection('codalAnalysis')} className={tabClass('codalAnalysis') }><DocumentTextIcon className="h-5 w-5 shrink-0" />تحلیل دوره‌ای کدال</button>
      </div>
      {activeSection === 'portfolio' ? <Portfolio onAlertChange={onAlertChange} currentUser={currentUser} isOnline={isOnline} /> : activeSection === 'portfolioPulse' ? <PortfolioPulseSection /> : activeSection === 'portfolioIntelligence' ? <PortfolioIntelligence isOnline={isOnline} /> : activeSection === 'portfolioHistory' ? <PortfolioHistoryAccuracy isOnline={isOnline} /> : activeSection === 'portfolioReturn' ? <PortfolioReturnAnalysis isOnline={isOnline} /> : activeSection === 'portfolioRisk' ? <PortfolioRiskAnalysis isOnline={isOnline} /> : activeSection === 'portfolioCorrelation' ? <PortfolioCorrelationAnalysis isOnline={isOnline} /> : activeSection === 'portfolioRiskContribution' ? <PortfolioRiskContributionAnalysis isOnline={isOnline} /> : activeSection === 'watchlist' ? <PortfolioWatchlists currentUser={currentUser} isOnline={isOnline} /> : activeSection === 'alerts' ? <WatchlistAlerts isOnline={isOnline} focusAlertId={focusWatchlistAlertId} onAlertFocused={onWatchlistAlertFocused} /> : activeSection === 'profile' ? <StockProfile isOnline={isOnline} /> : activeSection === 'smartScore' ? <div className="space-y-4"><div className="rounded-2xl border border-[var(--color-border)] bg-white/80 dark:bg-gray-900/60 p-4"><label className="block text-sm font-bold mb-2">نماد</label><div className="flex gap-2"><input value={smartScoreSymbol} onChange={e => setSmartScoreSymbol(e.target.value.toUpperCase())} placeholder="مثلاً فملی" className="flex-1 rounded-xl border border-[var(--color-border)] bg-transparent px-3 py-2" /><button type="button" onClick={() => setSmartScoreSymbol(smartScoreSymbol.trim().toUpperCase())} className="rounded-xl bg-cyan-600 text-white px-5 py-2 font-bold">محاسبه</button></div></div><SmartScore symbol={smartScoreSymbol} isOnline={isOnline} /></div> : activeSection === 'codal' ? <CodalIntelligence isOnline={isOnline} /> : activeSection === 'codalSensitive' ? <CodalSensitiveEvents isOnline={isOnline} /> : <CodalPeriodAnalysis isOnline={isOnline} />}
    </div>
  );
};

export default PortfolioEnhanced;
