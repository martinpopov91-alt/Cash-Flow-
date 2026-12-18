import { useMemo, useState } from 'react';
import { CreditCard, X } from 'lucide-react';
import { ActiveTab, BudgetGroup } from './types/budget';
import { useBudgetData } from './hooks/useBudgetData';
import { TRANSLATIONS } from './i18n/translations';
import { AuthScreen } from './components/AuthScreen';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { LedgerView } from './components/LedgerView';
import { VaultsView } from './components/VaultsView';
import { TrendsView } from './components/TrendsView';
import { EmptyMonthState } from './components/EmptyMonthState';
import { MonthPickerModal } from './components/MonthPickerModal';
import { QuickEntrySheet } from './components/QuickEntrySheet';
import { AddItemModal } from './components/AddItemModal';
import { TransactionsView } from './components/TransactionsView';
import { SplashScreen } from './components/SplashScreen';
import { StatementImportModal } from './components/StatementImportModal';
import { JsonImportModal } from './components/JsonImportModal';
import {
  WALLET_BATCH_2026_12_18,
  WALLET_BATCH_2026_12_STORAGE_KEY,
} from './data/walletBatch202612';
import { findDuplicateMatch } from './lib/jsonTransactionImport';

export default function App() {
  const {
    user,
    authReady,
    authLoading,
    authError,
    authStatus,
    signInWithGoogle,
    clearAuthFeedback,
    signOut,
    settings,
    activeLanguage,
    activeTheme,
    setLanguage,
    toggleTheme,
    monthsMap,
    sortedMonths,
    monthsLoaded,
    selectedMonthKey,
    setSelectedMonthKey,
    currentMonth,
    transactions,
    txLoading,
    baseAccounts,
    accounts,
    accountSummary,
    updateBaseAccounts,
    createMonth,
    updateLineItem,
    addLineItem,
    deleteLineItem,
    logTransaction,
    bulkImportTransactions,
    fetchExistingTransactionsForMonths,
    updateTransaction,
    toggleTransactionStatus,
    deleteTransaction,
  } = useBudgetData();

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);

  const [quickEntryOpen, setQuickEntryOpen] = useState(false);
  const [quickEntryGroup, setQuickEntryGroup] = useState<BudgetGroup>('variable');
  const [quickEntryItemId, setQuickEntryItemId] = useState<string | undefined>(undefined);

  const [addItemOpen, setAddItemOpen] = useState(false);
  const [addItemGroup, setAddItemGroup] = useState<BudgetGroup>('variable');

  const [statementImportOpen, setStatementImportOpen] = useState(false);
  const [jsonImportOpen, setJsonImportOpen] = useState(false);
  const [walletBannerDismissed, setWalletBannerDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(WALLET_BATCH_2026_12_STORAGE_KEY) === '1';
  });

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const t = TRANSLATIONS[activeLanguage];

  const allWalletBatchAlreadySaved = useMemo(() => {
    if (selectedMonthKey !== '2026-12' || transactions.length === 0) return false;
    const existingCandidates = transactions.map((tx) => ({
      id: tx.id,
      date: tx.date,
      ...(tx.time ? { time: tx.time } : {}),
      amount: tx.amount,
      note: tx.note || '',
    }));
    return WALLET_BATCH_2026_12_18.every((item) =>
      Boolean(
        findDuplicateMatch(
          { date: item.date, amount: item.amount, note: item.merchant },
          existingCandidates
        )
      )
    );
  }, [selectedMonthKey, transactions]);

  function dismissWalletBanner() {
    setWalletBannerDismissed(true);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(WALLET_BATCH_2026_12_STORAGE_KEY, '1');
    }
  }

  function notify(msg: string) {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2800);
  }

  function openQuickEntry(group: BudgetGroup = 'variable', itemId?: string) {
    setQuickEntryGroup(group);
    setQuickEntryItemId(itemId);
    setQuickEntryOpen(true);
  }

  function openAddItem(group: BudgetGroup = 'variable') {
    setAddItemGroup(group);
    setAddItemOpen(true);
  }

  if (!authReady || (user && !monthsLoaded && !settings)) {
    return (
      <SplashScreen
        lang={activeLanguage}
        status={user ? 'verifying' : authStatus}
      />
    );
  }

  if (!user) {
    return (
      <AuthScreen
        lang={activeLanguage}
        theme={activeTheme}
        loading={authLoading}
        error={authError}
        status={authStatus}
        onSignIn={signInWithGoogle}
        onClearError={clearAuthFeedback}
        onToggleLanguage={setLanguage}
        onToggleTheme={toggleTheme}
      />
    );
  }

  return (
    <AppShell
      user={user}
      lang={activeLanguage}
      theme={activeTheme}
      activeTab={activeTab}
      selectedMonthKey={selectedMonthKey}
      trackedMonthsCount={sortedMonths.length}
      hasCurrentMonth={Boolean(currentMonth)}
      onSelectTab={setActiveTab}
      onSelectMonth={setSelectedMonthKey}
      onOpenMonthPicker={() => setMonthPickerOpen(true)}
      onOpenQuickEntry={() => openQuickEntry('variable')}
      onToggleLanguage={setLanguage}
      onToggleTheme={toggleTheme}
      onSignOut={signOut}
    >
      {monthsLoaded && !walletBannerDismissed && !allWalletBatchAlreadySaved && (
        <div className="mb-5 rounded-xl border border-[#E95420]/35 bg-[#E95420]/8 dark:bg-[#E95420]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#E95420] text-white flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold truncate">
                {activeLanguage === 'bg'
                  ? 'Готови за запис: 25 разхода от Mastercard Debit ••1771'
                  : 'Ready to save: 25 expenses from Mastercard Debit ••1771'}
              </p>
              <p className="text-[11px] text-[#5E5C64] dark:text-[#C0BFBC] font-mono tabular-nums">
                {activeLanguage === 'bg'
                  ? '10–18 дек. 2026 · Общо €1,129.62'
                  : 'Dec 10–18, 2026 · Total €1,129.62'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => setStatementImportOpen(true)}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {activeLanguage === 'bg'
                ? 'Преглед и запис в Транзакции'
                : 'Review & Save to Transactions'}
            </button>
            <button
              type="button"
              onClick={dismissWalletBanner}
              className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#5E5C64] hover:text-[#2B2929] dark:text-[#C0BFBC] dark:hover:text-white cursor-pointer"
              aria-label={activeLanguage === 'bg' ? 'Скрий' : 'Dismiss'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {!monthsLoaded ? (
        <div className="space-y-6 animate-pulse">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-28 rounded-xl bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D]"
              />
            ))}
          </div>
          <div className="h-72 rounded-xl bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D]" />
        </div>
      ) : activeTab === 'trends' ? (
        <TrendsView
          allMonths={sortedMonths}
          currentMonth={currentMonth}
          transactions={transactions}
          lang={activeLanguage}
          onSelectMonth={(key) => {
            setSelectedMonthKey(key);
            setActiveTab('overview');
          }}
          onNotify={notify}
        />
      ) : !currentMonth ? (
        <EmptyMonthState
          monthKey={selectedMonthKey}
          lang={activeLanguage}
          hasAnyMonths={sortedMonths.length > 0}
          onInitializeBlank={async () => {
            await createMonth(selectedMonthKey, 'blank');
            notify(t.toastEmptyMonthCreated);
          }}
          onInitializeFromRecurring={async () => {
            await createMonth(selectedMonthKey, 'recurring');
            notify(t.toastMonthCreated);
          }}
          onInitializeFromTemplate={async () => {
            await createMonth(selectedMonthKey, 'template');
            notify(t.toastMonthCreated);
          }}
          onOpenJsonImport={() => setJsonImportOpen(true)}
        />
      ) : activeTab === 'overview' ? (
        <DashboardView
          month={currentMonth}
          transactions={transactions}
          accounts={accounts}
          baseAccounts={baseAccounts}
          accountSummary={accountSummary}
          lang={activeLanguage}
          onSaveBaseAccounts={updateBaseAccounts}
          onQuickEntry={openQuickEntry}
          onToggleTransactionStatus={(tx) =>
            toggleTransactionStatus(currentMonth.monthKey, tx)
          }
          onDeleteTransaction={async (tx) => {
            await deleteTransaction(currentMonth.monthKey, tx);
            notify(t.toastEntryRemoved);
          }}
          onOpenLedger={() => setActiveTab('ledger')}
          onOpenTransactions={() => setActiveTab('transactions')}
          onNotify={notify}
        />
      ) : activeTab === 'transactions' ? (
        <TransactionsView
          month={currentMonth}
          transactions={transactions}
          loading={txLoading}
          lang={activeLanguage}
          onLogTransaction={(payload) =>
            logTransaction(currentMonth.monthKey, payload)
          }
          onUpdateTransaction={(oldTx, payload) =>
            updateTransaction(currentMonth.monthKey, oldTx, payload)
          }
          onToggleStatus={(tx) => toggleTransactionStatus(currentMonth.monthKey, tx)}
          onDeleteTransaction={(tx) =>
            deleteTransaction(currentMonth.monthKey, tx)
          }
          onOpenStatementImport={() => setStatementImportOpen(true)}
          onOpenJsonImport={() => setJsonImportOpen(true)}
          onNotify={notify}
        />
      ) : activeTab === 'ledger' ? (
        <LedgerView
          month={currentMonth}
          transactions={transactions}
          lang={activeLanguage}
          onUpdateItem={(itemId, updates) =>
            updateLineItem(currentMonth.monthKey, itemId, updates)
          }
          onDeleteItem={(itemId) => deleteLineItem(currentMonth.monthKey, itemId)}
          onLogTransaction={(payload) =>
            logTransaction(currentMonth.monthKey, payload)
          }
          onDeleteTransaction={(tx) =>
            deleteTransaction(currentMonth.monthKey, tx)
          }
          onOpenAddItem={openAddItem}
          onQuickEntry={openQuickEntry}
          onNotify={notify}
        />
      ) : (
        <VaultsView
          currentMonth={currentMonth}
          allMonths={sortedMonths}
          lang={activeLanguage}
          onQuickDeposit={(group, itemId) => openQuickEntry(group, itemId)}
          onAddVault={() => openAddItem('savings')}
        />
      )}

      <MonthPickerModal
        isOpen={monthPickerOpen}
        selectedMonthKey={selectedMonthKey}
        monthsMap={monthsMap}
        lang={activeLanguage}
        onSelectMonth={setSelectedMonthKey}
        onClose={() => setMonthPickerOpen(false)}
      />

      {currentMonth && (
        <>
          <QuickEntrySheet
            isOpen={quickEntryOpen}
            monthKey={currentMonth.monthKey}
            items={currentMonth.items}
            lang={activeLanguage}
            initialGroup={quickEntryGroup}
            initialItemId={quickEntryItemId}
            onSave={async (payload) => {
              await logTransaction(currentMonth.monthKey, payload);
              notify(t.toastEntrySaved);
            }}
            onClose={() => setQuickEntryOpen(false)}
          />

          <AddItemModal
            isOpen={addItemOpen}
            initialGroup={addItemGroup}
            lang={activeLanguage}
            onAdd={async (payload) => {
              await addLineItem(currentMonth.monthKey, payload);
              notify(t.toastItemAdded);
            }}
            onClose={() => setAddItemOpen(false)}
          />
        </>
      )}

      <StatementImportModal
        isOpen={statementImportOpen}
        lang={activeLanguage}
        fetchExistingForMonths={fetchExistingTransactionsForMonths}
        onImport={bulkImportTransactions}
        onClose={() => setStatementImportOpen(false)}
        onSuccess={({ importedCount, skippedDuplicates }) => {
          dismissWalletBanner();
          setSelectedMonthKey('2026-12');
          setActiveTab('transactions');
          notify(
            activeLanguage === 'bg'
              ? `Записани ${importedCount} транзакции в Декември 2026${skippedDuplicates > 0 ? ` · пропуснати ${skippedDuplicates} дубликата` : ''}`
              : `Saved ${importedCount} transactions to December 2026${skippedDuplicates > 0 ? ` · skipped ${skippedDuplicates} duplicate(s)` : ''}`
          );
        }}
      />

      <JsonImportModal
        isOpen={jsonImportOpen}
        lang={activeLanguage}
        fetchExistingForMonths={fetchExistingTransactionsForMonths}
        onImportMonth={bulkImportTransactions}
        onClose={() => setJsonImportOpen(false)}
        onSuccess={({ importedCount, skippedDuplicates, latestMonthKey, monthCount }) => {
          setSelectedMonthKey(latestMonthKey);
          setActiveTab('transactions');
          notify(
            activeLanguage === 'bg'
              ? `Импортирани ${importedCount} записа (${monthCount} мес.)${skippedDuplicates > 0 ? ` · пропуснати ${skippedDuplicates} дубликата` : ''}`
              : `Imported ${importedCount} entries (${monthCount} mo.)${skippedDuplicates > 0 ? ` · skipped ${skippedDuplicates} duplicate(s)` : ''}`
          );
        }}
      />

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 px-4 py-2.5 rounded-lg bg-[#1D1D1D] text-white border border-[#3D3D3D] text-xs font-medium shadow-lg"
        >
          {toastMessage}
        </div>
      )}
    </AppShell>
  );
}
