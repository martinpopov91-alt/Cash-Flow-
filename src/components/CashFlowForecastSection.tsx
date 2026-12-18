import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Plus,
  Wallet,
} from 'lucide-react';
import {
  BudgetGroup,
  BudgetLineItem,
  Language,
  MoneyBucket,
  MonthlyBudget,
  PaymentAccount,
  TransactionEntry,
  TransactionStatus,
} from '../types/budget';
import {
  TRANSLATIONS,
  formatMonthTitle,
  getGroupTitle,
  getItemLabel,
} from '../i18n/translations';
import {
  MAIN_CATEGORIES,
  findSubcategoryById,
  getMainCategoryName,
  getSubcategoryName,
  resolveItemMainCategory,
} from '../data/categories';
import { formatEUR } from '../lib/calculations';
import {
  calculateCashFlowForecast,
  deriveMoneyBucket,
} from '../lib/cashFlowForecast';
import { getAccountShortLabel } from '../lib/accounts';

interface CashFlowForecastSectionProps {
  month: MonthlyBudget;
  transactions: TransactionEntry[];
  accounts: PaymentAccount[];
  lang: Language;
  onToggleTransactionStatus: (tx: TransactionEntry) => Promise<void>;
  onQuickEntry: (group?: BudgetGroup, itemId?: string) => void;
  onNotify: (msg: string) => void;
}

