import { useState } from 'react';
import { Banknote, CreditCard, Landmark, Pencil, X } from 'lucide-react';
import { Language, PaymentAccount } from '../types/budget';
import { TRANSLATIONS } from '../i18n/translations';
import { formatEUR, parseNumberInput, round2 } from '../lib/calculations';
import {
  ACCOUNT_ID_CASH,
  ACCOUNT_ID_CREDIT,
  ACCOUNT_ID_DEBIT,
  AccountSummaryMetrics,
  DEFAULT_CREDIT_LIMIT,
} from '../lib/accounts';

interface AccountsOverviewBarProps {
  accounts: PaymentAccount[];
  baseAccounts: PaymentAccount[];
  summary: AccountSummaryMetrics;
  lang: Language;
  onSaveBaseAccounts: (next: PaymentAccount[]) => void;
  onNotify: (msg: string) => void;
}

export function AccountsOverviewBar({
  accounts,
  baseAccounts,
  summary,
  lang,
  onSaveBaseAccounts,
  onNotify,
}: AccountsOverviewBarProps) {
  const t = TRANSLATIONS[lang];
  const [editOpen, setEditOpen] = useState(false);

  const debitAcc = accounts.find((a) => a.id === ACCOUNT_ID_DEBIT);
  const cashAcc = accounts.find((a) => a.id === ACCOUNT_ID_CASH);
  const creditAcc = accounts.find((a) => a.id === ACCOUNT_ID_CREDIT);

  const baseDebit = baseAccounts.find((a) => a.id === ACCOUNT_ID_DEBIT);
  const baseCash = baseAccounts.find((a) => a.id === ACCOUNT_ID_CASH);
  const baseCredit = baseAccounts.find((a) => a.id === ACCOUNT_ID_CREDIT);

  const [debitDraft, setDebitDraft] = useState('0');
  const [cashDraft, setCashDraft] = useState('0');
  const [creditDebtDraft, setCreditDebtDraft] = useState('0');
  const [creditLimitDraft, setCreditLimitDraft] = useState(String(DEFAULT_CREDIT_LIMIT));

  function openEditModal() {
    setDebitDraft(String(baseDebit?.balance ?? 0));
    setCashDraft(String(baseCash?.balance ?? 0));
    setCreditDebtDraft(String(baseCredit?.balance ?? 0));
    setCreditLimitDraft(String(baseCredit?.creditLimit ?? DEFAULT_CREDIT_LIMIT));
    setEditOpen(true);
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const nextDebit = parseNumberInput(debitDraft);
    const nextCash = parseNumberInput(cashDraft);
    const nextCreditDebt = parseNumberInput(creditDebtDraft);
    const nextCreditLimit = parseNumberInput(creditLimitDraft);

    const updated: PaymentAccount[] = [
      {
        id: ACCOUNT_ID_DEBIT,
        name: baseDebit?.name || t.accountDebit,
        type: 'debit',
        balance: round2(nextDebit),
      },
      {
        id: ACCOUNT_ID_CASH,
        name: baseCash?.name || t.accountCash,
        type: 'cash',
        balance: round2(nextCash),
      },
      {
        id: ACCOUNT_ID_CREDIT,
        name: baseCredit?.name || t.accountCredit,
        type: 'credit',
        balance: round2(Math.max(0, nextCreditDebt)),
        creditLimit: round2(Math.max(0, nextCreditLimit)),
      },
    ];

    onSaveBaseAccounts(updated);
    onNotify(t.toastAccountsUpdated);
    setEditOpen(false);
  }

  const creditLimit = creditAcc?.creditLimit ?? DEFAULT_CREDIT_LIMIT;
  const creditDebt = Math.max(0, creditAcc?.balance ?? 0);
  const creditAvail = round2(Math.max(0, creditLimit - creditDebt));
  const creditUsedPct =
    creditLimit > 0 ? Math.min(100, Math.round((creditDebt / creditLimit) * 100)) : 0;

  return (
    <section className="space-y-3">
      {/* Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start justify-between gap-2 sm:block">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold">{t.accountsTitle}</h2>
            <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] hidden sm:block">
              {t.accountsSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={openEditModal}
            className="sm:hidden min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#2C2C2C] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5 text-[#E95420]" />
            <span>{lang === 'bg' ? 'Баланси' : 'Balances'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3">
          <div className="text-[11px] sm:text-xs font-mono tabular-nums text-[#5E5C64] dark:text-[#C0BFBC] flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span>
              <span className="hidden sm:inline">{t.accountsLiquidCashLabel}: </span>
              <span className="sm:hidden">{lang === 'bg' ? 'Ликвидни: ' : 'Liquid: '}</span>
              <strong className="text-[#2B2929] dark:text-white">
                {formatEUR(summary.liquidCash, lang)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <span className="hidden sm:inline">{t.accountsNetWorthLabel}: </span>
              <span className="sm:hidden">{lang === 'bg' ? 'Нетно: ' : 'Net: '}</span>
              <strong
                className={
                  summary.netWorth < 0
                    ? 'text-[#C7162B] dark:text-[#FF7B89]'
                    : 'text-[#0E8420] dark:text-[#26A269]'
                }
              >
                {formatEUR(summary.netWorth, lang)}
              </strong>
            </span>
          </div>

          <button
            type="button"
            onClick={openEditModal}
            className="hidden sm:flex min-h-[34px] px-3 py-1.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#2C2C2C] text-xs font-medium items-center gap-1.5 hover:bg-[#F5F3F1] dark:hover:bg-[#383838] transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5 text-[#E95420]" />
            <span>{t.accountsEditBtn}</span>
          </button>
        </div>
      </div>

      {/* 3 Account Cards: 2-up Debit+Cash on mobile, Credit full-width below; 3-up on md+ */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-4">
        {/* Debit Card */}
        <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-3.5 sm:p-5 flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5 mb-1.5 sm:mb-2">
            <span className="text-xs font-semibold text-[#2B2929] dark:text-white flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#E95420]/12 text-[#E95420] flex items-center justify-center shrink-0">
                <Landmark className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
              <span className="truncate">{t.accountDebit}</span>
            </span>
            <span className="hidden sm:inline text-[11px] text-[#5E5C64] dark:text-[#9A9996] shrink-0">
              {t.accountRealBalance}
            </span>
          </div>
          <p
            className={`font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight mt-0.5 sm:mt-1 truncate ${
              (debitAcc?.balance ?? 0) < 0 ? 'text-[#C7162B] dark:text-[#FF7B89]' : ''
            }`}
          >
            {formatEUR(debitAcc?.balance ?? 0, lang)}
          </p>
        </div>

        {/* Cash */}
        <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-3.5 sm:p-5 flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1.5 mb-1.5 sm:mb-2">
            <span className="text-xs font-semibold text-[#2B2929] dark:text-white flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#0E8420]/12 dark:bg-[#26A269]/15 text-[#0E8420] dark:text-[#26A269] flex items-center justify-center shrink-0">
                <Banknote className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
              <span className="truncate">{t.accountCash}</span>
            </span>
            <span className="hidden sm:inline text-[11px] text-[#5E5C64] dark:text-[#9A9996] shrink-0">
              {t.accountRealBalance}
            </span>
          </div>
          <p
            className={`font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight mt-0.5 sm:mt-1 truncate ${
              (cashAcc?.balance ?? 0) < 0 ? 'text-[#C7162B] dark:text-[#FF7B89]' : ''
            }`}
          >
            {formatEUR(cashAcc?.balance ?? 0, lang)}
          </p>
        </div>

        {/* Credit Card */}
        <div className="col-span-2 md:col-span-1 bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-3.5 sm:p-5 flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 mb-1.5 sm:mb-2">
            <span className="text-xs font-semibold text-[#2B2929] dark:text-white flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#77216F]/12 dark:bg-[#D47CD0]/15 text-[#77216F] dark:text-[#D47CD0] flex items-center justify-center shrink-0">
                <CreditCard className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </span>
              <span className="truncate">{t.accountCredit}</span>
            </span>
            <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] shrink-0">
              {t.accountAvailableLimit}
            </span>
          </div>

          <div className="flex items-baseline gap-1.5 mt-0.5 sm:mt-1">
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight">
              {formatEUR(creditAvail, lang)}
            </span>
            <span className="font-mono tabular-nums text-xs text-[#5E5C64] dark:text-[#9A9996]">
              / {formatEUR(creditLimit, lang)}
            </span>
          </div>

          <div className="mt-2 sm:mt-2.5 space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-[#ECE9E6] dark:bg-[#1B1B1B] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  creditUsedPct >= 80
                    ? 'bg-[#C7162B]'
                    : creditUsedPct > 0
                    ? 'bg-[#E99002]'
                    : 'bg-[#0E8420] dark:bg-[#26A269]'
                }`}
                style={{ width: `${creditUsedPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#5E5C64] dark:text-[#9A9996]">
                {t.accountDebtToCover}:
              </span>
              <span
                className={`font-mono tabular-nums font-bold ${
                  creditDebt > 0
                    ? 'text-[#B86E00] dark:text-[#F5A623]'
                    : 'text-[#0E8420] dark:text-[#26A269]'
                }`}
              >
                {formatEUR(creditDebt, lang)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Edit Accounts Modal */}
      {editOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setEditOpen(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-t-2xl sm:rounded-xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-5 py-3.5 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold">{t.accountsEditTitle}</h3>
                <p className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] mt-0.5">
                  {t.accountsEditDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#5E5C64] hover:bg-[#EAE6E1] dark:hover:bg-[#383838] cursor-pointer"
                aria-label={t.cancel}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                  {t.accountDebit} — {t.accountBaseBalanceLabel}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={debitDraft}
                  onChange={(e) => setDebitDraft(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                  {t.accountCash} — {t.accountBaseBalanceLabel}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={cashDraft}
                  onChange={(e) => setCashDraft(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                    {t.accountCreditLimitLabel}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={creditLimitDraft}
                    onChange={(e) => setCreditLimitDraft(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                    {t.accountCreditBaseDebtLabel}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={creditDebtDraft}
                    onChange={(e) => setCreditDebtDraft(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] text-xs font-medium hover:bg-[#F5F3F1] dark:hover:bg-[#383838] cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-medium cursor-pointer"
                >
                  {t.accountsSaveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
