import React, { useEffect, useState } from 'react';
import PortfolioPulseCard from './PortfolioPulseCard';
import * as portfolioService from '../services/portfolioService';
import type { PortfolioApiItem } from '../services/portfolioService';

const PortfolioPulseSection: React.FC = () => {
  const [items, setItems] = useState<PortfolioApiItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    portfolioService.refreshPortfolioQuotes()
      .then(result => { if (alive) setItems(result); })
      .catch(() => { if (alive) setError('دریافت قیمت‌های معتبر سبد برای نمایش نبض سبد ناموفق بود.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);
  if (loading) return <div dir="rtl" className="rounded-2xl border border-[var(--color-border)] p-6 text-center text-sm text-gray-500">در حال دریافت اطلاعات سبد…</div>;
  if (error) return <div dir="rtl" className="rounded-2xl border border-red-300 bg-red-50 p-4 text-red-700">{error}</div>;
  return <PortfolioPulseCard items={items} />;
};
export default PortfolioPulseSection;