export function CashFlowForecastSection({
  month,
  transactions,
  accounts,
  lang,
  onToggleTransactionStatus,
  onQuickEntry,
  onNotify,
}: CashFlowForecastSectionProps) {
  const t = TRANSLATIONS[lang];

  const [statusFilter, setStatusFilter] = useState<'all' | 'upcoming' | 'cleared'>('all');
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const forecast = useMemo(
    () =>
      calculateCashFlowForecast({
        transactions,
        monthKey: month.monthKey,
        accounts,
      }),
    [transactions, month.monthKey, accounts]
  );

  const itemById = useMemo(() => {
    const map: Record<string, BudgetLineItem> = {};
    for (const item of month.items) {
      map[item.id] = item;
    }
    return map;
  }, [month.items]);

  const filteredItems = useMemo(() => {
    const list = transactions.filter((tx) => {
      const s: TransactionStatus = tx.status ?? 'cleared';
      if (statusFilter === 'upcoming') return s === 'upcoming';
      if (statusFilter === 'cleared') return s === 'cleared';
      return true;
    });
    return [...list].sort((a, b) => {
      const aStatus = a.status ?? 'cleared';
      const bStatus = b.status ?? 'cleared';
      if (aStatus !== bStatus) return aStatus === 'upcoming' ? -1 : 1;
      return b.date.localeCompare(a.date);
    });
  }, [transactions, statusFilter]);

  async function handleToggleRowStatus(tx: TransactionEntry) {
    setTogglingId(tx.id);
    try {
      await onToggleTransactionStatus(tx);
      onNotify(t.toastTxStatusToggled);
    } finally {
      setTogglingId(null);
    }
  }

  function getBucketLabel(bucket: MoneyBucket): string {
    if (bucket === 'bills') return t.bucketBills;
    if (bucket === 'savings') return t.bucketSavings;
    return t.bucketLiving;
  }

  function resolveTxDisplay(tx: TransactionEntry) {
    const matchedItem = itemById[tx.lineItemId];
    const subMatch = findSubcategoryById(tx.subcategoryId || matchedItem?.subcategoryId);
    const mainCat =
      subMatch?.category ||
      (tx.categoryId ? MAIN_CATEGORIES.find((c) => c.id === tx.categoryId) : undefined) ||
      (matchedItem ? resolveItemMainCategory(matchedItem) : undefined);

    const title =
      (lang === 'bg'
        ? tx.subcategoryNameBg || tx.subcategoryNameEn
        : tx.subcategoryNameEn || tx.subcategoryNameBg) ||
      (subMatch ? getSubcategoryName(subMatch.subcategory, lang) : '') ||
      (matchedItem ? getItemLabel(matchedItem, lang) : tx.lineItemId);

    return { mainCat, title };
  }

  const healthColorClass =
    forecast.healthStatus === 'empty'
      ? 'text-[#2B2929] dark:text-white'
      : forecast.healthStatus === 'healthy'
      ? 'text-[#0E8420] dark:text-[#26A269]'
      : forecast.healthStatus === 'low'
      ? 'text-[#B86E00] dark:text-[#F5A623]'
      : 'text-[#C7162B] dark:text-[#FF7B89]';

  const healthAccentBgClass =
    forecast.healthStatus === 'empty'
      ? 'bg-[#F5F3F1] border-[#DEDAD6] text-[#5E5C64] dark:bg-[#242424] dark:border-[#3D3D3D] dark:text-[#C0BFBC]'
      : forecast.healthStatus === 'healthy'
      ? 'bg-[#0E8420]/10 border-[#0E8420]/25 text-[#0E8420] dark:bg-[#26A269]/15 dark:border-[#26A269]/35 dark:text-[#26A269]'
      : forecast.healthStatus === 'low'
      ? 'bg-[#E99002]/10 border-[#E99002]/30 text-[#B86E00] dark:bg-[#F5A623]/15 dark:border-[#F5A623]/35 dark:text-[#F5A623]'
      : 'bg-[#C7162B]/10 border-[#C7162B]/25 text-[#C7162B] dark:bg-[#FF7B89]/15 dark:border-[#FF7B89]/35 dark:text-[#FF7B89]';

  const healthLabel =
    forecast.healthStatus === 'empty'
      ? t.forecastHealthEmpty
      : forecast.healthStatus === 'healthy'
      ? t.forecastHealthHealthy
      : forecast.healthStatus === 'low'
      ? t.forecastHealthLow
      : t.forecastHealthNegative;

  // Progress percentages for individual bucket meters
  const billsPaidRatio =
    forecast.buckets.billsReserve.totalMonthBills > 0
      ? Math.min(
          100,
          Math.round(
            (forecast.buckets.billsReserve.clearedPaid /
              forecast.buckets.billsReserve.totalMonthBills) *
              100
          )
        )
      : 0;

  const savingsProgressRatio =
    forecast.buckets.savingsAndGoals.totalMonthSavings > 0
      ? Math.min(
          100,
          Math.round(
            (forecast.buckets.savingsAndGoals.clearedSaved /
              forecast.buckets.savingsAndGoals.totalMonthSavings) *
              100
          )
        )
      : 0;

  const livingPoolReference = Math.max(
    1,
    forecast.buckets.dailyLiving.clearedSpent + Math.max(0, forecast.safeToSpend)
  );
  const livingRemainingRatio =
    forecast.safeToSpend > 0
      ? Math.min(100, Math.round((forecast.safeToSpend / livingPoolReference) * 100))
      : 0;

  return (
    <section className="space-y-4">
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base sm:text-lg font-bold">{t.forecastTitle}</h2>
            <span className="text-xs text-[#5E5C64] dark:text-[#9A9996]">
              · {formatMonthTitle(month.monthKey, lang)}
            </span>
          </div>
          <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] mt-0.5">{t.forecastSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onQuickEntry('variable')}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t.quickEntry}</span>
          </button>
        </div>
      </div>

      {/* Top Forecast Grid: Hero + Waterfall + Bucket Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
        {/* Left Column: Hero Safe-to-Spend + Bucket Progress Bars */}
        <div className="lg:col-span-7 flex flex-col gap-4 sm:gap-5">
          {/* Hero Card: Remaining to Live With (Safe-to-Spend) */}
          <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-4 sm:p-6 flex flex-col justify-between gap-3.5 sm:gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]">
                  {t.forecastHeroTitle}
                </p>
                <p
                  className={`font-mono tabular-nums text-3xl sm:text-4xl font-bold tracking-tight mt-1.5 ${healthColorClass}`}
                >
                  {formatEUR(forecast.safeToSpend, lang)}
                </p>
              </div>

              <div
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 shrink-0 ${healthAccentBgClass}`}
              >
                {forecast.healthStatus === 'empty' ? (
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                ) : forecast.healthStatus === 'healthy' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{healthLabel}</span>
              </div>
            </div>

            {/* Secondary Daily Living Budget Callout */}
            <div className="rounded-lg border border-[#ECE9E6] dark:border-[#3A3A3A] bg-[#F7F6F5] dark:bg-[#242424] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-1.5 text-sm">
                <span className="text-[#5E5C64] dark:text-[#C0BFBC] font-medium">
                  {t.forecastDailyAllowancePrefix}
                </span>
                <span className={`font-mono tabular-nums font-bold text-base ${healthColorClass}`}>
                  {formatEUR(forecast.dailyLivingAllowance, lang)} {t.forecastPerDay}
                </span>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996]">
                {forecast.remainingDaysInMonth}{' '}
                {forecast.remainingDaysInMonth === 1 ? t.forecastDayLeft : t.forecastDaysLeft}
              </span>
            </div>

            {/* Quick Logged Income & Cleared Outflows Readout */}
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[#F0EDE9] dark:border-[#3A3A3A]">
              <div>
                <span className="block text-[11px] text-[#5E5C64] dark:text-[#9A9996]">
                  {t.forecastLoggedIncomeLabel}
                </span>
                <span className="font-mono tabular-nums text-sm font-bold text-[#0E8420] dark:text-[#26A269]">
                  {formatEUR(forecast.totalLoggedIncome, lang)}
                </span>
              </div>

              <div>
                <span className="block text-[11px] text-[#5E5C64] dark:text-[#9A9996]">
                  {t.forecastClearedOutflowsLabel}
                </span>
                <span className="font-mono tabular-nums text-sm font-bold text-[#2B2929] dark:text-white">
                  {formatEUR(forecast.clearedExpenses, lang)}
                </span>
              </div>
            </div>
          </div>

          {/* Bucket Progress Bars Window */}
          <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl overflow-hidden flex-1 flex flex-col">
            <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold">{t.forecastBucketsTitle}</h3>
              <span className="text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996] shrink-0">
                {t.forecastBucketsPool}: {formatEUR(forecast.buckets.totalAllocatedPool, lang)}
              </span>
            </div>

            <div className="p-4 sm:p-5 space-y-4 my-auto">
              {/* Combined Stacked Allocation Bar */}
              <div className="h-3 w-full rounded-full bg-[#ECE9E6] dark:bg-[#1B1B1B] overflow-hidden flex">
                {forecast.buckets.livingSharePct > 0 && (
                  <div
                    className="h-full bg-[#0E8420] dark:bg-[#26A269] transition-all duration-300"
                    style={{ width: `${forecast.buckets.livingSharePct}%` }}
                    title={`${t.bucketLiving}: ${forecast.buckets.livingSharePct}%`}
                  />
                )}
                {forecast.buckets.billsSharePct > 0 && (
                  <div
                    className="h-full bg-[#E95420] transition-all duration-300"
                    style={{ width: `${forecast.buckets.billsSharePct}%` }}
                    title={`${t.bucketBills}: ${forecast.buckets.billsSharePct}%`}
                  />
                )}
                {forecast.buckets.savingsSharePct > 0 && (
                  <div
                    className="h-full bg-[#77216F] dark:bg-[#A8559F] transition-all duration-300"
                    style={{ width: `${forecast.buckets.savingsSharePct}%` }}
                    title={`${t.bucketSavings}: ${forecast.buckets.savingsSharePct}%`}
                  />
                )}
              </div>

              {/* 3 Individual Bucket Progress Rows */}
              <div className="space-y-3.5">
                {/* Daily Living */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#0E8420] dark:bg-[#26A269] shrink-0" />
                      <span className="font-medium truncate">{t.bucketLiving}</span>
                      <span className="text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996]">
                        {forecast.buckets.livingSharePct}%
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-right shrink-0">
                      <span className={`font-bold ${healthColorClass}`}>
                        {formatEUR(forecast.buckets.dailyLiving.availableToSpend, lang)}
                      </span>
                      <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] ml-2">
                        ({t.forecastClearedShort}:{' '}
                        {formatEUR(forecast.buckets.dailyLiving.clearedSpent, lang)})
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#ECE9E6] dark:bg-[#1B1B1B] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0E8420] dark:bg-[#26A269] transition-all duration-300"
                      style={{ width: `${livingRemainingRatio}%` }}
                    />
                  </div>
                </div>

                {/* Bills Reserve */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#E95420] shrink-0" />
                      <span className="font-medium truncate">{t.bucketBills}</span>
                      <span className="text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996]">
                        {forecast.buckets.billsSharePct}%
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-right shrink-0">
                      <span className="font-bold">
                        {formatEUR(forecast.buckets.billsReserve.reservedUpcoming, lang)}
                      </span>
                      <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] ml-2">
                        ({t.forecastPaidShort}:{' '}
                        {formatEUR(forecast.buckets.billsReserve.clearedPaid, lang)})
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#ECE9E6] dark:bg-[#1B1B1B] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#E95420] transition-all duration-300"
                      style={{ width: `${billsPaidRatio}%` }}
                    />
                  </div>
                </div>

                {/* Savings & Goals */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#77216F] dark:bg-[#A8559F] shrink-0" />
                      <span className="font-medium truncate">{t.bucketSavings}</span>
                      <span className="text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996]">
                        {forecast.buckets.savingsSharePct}%
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-right shrink-0">
                      <span className="font-bold text-[#77216F] dark:text-[#D47CD0]">
                        {formatEUR(forecast.buckets.savingsAndGoals.clearedSaved, lang)}
                      </span>
                      <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] ml-2">
                        ({t.forecastScheduledShort}:{' '}
                        {formatEUR(forecast.buckets.savingsAndGoals.upcomingScheduled, lang)})
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#ECE9E6] dark:bg-[#1B1B1B] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#77216F] dark:bg-[#A8559F] transition-all duration-300"
                      style={{ width: `${savingsProgressRatio}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Step-by-Step Cash Flow Waterfall Breakdown */}
        <div className="lg:col-span-5 bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl overflow-hidden flex flex-col">
          <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold">{t.forecastWaterfallTitle}</h3>
            <span className="text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996]">
              EUR
            </span>
          </div>

          <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between divide-y divide-[#ECE9E6] dark:divide-[#3A3A3A]">
            {/* 1. Liquid Cash (Debit Card + Cash) */}
            <div className="pb-2.5 sm:pb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{t.accountsLiquidCashLabel}</p>
                <p className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] mt-0.5">
                  {t.forecastLiquidCashFormula}
                </p>
              </div>
              <span className="font-mono tabular-nums text-sm font-bold whitespace-nowrap">
                {formatEUR(forecast.liquidCash, lang)}
              </span>
            </div>

            {/* 2. (−) Credit Card Debt to Cover */}
            <div className="py-2.5 sm:py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 rounded-md bg-[#C7162B]/10 dark:bg-[#FF7B89]/15 text-[#C7162B] dark:text-[#FF7B89] font-mono font-bold text-xs flex items-center justify-center shrink-0">
                  −
                </span>
                <span className="text-sm truncate">{t.forecastCreditDebtRow}</span>
              </div>
              <span
                className={`font-mono tabular-nums text-sm font-bold whitespace-nowrap ${
                  forecast.creditCardDebt > 0
                    ? 'text-[#C7162B] dark:text-[#FF7B89]'
                    : 'text-[#5E5C64] dark:text-[#9A9996]'
                }`}
              >
                −{formatEUR(forecast.creditCardDebt, lang)}
              </span>
            </div>

            {/* Intermediate: Net Real Cash */}
            <div className="py-2.5 flex items-center justify-between gap-3 bg-[#FAF9F8] dark:bg-[#242424] -mx-4 sm:-mx-5 px-4 sm:px-5">
              <span className="text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]">
                {t.forecastNetWorthRow}
              </span>
              <span className="font-mono tabular-nums text-xs font-bold whitespace-nowrap">
                {formatEUR(forecast.netWorth, lang)}
              </span>
            </div>

            {/* 3. (+) Expected Income (Upcoming) */}
            <div className="py-2.5 sm:py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 rounded-md bg-[#0E8420]/10 dark:bg-[#26A269]/15 text-[#0E8420] dark:text-[#26A269] font-mono font-bold text-xs flex items-center justify-center shrink-0">
                  +
                </span>
                <span className="text-sm truncate">{t.forecastUpcomingIncome}</span>
              </div>
              <span className="font-mono tabular-nums text-sm font-bold text-[#0E8420] dark:text-[#26A269] whitespace-nowrap">
                +{formatEUR(forecast.upcomingIncome, lang)}
              </span>
            </div>

            {/* 4. (−) Upcoming Bills & Fixed Costs */}
            <div className="py-2.5 sm:py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 rounded-md bg-[#E95420]/10 text-[#E95420] font-mono font-bold text-xs flex items-center justify-center shrink-0">
                  −
                </span>
                <span className="text-sm truncate">{t.forecastUpcomingBills}</span>
              </div>
              <span className="font-mono tabular-nums text-sm font-bold text-[#E95420] whitespace-nowrap">
                −{formatEUR(forecast.upcomingUnpaidBills, lang)}
              </span>
            </div>

            {/* Intermediate: Projected End-of-Month Balance */}
            <div className="py-2.5 flex items-center justify-between gap-3 bg-[#FAF9F8] dark:bg-[#242424] -mx-4 sm:-mx-5 px-4 sm:px-5">
              <span className="text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]">
                {t.forecastProjectedBeforeSavings}
              </span>
              <span className="font-mono tabular-nums text-xs font-bold whitespace-nowrap">
                {formatEUR(forecast.projectedEndBalance, lang)}
              </span>
            </div>

            {/* 5. (−) Scheduled Savings Transfers */}
            <div className="py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 rounded-md bg-[#77216F]/10 dark:bg-[#D47CD0]/15 text-[#77216F] dark:text-[#D47CD0] font-mono font-bold text-xs flex items-center justify-center shrink-0">
                  −
                </span>
                <span className="text-sm truncate">{t.forecastSavingsTransfer}</span>
              </div>
              <span className="font-mono tabular-nums text-sm font-bold text-[#77216F] dark:text-[#D47CD0] whitespace-nowrap">
                −{formatEUR(forecast.upcomingSavings, lang)}
              </span>
            </div>

            {/* 6. (=) Remaining to Live With */}
            <div className="pt-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 rounded-md bg-[#2B2929] dark:bg-[#EEEEEC] text-white dark:text-[#1D1D1D] font-mono font-bold text-xs flex items-center justify-center shrink-0">
                  =
                </span>
                <span className="text-sm font-bold truncate">{t.forecastHeroTitle}</span>
              </div>
              <span
                className={`font-mono tabular-nums text-lg font-bold whitespace-nowrap ${healthColorClass}`}
              >
                {formatEUR(forecast.safeToSpend, lang)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Cleared & Upcoming Cash Flow Items Toggle List */}
      <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl overflow-hidden">
        <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold">{t.forecastStatusToggleTitle}</h3>
            <p className="text-[11px] text-[#5E5C64] dark:text-[#9A9996]">
              {t.forecastStatusToggleHint}
            </p>
          </div>

          <div className="flex items-center p-0.5 rounded-lg bg-[#E6E3DF] dark:bg-[#1B1B1B]">
            {(['all', 'upcoming', 'cleared'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  statusFilter === key
                    ? 'bg-white dark:bg-[#383838] text-[#2B2929] dark:text-white shadow-xs'
                    : 'text-[#5E5C64] dark:text-[#9A9996]'
                }`}
              >
                {key === 'all'
                  ? t.forecastAllItems
                  : key === 'upcoming'
                  ? t.txStatusUpcoming
                  : t.txStatusCleared}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-[#ECE9E6] dark:divide-[#3A3A3A] max-h-80 overflow-y-auto">
          {filteredItems.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-[#5E5C64] dark:text-[#9A9996]">
              {transactions.length === 0 ? t.forecastEmptyItems : t.txNoMatches}
            </div>
          ) : (
            filteredItems.map((tx) => {
            const txStatus: TransactionStatus = tx.status ?? 'cleared';
            const txBucket: MoneyBucket = tx.bucket ?? deriveMoneyBucket(tx.group);
            const display = resolveTxDisplay(tx);
            const isToggling = togglingId === tx.id;

            return (
              <div
                key={tx.id}
                className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 hover:bg-[#F7F6F5] dark:hover:bg-[#333333] transition-colors"
              >
                <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="mt-1 sm:mt-0 shrink-0">
                    {tx.isTransfer ? (
                      <ArrowLeftRight className="w-4 h-4 text-[#3584E4]" />
                    ) : tx.group === 'income' ? (
                      <ArrowUpRight className="w-4 h-4 text-[#0E8420] dark:text-[#26A269]" />
                    ) : (
                      <ArrowDownRight className="w-4 h-4 text-[#E95420]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 sm:justify-start min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        {!tx.isTransfer && display.mainCat && (
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: display.mainCat.color }}
                            title={getMainCategoryName(display.mainCat, lang)}
                          />
                        )}
                        <p className="text-sm font-medium truncate">{display.title}</p>
                      </div>

                      <span
                        className={`sm:hidden font-mono tabular-nums text-sm font-bold whitespace-nowrap shrink-0 ${
                          tx.isTransfer
                            ? 'text-[#3584E4]'
                            : tx.group === 'income'
                            ? 'text-[#0E8420] dark:text-[#26A269]'
                            : tx.group === 'savings'
                            ? 'text-[#77216F] dark:text-[#D47CD0]'
                            : ''
                        }`}
                      >
                        {tx.isTransfer
                          ? ''
                          : tx.group === 'income'
                          ? '+'
                          : tx.group === 'savings'
                          ? ''
                          : '−'}
                        {formatEUR(tx.amount, lang)}
                      </span>
                    </div>

                    <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] truncate mt-0.5">
                      <span className="font-mono tabular-nums">{tx.date}</span>
                      <span aria-hidden="true"> · </span>
                      {tx.isTransfer ? (
                        <span>
                          {t.txTransferBadge}: {getAccountShortLabel(tx.accountId, lang)} →{' '}
                          {getAccountShortLabel(tx.toAccountId, lang)}
                        </span>
                      ) : (
                        <>
                          <span>{getAccountShortLabel(tx.accountId, lang)}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{getBucketLabel(txBucket)}</span>
                          <span className="hidden sm:inline">
                            <span aria-hidden="true"> · </span>
                            {getGroupTitle(tx.group, lang)}
                          </span>
                        </>
                      )}
                      {tx.note ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{tx.note}</span>
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 shrink-0 pl-6 sm:pl-0">
                  <span
                    className={`hidden sm:inline font-mono tabular-nums text-sm font-bold whitespace-nowrap ${
                      tx.isTransfer
                        ? 'text-[#3584E4]'
                        : tx.group === 'income'
                        ? 'text-[#0E8420] dark:text-[#26A269]'
                        : tx.group === 'savings'
                        ? 'text-[#77216F] dark:text-[#D47CD0]'
                        : ''
                    }`}
                  >
                    {tx.isTransfer
                      ? ''
                      : tx.group === 'income'
                      ? '+'
                      : tx.group === 'savings'
                      ? ''
                      : '−'}
                    {formatEUR(tx.amount, lang)}
                  </span>

                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => handleToggleRowStatus(tx)}
                    className={`min-h-[36px] sm:min-h-[32px] px-3 sm:px-2.5 py-1 rounded-lg sm:rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer ${
                      txStatus === 'cleared'
                        ? 'border-[#0E8420]/30 bg-[#0E8420]/10 text-[#0E8420] dark:border-[#26A269]/40 dark:bg-[#26A269]/15 dark:text-[#26A269] hover:bg-[#0E8420]/20'
                        : 'border-[#E99002]/40 bg-[#E99002]/12 text-[#B86E00] dark:border-[#F5A623]/40 dark:bg-[#F5A623]/15 dark:text-[#F5A623] hover:bg-[#E99002]/20'
                    }`}
                  >
                    {txStatus === 'cleared' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Clock3 className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {txStatus === 'cleared' ? t.txStatusCleared : t.txStatusUpcoming}
                    </span>
                  </button>
                </div>
              </div>
            );
            })
          )}
        </div>
      </div>

    </section>
  );
}
