import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Calendar,
  ChevronRight,
  CreditCard,
  Download,
  FileJson,
  Landmark,
  Pencil,
  PiggyBank,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BudgetGroup,
  BudgetLineItem,
  CategorySubitem,
  Language,
  MainCategory,
  MoneyBucket,
  MonthlyBudget,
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
  mapCategoryGroupToLedgerGroup,
  resolveItemMainCategory,
} from '../data/categories';
import {
  formatEUR,
  getDefaultDateForMonth,
  getTodayISO,
  parseNumberInput,
  round2,
} from '../lib/calculations';
import { deriveMoneyBucket } from '../lib/cashFlowForecast';
import {
  ACCOUNT_ID_CASH,
  ACCOUNT_ID_CREDIT,
  ACCOUNT_ID_DEBIT,
  getAccountShortLabel,
  getAccountTypeById,
} from '../lib/accounts';

export interface TransactionFormPayload {
  lineItemId?: string;
  group: BudgetGroup;
  bucket: MoneyBucket;
  status: TransactionStatus;
  accountId: string;
  isTransfer?: boolean;
  toAccountId?: string;
  amount: number;
  note: string;
  date: string;
  categoryId?: string;
  subcategoryId?: string;
  subcategoryNameEn?: string;
  subcategoryNameBg?: string;
  newItem?: {
    labelEn: string;
    labelBg: string;
    categoryId: string;
    subcategoryId?: string;
  };
}

interface TransactionsViewProps {
  month: MonthlyBudget;
  transactions: TransactionEntry[];
  loading: boolean;
  lang: Language;
  onLogTransaction: (payload: TransactionFormPayload) => Promise<void>;
  onUpdateTransaction: (
    oldTx: TransactionEntry,
    payload: TransactionFormPayload
  ) => Promise<void>;
  onToggleStatus?: (tx: TransactionEntry) => Promise<void>;
  onDeleteTransaction: (tx: TransactionEntry) => Promise<void>;
  onOpenStatementImport?: () => void;
  onOpenJsonImport?: () => void;
  onNotify: (msg: string) => void;
}

type ComposerMode = 'expense' | 'income' | 'transfer';

const EXPENSE_GROUPS: BudgetGroup[] = ['variable', 'bills', 'savings'];

function getYesterdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDayHeading(isoDate: string, lang: Language): string {
  const today = getTodayISO();
  const yesterday = getYesterdayISO();
  const parsed = new Date(`${isoDate}T12:00:00`);
  const formatted = Number.isNaN(parsed.getTime())
    ? isoDate
    : new Intl.DateTimeFormat(lang === 'bg' ? 'bg-BG' : 'en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(parsed);

  if (isoDate === today) {
    return `${TRANSLATIONS[lang].txTodayBtn} · ${formatted}`;
  }
  if (isoDate === yesterday) {
    return `${TRANSLATIONS[lang].txYesterdayBtn} · ${formatted}`;
  }
  return formatted;
}

function renderAccountIcon(accountId: string | undefined, className = 'w-3.5 h-3.5') {
  const type = getAccountTypeById(accountId);
  if (type === 'credit') return <CreditCard className={className} />;
  if (type === 'cash') return <Banknote className={className} />;
  return <Landmark className={className} />;
}

export function TransactionsView({
  month,
  transactions,
  loading,
  lang,
  onLogTransaction,
  onUpdateTransaction,
  onToggleStatus,
  onDeleteTransaction,
  onOpenStatementImport,
  onOpenJsonImport,
  onNotify,
}: TransactionsViewProps) {
  const t = TRANSLATIONS[lang];
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Composer state
  const [editingTx, setEditingTx] = useState<TransactionEntry | null>(null);
  const [txMode, setTxMode] = useState<ComposerMode>('expense');
  const [pickerMode, setPickerMode] = useState<'taxonomy' | 'existing'>('taxonomy');
  const [group, setGroup] = useState<BudgetGroup>('variable');
  const [bucket, setBucket] = useState<MoneyBucket>(() => deriveMoneyBucket('variable'));
  const [bucketManual, setBucketManual] = useState<boolean>(false);
  const [status, setStatus] = useState<TransactionStatus>('cleared');
  const [accountId, setAccountId] = useState<string>(ACCOUNT_ID_DEBIT);
  const [fromAccountId, setFromAccountId] = useState<string>(ACCOUNT_ID_DEBIT);
  const [toAccountId, setToAccountId] = useState<string>(ACCOUNT_ID_CASH);
  const [lineItemId, setLineItemId] = useState<string>('');
  const [taxonomySearch, setTaxonomySearch] = useState<string>('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>('');
  const [amountStr, setAmountStr] = useState<string>('');
  const [date, setDate] = useState<string>(() => getDefaultDateForMonth(month.monthKey));
  const [note, setNote] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [mobileComposerOpen, setMobileComposerOpen] = useState<boolean>(false);

  // Filter & sort state
  const [typeFilter, setTypeFilter] = useState<
    'all' | 'expenses' | 'income' | 'savings' | 'transfer'
  >('all');
  const [accountFilter, setAccountFilter] = useState<
    'all' | typeof ACCOUNT_ID_DEBIT | typeof ACCOUNT_ID_CREDIT | typeof ACCOUNT_ID_CASH
  >('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [dayFilter, setDayFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'highest'>('newest');

  const ACCOUNT_OPTIONS = useMemo(
    () => [
      { id: ACCOUNT_ID_DEBIT, label: t.accountDebit, short: t.accountDebitShort, Icon: Landmark },
      { id: ACCOUNT_ID_CREDIT, label: t.accountCredit, short: t.accountCreditShort, Icon: CreditCard },
      { id: ACCOUNT_ID_CASH, label: t.accountCash, short: t.accountCashShort, Icon: Banknote },
    ],
    [t]
  );

  // Reset month-scoped date & editing state when switching months
  useEffect(() => {
    setEditingTx(null);
    setDate(getDefaultDateForMonth(month.monthKey));
    setDayFilter('');
  }, [month.monthKey]);

  const itemById = useMemo(() => {
    const map: Record<string, BudgetLineItem> = {};
    for (const item of month.items) {
      map[item.id] = item;
    }
    return map;
  }, [month.items]);

  const filteredItemsForGroup = useMemo(
    () => month.items.filter((i) => i.group === group),
    [month.items, group]
  );

  useEffect(() => {
    if (pickerMode !== 'existing') return;
    if (
      filteredItemsForGroup.length > 0 &&
      !filteredItemsForGroup.some((i) => i.id === lineItemId)
    ) {
      setLineItemId(filteredItemsForGroup[0].id);
    } else if (filteredItemsForGroup.length === 0) {
      setLineItemId('');
    }
  }, [pickerMode, filteredItemsForGroup, lineItemId]);

  const selectedExistingItem = useMemo(
    () => filteredItemsForGroup.find((i) => i.id === lineItemId) || null,
    [filteredItemsForGroup, lineItemId]
  );

  const selectedCategory = useMemo(
    () => MAIN_CATEGORIES.find((c) => c.id === selectedCategoryId) || null,
    [selectedCategoryId]
  );

  const selectedSubcategory = useMemo(
    () =>
      selectedCategory?.subcategories.find((s) => s.id === selectedSubcategoryId) || null,
    [selectedCategory, selectedSubcategoryId]
  );

  const orderedCategories = useMemo(() => {
    return [...MAIN_CATEGORIES].sort((a, b) => {
      const aMatch = mapCategoryGroupToLedgerGroup(a.group) === group ? 0 : 1;
      const bMatch = mapCategoryGroupToLedgerGroup(b.group) === group ? 0 : 1;
      return aMatch - bMatch;
    });
  }, [group]);

  const searchMatches = useMemo(() => {
    const q = taxonomySearch.trim().toLowerCase();
    if (!q) return [];
    const results: { category: MainCategory; subcategory: CategorySubitem }[] = [];
    for (const cat of MAIN_CATEGORIES) {
      if (txMode === 'income' && cat.group !== 'income') continue;
      if (txMode === 'expense' && cat.group === 'income') continue;
      const catMatch =
        cat.name.toLowerCase().includes(q) || cat.nameBg.toLowerCase().includes(q);
      for (const sub of cat.subcategories) {
        const subMatch =
          sub.name.toLowerCase().includes(q) || sub.nameBg.toLowerCase().includes(q);
        if (catMatch || subMatch) {
          results.push({ category: cat, subcategory: sub });
        }
      }
    }
    return results.slice(0, 10);
  }, [taxonomySearch, txMode]);

  const matchedExistingFromTaxonomy = useMemo(() => {
    if (!selectedSubcategory) return null;
    return (
      month.items.find(
        (i) =>
          i.subcategoryId === selectedSubcategory.id ||
          i.labelEn.toLowerCase() === selectedSubcategory.name.toLowerCase() ||
          i.labelBg.toLowerCase() === selectedSubcategory.nameBg.toLowerCase()
      ) || null
    );
  }, [month.items, selectedSubcategory]);

  // Summary metrics from logged transactions (EXCLUDING internal transfers!)
  const summary = useMemo(() => {
    let income = 0;
    let incomeCount = 0;
    let bills = 0;
    let variable = 0;
    let expenseCount = 0;
    let savings = 0;
    let savingsCount = 0;

    for (const tx of transactions) {
      if (tx.isTransfer) continue;

      if (tx.group === 'income') {
        income = round2(income + tx.amount);
        incomeCount += 1;
      } else if (tx.group === 'bills') {
        bills = round2(bills + tx.amount);
        expenseCount += 1;
      } else if (tx.group === 'variable') {
        variable = round2(variable + tx.amount);
        expenseCount += 1;
      } else if (tx.group === 'savings') {
        savings = round2(savings + tx.amount);
        savingsCount += 1;
      }
    }

    const totalExpenses = round2(bills + variable);
    const net = round2(income - totalExpenses - savings);

    return {
      income,
      incomeCount,
      bills,
      variable,
      totalExpenses,
      expenseCount,
      savings,
      savingsCount,
      net,
    };
  }, [transactions]);

  function resolveTxMeta(tx: TransactionEntry) {
    const matchedItem = itemById[tx.lineItemId];
    const subMatch = findSubcategoryById(tx.subcategoryId || matchedItem?.subcategoryId);
    const mainCat =
      tx.isTransfer
        ? undefined
        : subMatch?.category ||
          (tx.categoryId ? MAIN_CATEGORIES.find((c) => c.id === tx.categoryId) : undefined) ||
          (matchedItem ? resolveItemMainCategory(matchedItem) : undefined);

    const title =
      (lang === 'bg'
        ? tx.subcategoryNameBg || tx.subcategoryNameEn
        : tx.subcategoryNameEn || tx.subcategoryNameBg) ||
      (tx.isTransfer ? t.txTransferBadge : '') ||
      (matchedItem ? getItemLabel(matchedItem, lang) : '') ||
      (subMatch ? getSubcategoryName(subMatch.subcategory, lang) : tx.lineItemId);

    return { matchedItem, subMatch, mainCat, title };
  }

  // Filtered & sorted transactions
  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = transactions.filter((tx) => {
      if (typeFilter === 'transfer') {
        if (!tx.isTransfer) return false;
      } else if (typeFilter === 'expenses') {
        if (tx.isTransfer || (tx.group !== 'bills' && tx.group !== 'variable')) {
          return false;
        }
      } else if (typeFilter === 'income') {
        if (tx.isTransfer || tx.group !== 'income') return false;
      } else if (typeFilter === 'savings') {
        if (tx.isTransfer || tx.group !== 'savings') return false;
      }

      if (accountFilter !== 'all') {
        const txAcc = tx.accountId || ACCOUNT_ID_DEBIT;
        const matchesSource = txAcc === accountFilter;
        const matchesDest = Boolean(tx.isTransfer && tx.toAccountId === accountFilter);
        if (!matchesSource && !matchesDest) return false;
      }

      if (dayFilter && tx.date !== dayFilter) return false;

      const meta = resolveTxMeta(tx);
      if (categoryFilter !== 'all' && meta.mainCat?.id !== categoryFilter) {
        return false;
      }

      if (!q) return true;
      const catName = meta.mainCat ? getMainCategoryName(meta.mainCat, lang).toLowerCase() : '';
      const groupName = tx.isTransfer
        ? t.txTransferBadge.toLowerCase()
        : getGroupTitle(tx.group, lang).toLowerCase();
      const accName = getAccountShortLabel(tx.accountId, lang).toLowerCase();
      return (
        meta.title.toLowerCase().includes(q) ||
        catName.includes(q) ||
        groupName.includes(q) ||
        accName.includes(q) ||
        (tx.note || '').toLowerCase().includes(q) ||
        tx.date.includes(q)
      );
    });

    const sorted = [...list];
    if (sortBy === 'oldest') {
      sorted.sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return a.id.localeCompare(b.id);
      });
    } else if (sortBy === 'highest') {
      sorted.sort((a, b) => {
        if (b.amount !== a.amount) return b.amount - a.amount;
        return b.date.localeCompare(a.date);
      });
    } else {
      sorted.sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return b.id.localeCompare(a.id);
      });
    }
    return sorted;
  }, [
    transactions,
    typeFilter,
    accountFilter,
    categoryFilter,
    dayFilter,
    searchQuery,
    sortBy,
    itemById,
    lang,
    t.txTransferBadge,
  ]);

  // Daily grouped view (transfers excluded from daily income/outflow totals)
  const groupedDays = useMemo(() => {
    if (sortBy === 'highest') return null;

    const groups: {
      date: string;
      items: TransactionEntry[];
      incomeTotal: number;
      outflowTotal: number;
    }[] = [];
    const byDate: Record<string, (typeof groups)[number]> = {};

    for (const tx of filteredTransactions) {
      if (!byDate[tx.date]) {
        const dayBucket = {
          date: tx.date,
          items: [],
          incomeTotal: 0,
          outflowTotal: 0,
        };
        byDate[tx.date] = dayBucket;
        groups.push(dayBucket);
      }
      byDate[tx.date].items.push(tx);
      if (!tx.isTransfer) {
        if (tx.group === 'income') {
          byDate[tx.date].incomeTotal = round2(byDate[tx.date].incomeTotal + tx.amount);
        } else {
          byDate[tx.date].outflowTotal = round2(byDate[tx.date].outflowTotal + tx.amount);
        }
      }
    }
    return groups;
  }, [filteredTransactions, sortBy]);

  function updateGroupWithBucket(nextGroup: BudgetGroup) {
    setGroup(nextGroup);
    if (nextGroup === 'income') {
      setAccountId(ACCOUNT_ID_DEBIT);
    }
    if (!bucketManual) {
      setBucket(deriveMoneyBucket(nextGroup));
    }
  }

  function handleModeSwitch(nextMode: ComposerMode) {
    setTxMode(nextMode);
    if (nextMode === 'income') {
      updateGroupWithBucket('income');
      setAccountId(ACCOUNT_ID_DEBIT);
      const incomeCat = MAIN_CATEGORIES.find((c) => c.group === 'income');
      if (incomeCat && selectedCategoryId !== incomeCat.id) {
        setSelectedCategoryId(incomeCat.id);
        setSelectedSubcategoryId(incomeCat.subcategories[0]?.id ?? '');
      }
    } else if (nextMode === 'expense') {
      if (group === 'income') {
        updateGroupWithBucket('variable');
      }
      if (selectedCategory?.group === 'income') {
        setSelectedCategoryId('');
        setSelectedSubcategoryId('');
      }
    }
  }

  function applyTransferTemplate(kind: 'atm' | 'repay') {
    setTxMode('transfer');
    if (kind === 'atm') {
      setFromAccountId(ACCOUNT_ID_DEBIT);
      setToAccountId(ACCOUNT_ID_CASH);
      if (!note.trim()) {
        setNote(t.txTemplateAtm);
      }
    } else {
      setFromAccountId(ACCOUNT_ID_DEBIT);
      setToAccountId(ACCOUNT_ID_CREDIT);
      if (!note.trim()) {
        setNote(t.txTemplateCardRepay);
      }
    }
    requestAnimationFrame(() => amountInputRef.current?.focus());
  }

  function getBucketLabel(b: MoneyBucket): string {
    if (b === 'bills') return t.bucketBills;
    if (b === 'savings') return t.bucketSavings;
    return t.bucketLiving;
  }

  function resetForm() {
    setEditingTx(null);
    setTxMode('expense');
    setPickerMode('taxonomy');
    setGroup('variable');
    setBucket(deriveMoneyBucket('variable'));
    setBucketManual(false);
    setStatus('cleared');
    setAccountId(ACCOUNT_ID_DEBIT);
    setFromAccountId(ACCOUNT_ID_DEBIT);
    setToAccountId(ACCOUNT_ID_CASH);
    setSelectedCategoryId('');
    setSelectedSubcategoryId('');
    setTaxonomySearch('');
    setAmountStr('');
    setDate(getDefaultDateForMonth(month.monthKey));
    setNote('');
    setMobileComposerOpen(false);
  }

  function startEditing(tx: TransactionEntry) {
    setMobileComposerOpen(true);
    setEditingTx(tx);
    setAmountStr(String(tx.amount));
    setDate(tx.date);
    setNote(tx.note || '');
    setTaxonomySearch('');
    setStatus(tx.status ?? 'cleared');

    if (tx.isTransfer) {
      setTxMode('transfer');
      setFromAccountId(tx.accountId || ACCOUNT_ID_DEBIT);
      setToAccountId(tx.toAccountId || ACCOUNT_ID_CASH);
      requestAnimationFrame(() => amountInputRef.current?.focus());
      return;
    }

    setTxMode(tx.group === 'income' ? 'income' : 'expense');
    setGroup(tx.group);
    setBucket(tx.bucket ?? deriveMoneyBucket(tx.group));
    setBucketManual(true);
    setAccountId(tx.accountId || ACCOUNT_ID_DEBIT);

    const matchedItem = itemById[tx.lineItemId];
    const subMatch = findSubcategoryById(tx.subcategoryId || matchedItem?.subcategoryId);
    if (subMatch) {
      setPickerMode('taxonomy');
      setSelectedCategoryId(subMatch.category.id);
      setSelectedSubcategoryId(subMatch.subcategory.id);
    } else if (matchedItem) {
      setPickerMode('existing');
      setLineItemId(matchedItem.id);
      const cat = resolveItemMainCategory(matchedItem);
      setSelectedCategoryId(cat.id);
      setSelectedSubcategoryId('');
    } else {
      setPickerMode('taxonomy');
      setSelectedCategoryId(tx.categoryId || '');
      setSelectedSubcategoryId(tx.subcategoryId || '');
    }

    requestAnimationFrame(() => {
      amountInputRef.current?.focus();
    });
  }

  function applySubcategory(cat: MainCategory, sub: CategorySubitem) {
    setPickerMode('taxonomy');
    setSelectedCategoryId(cat.id);
    setSelectedSubcategoryId(sub.id);
    const mappedGroup = mapCategoryGroupToLedgerGroup(cat.group);
    setTxMode(mappedGroup === 'income' ? 'income' : 'expense');
    updateGroupWithBucket(mappedGroup);
    setTaxonomySearch('');
    requestAnimationFrame(() => {
      amountInputRef.current?.focus();
    });
  }

  function handleMainCategoryChange(nextCatId: string) {
    setSelectedCategoryId(nextCatId);
    if (!nextCatId) {
      setSelectedSubcategoryId('');
      return;
    }
    const cat = MAIN_CATEGORIES.find((c) => c.id === nextCatId);
    if (cat) {
      const mappedGroup = mapCategoryGroupToLedgerGroup(cat.group);
      setTxMode(mappedGroup === 'income' ? 'income' : 'expense');
      updateGroupWithBucket(mappedGroup);
      if (cat.subcategories.length === 1) {
        setSelectedSubcategoryId(cat.subcategories[0].id);
      } else {
        setSelectedSubcategoryId('');
      }
    } else {
      setSelectedSubcategoryId('');
    }
  }

  const parsedAmount = parseNumberInput(amountStr);
  const canSubmit =
    parsedAmount > 0 &&
    date.length === 10 &&
    !saving &&
    (txMode === 'transfer'
      ? fromAccountId !== toAccountId
      : pickerMode === 'existing'
      ? Boolean(selectedExistingItem)
      : Boolean(selectedCategory && selectedSubcategory));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    try {
      let payload: TransactionFormPayload | null = null;

      if (txMode === 'transfer') {
        const isAtm =
          fromAccountId === ACCOUNT_ID_DEBIT && toAccountId === ACCOUNT_ID_CASH;
        const isRepay = toAccountId === ACCOUNT_ID_CREDIT;
        payload = {
          lineItemId: 'internal_transfer',
          group: 'variable',
          bucket: 'living',
          status: 'cleared',
          accountId: fromAccountId,
          isTransfer: true,
          toAccountId,
          amount: parsedAmount,
          note,
          date,
          subcategoryNameEn: isAtm
            ? 'ATM Cash Withdrawal'
            : isRepay
            ? 'Credit Card Repayment'
            : 'Internal Transfer',
          subcategoryNameBg: isAtm
            ? 'Теглене на кеш от карта'
            : isRepay
            ? 'Погасяване на кредитна карта'
            : 'Вътрешен трансфер',
        };
      } else if (pickerMode === 'existing' && selectedExistingItem) {
        const cat = resolveItemMainCategory(selectedExistingItem);
        const subMatch = findSubcategoryById(selectedExistingItem.subcategoryId);
        payload = {
          lineItemId: selectedExistingItem.id,
          group,
          bucket,
          status,
          accountId,
          amount: parsedAmount,
          note,
          date,
          categoryId: (subMatch?.category || cat).id,
          subcategoryId: subMatch?.subcategory.id || selectedExistingItem.subcategoryId,
          subcategoryNameEn: selectedExistingItem.labelEn || subMatch?.subcategory.name,
          subcategoryNameBg: selectedExistingItem.labelBg || subMatch?.subcategory.nameBg,
        };
      } else if (selectedCategory && selectedSubcategory) {
        if (matchedExistingFromTaxonomy) {
          payload = {
            lineItemId: matchedExistingFromTaxonomy.id,
            group,
            bucket,
            status,
            accountId,
            amount: parsedAmount,
            note,
            date,
            categoryId: selectedCategory.id,
            subcategoryId: selectedSubcategory.id,
            subcategoryNameEn: selectedSubcategory.name,
            subcategoryNameBg: selectedSubcategory.nameBg,
          };
        } else {
          payload = {
            group,
            bucket,
            status,
            accountId,
            amount: parsedAmount,
            note,
            date,
            categoryId: selectedCategory.id,
            subcategoryId: selectedSubcategory.id,
            subcategoryNameEn: selectedSubcategory.name,
            subcategoryNameBg: selectedSubcategory.nameBg,
            newItem: {
              labelEn: selectedSubcategory.name,
              labelBg: selectedSubcategory.nameBg,
              categoryId: selectedCategory.id,
              subcategoryId: selectedSubcategory.id,
            },
          };
        }
      }

      if (!payload) return;

      if (editingTx) {
        await onUpdateTransaction(editingTx, payload);
        onNotify(t.toastTxUpdated);
      } else {
        await onLogTransaction(payload);
        onNotify(t.toastEntrySaved);
      }
      resetForm();
    } finally {
      setSaving(false);
    }
  }

  function handleExportCsv() {
    const header = [
      'Date',
      'Time',
      'Section',
      'Account',
      'TransferTo',
      'Bucket',
      'Status',
      'MainCategory',
      'Item',
      'AmountEUR',
      'Note',
    ];
    const rows = filteredTransactions.map((tx) => {
      const meta = resolveTxMeta(tx);
      const catName = meta.mainCat ? getMainCategoryName(meta.mainCat, lang) : '';
      const signed = tx.isTransfer
        ? tx.amount.toFixed(2)
        : tx.group === 'income'
        ? tx.amount.toFixed(2)
        : (-tx.amount).toFixed(2);
      return [
        tx.date,
        tx.time || '',
        tx.isTransfer ? 'transfer' : tx.group,
        getAccountShortLabel(tx.accountId, lang),
        tx.isTransfer ? getAccountShortLabel(tx.toAccountId, lang) : '',
        tx.bucket ?? deriveMoneyBucket(tx.group),
        tx.status ?? 'cleared',
        `"${catName.replace(/"/g, '""')}"`,
        `"${meta.title.replace(/"/g, '""')}"`,
        signed,
        `"${(tx.note || '').replace(/"/g, '""')}"`,
      ];
    });
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cashflow-transactions-${month.monthKey}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify(t.toastExported);
  }

  const hasActiveFilters =
    typeFilter !== 'all' ||
    accountFilter !== 'all' ||
    categoryFilter !== 'all' ||
    dayFilter !== '' ||
    searchQuery.trim() !== '';

  function renderTransactionRow(tx: TransactionEntry) {
    const meta = resolveTxMeta(tx);
    const isEditingThis = editingTx?.id === tx.id;
    const txStatus: TransactionStatus = tx.status ?? 'cleared';
    const txBucket: MoneyBucket = tx.bucket ?? deriveMoneyBucket(tx.group);
    const txAccountType = getAccountTypeById(tx.accountId);

    const accountBadgeStyle =
      txAccountType === 'credit'
        ? 'border-[#77216F]/30 bg-[#77216F]/10 text-[#77216F] dark:border-[#D47CD0]/35 dark:bg-[#D47CD0]/15 dark:text-[#D47CD0]'
        : txAccountType === 'cash'
        ? 'border-[#0E8420]/30 bg-[#0E8420]/10 text-[#0E8420] dark:border-[#26A269]/35 dark:bg-[#26A269]/15 dark:text-[#26A269]'
        : 'border-[#DEDAD6] bg-[#F5F3F1] text-[#2B2929] dark:border-[#3D3D3D] dark:bg-[#1E1E1E] dark:text-[#DEDDDA]';

    return (
      <div
        key={tx.id}
        className={`px-3.5 sm:px-5 py-3 sm:py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 transition-colors ${
          isEditingThis
            ? 'bg-[#E95420]/8 dark:bg-[#E95420]/15'
            : 'hover:bg-[#F7F6F5] dark:hover:bg-[#333333]'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2 sm:justify-start sm:items-center min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              {tx.isTransfer ? (
                <ArrowLeftRight className="w-3.5 h-3.5 text-[#3584E4] shrink-0" />
              ) : meta.mainCat ? (
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: meta.mainCat.color }}
                  title={getMainCategoryName(meta.mainCat, lang)}
                />
              ) : null}

              <p className="text-sm font-medium truncate">{meta.title}</p>

              {/* Desktop inline account badge */}
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium shrink-0 ${accountBadgeStyle}`}
              >
                {renderAccountIcon(tx.accountId, 'w-3 h-3 shrink-0')}
                <span>
                  {tx.isTransfer
                    ? `${getAccountShortLabel(tx.accountId, lang)} → ${getAccountShortLabel(tx.toAccountId, lang)}`
                    : getAccountShortLabel(tx.accountId, lang)}
                </span>
              </span>

              {tx.isTransfer && (
                <span className="hidden sm:inline px-1.5 py-0.5 rounded-sm bg-[#3584E4]/12 text-[#3584E4] text-[10px] font-semibold uppercase tracking-wide shrink-0">
                  {t.txTransferBadge}
                </span>
              )}
            </div>

            {/* Mobile top-right amount */}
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
                : '-'}
              {formatEUR(tx.amount, lang)}
            </span>
          </div>

          <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] truncate mt-0.5 pl-4.5 sm:pl-0">
            {sortBy === 'highest' && (
              <>
                <span className="font-mono tabular-nums">{tx.date}</span>
                <span aria-hidden="true"> · </span>
              </>
            )}
            {tx.time && (
              <>
                <span className="font-mono tabular-nums">{tx.time}</span>
                <span aria-hidden="true"> · </span>
              </>
            )}
            {!tx.isTransfer && meta.mainCat && (
              <>
                <span>{getMainCategoryName(meta.mainCat, lang)}</span>
                <span aria-hidden="true"> · </span>
              </>
            )}
            {!tx.isTransfer && (
              <>
                <span className="hidden sm:inline">
                  {getGroupTitle(tx.group, lang)}
                  <span aria-hidden="true"> · </span>
                </span>
                <span>{getBucketLabel(txBucket)}</span>
              </>
            )}
            {tx.note && (
              <>
                {!tx.isTransfer && <span aria-hidden="true"> · </span>}
                <span>{tx.note}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-1.5 sm:gap-2 shrink-0 pl-4.5 sm:pl-0">
          {/* Mobile account + transfer badge on bottom row */}
          <div className="flex sm:hidden items-center gap-1.5 min-w-0">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium shrink-0 ${accountBadgeStyle}`}
            >
              {renderAccountIcon(tx.accountId, 'w-3 h-3 shrink-0')}
              <span>
                {tx.isTransfer
                  ? `${getAccountShortLabel(tx.accountId, lang)} → ${getAccountShortLabel(tx.toAccountId, lang)}`
                  : getAccountShortLabel(tx.accountId, lang)}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {onToggleStatus && !tx.isTransfer && (
              <button
                type="button"
                onClick={async () => {
                  await onToggleStatus(tx);
                  onNotify(t.toastTxStatusToggled);
                }}
                className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 rounded-lg sm:rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                  txStatus === 'cleared'
                    ? 'border-[#0E8420]/30 bg-[#0E8420]/10 text-[#0E8420] dark:border-[#26A269]/40 dark:bg-[#26A269]/15 dark:text-[#26A269] hover:bg-[#0E8420]/20'
                    : 'border-[#E99002]/40 bg-[#E99002]/12 text-[#B86E00] dark:border-[#F5A623]/40 dark:bg-[#F5A623]/15 dark:text-[#F5A623] hover:bg-[#E99002]/20'
                }`}
                title={t.forecastStatusToggleHint}
              >
                {txStatus === 'cleared' ? t.txStatusCleared : t.txStatusUpcoming}
              </button>
            )}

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
                : '-'}
              {formatEUR(tx.amount, lang)}
            </span>

            <button
              type="button"
              onClick={() => startEditing(tx)}
              className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-lg flex items-center justify-center text-[#77767B] hover:text-[#2B2929] dark:hover:text-white hover:bg-[#EFECE8] dark:hover:bg-[#383838] transition-colors cursor-pointer"
              aria-label={t.txEditBtn}
              title={t.txEditBtn}
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={async () => {
                await onDeleteTransaction(tx);
                if (editingTx?.id === tx.id) resetForm();
                onNotify(t.toastEntryRemoved);
              }}
              className="min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-lg flex items-center justify-center text-[#77767B] hover:text-[#C7162B] dark:hover:text-[#FF7B89] hover:bg-[#EFECE8] dark:hover:bg-[#383838] transition-colors cursor-pointer"
              aria-label={t.deleteConfirm}
              title={t.deleteConfirm}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg font-bold">{t.txTabTitle}</h2>
            <span className="text-xs text-[#5E5C64] dark:text-[#9A9996]">
              · {formatMonthTitle(month.monthKey, lang)} ·{' '}
              <span className="font-mono tabular-nums">{transactions.length}</span>{' '}
              {transactions.length === 1 ? t.txEntrySingular : t.txEntriesCount}
            </span>
          </div>
          <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] mt-0.5">{t.txTabSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenJsonImport && (
            <button
              type="button"
              onClick={onOpenJsonImport}
              className="min-h-[38px] px-3.5 py-2 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>{t.jsonImportBtn}</span>
            </button>
          )}

          {onOpenStatementImport && (
            <button
              type="button"
              onClick={onOpenStatementImport}
              className="min-h-[38px] px-3.5 py-2 rounded-lg border border-[#E95420]/40 bg-[#E95420]/10 text-[#E95420] text-xs font-semibold flex items-center gap-2 hover:bg-[#E95420]/18 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>{lang === 'bg' ? 'Импорт (••1771)' : 'Import (••1771)'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredTransactions.length === 0}
            className="min-h-[38px] px-3.5 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#2C2C2C] text-xs font-medium flex items-center gap-2 hover:bg-[#F5F3F1] dark:hover:bg-[#383838] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#E95420]" />
            <span>{t.txExportCsv}</span>
          </button>
        </div>
      </section>

      {/* 4-Column Summary KPI Strip (2x2 compact on mobile, 4-col on xl+) */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-3.5 sm:p-5 min-w-0">
          <div className="flex items-center justify-between gap-1.5 mb-1.5 sm:mb-2">
            <span className="text-[11px] sm:text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] truncate">
              {t.txDailyIncome}
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#0E8420] dark:text-[#26A269] shrink-0" />
          </div>
          <p className="font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight text-[#0E8420] dark:text-[#26A269] truncate">
            +{formatEUR(summary.income, lang)}
          </p>
          <p className="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-[#F0EDE9] dark:border-[#3A3A3A] text-[11px] sm:text-xs text-[#5E5C64] dark:text-[#9A9996] font-mono tabular-nums">
            {summary.incomeCount}{' '}
            {summary.incomeCount === 1 ? t.txEntrySingular : t.txEntriesCount}
          </p>
        </div>

        <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-3.5 sm:p-5 min-w-0">
          <div className="flex items-center justify-between gap-1.5 mb-1.5 sm:mb-2">
            <span className="text-[11px] sm:text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] truncate">
              {t.txDailyExpenses}
            </span>
            <ArrowDownRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#E95420] shrink-0" />
          </div>
          <p className="font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight truncate">
            {formatEUR(summary.totalExpenses, lang)}
          </p>
          <p className="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-[#F0EDE9] dark:border-[#3A3A3A] text-[11px] sm:text-xs text-[#5E5C64] dark:text-[#9A9996] font-mono tabular-nums truncate">
            {summary.expenseCount}{' '}
            {summary.expenseCount === 1 ? t.txEntrySingular : t.txEntriesCount}
          </p>
        </div>

        <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-3.5 sm:p-5 min-w-0">
          <div className="flex items-center justify-between gap-1.5 mb-1.5 sm:mb-2">
            <span className="text-[11px] sm:text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] truncate">
              {t.txVaultDeposits}
            </span>
            <PiggyBank className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#77216F] dark:text-[#D47CD0] shrink-0" />
          </div>
          <p className="font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight text-[#77216F] dark:text-[#D47CD0] truncate">
            {formatEUR(summary.savings, lang)}
          </p>
          <p className="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-[#F0EDE9] dark:border-[#3A3A3A] text-[11px] sm:text-xs text-[#5E5C64] dark:text-[#9A9996] font-mono tabular-nums">
            {summary.savingsCount}{' '}
            {summary.savingsCount === 1 ? t.txEntrySingular : t.txEntriesCount}
          </p>
        </div>

        <div className="bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl p-3.5 sm:p-5 min-w-0">
          <div className="flex items-center justify-between gap-1.5 mb-1.5 sm:mb-2">
            <span className="text-[11px] sm:text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] truncate">
              {t.txNetFlow}
            </span>
            <span
              className={`text-[11px] sm:text-xs font-bold shrink-0 ${
                summary.net < 0
                  ? 'text-[#C7162B] dark:text-[#FF7B89]'
                  : 'text-[#0E8420] dark:text-[#26A269]'
              }`}
            >
              {summary.net < 0 ? t.deficit : t.surplus}
            </span>
          </div>
          <p
            className={`font-mono tabular-nums text-lg sm:text-2xl font-bold tracking-tight truncate ${
              summary.net < 0 ? 'text-[#C7162B] dark:text-[#FF7B89]' : ''
            }`}
          >
            {formatEUR(summary.net, lang)}
          </p>
          <p className="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-[#F0EDE9] dark:border-[#3A3A3A] text-[11px] sm:text-xs text-[#5E5C64] dark:text-[#9A9996] truncate">
            {formatMonthTitle(month.monthKey, lang)}
          </p>
        </div>
      </section>

      {/* Main Split: Left Composer Window (collapsible on mobile/tablet) + Right Daily Grouped Timeline */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-6 items-start">
        {/* Left Composer Card */}
        <div className="xl:col-span-4 bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl overflow-hidden">
          <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold">
              {editingTx ? t.txEditTitle : t.txAddTitle}
            </h3>
            <div className="flex items-center gap-2">
              {editingTx && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-[#5E5C64] hover:text-[#2B2929] dark:text-[#9A9996] dark:hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{t.cancel}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setMobileComposerOpen((prev) => !prev)}
                className="xl:hidden min-h-[36px] px-3 rounded-lg bg-[#E95420] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {mobileComposerOpen ? (
                  <>
                    <X className="w-3.5 h-3.5" />
                    <span>{t.txHideComposer}</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t.txShowComposer}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className={mobileComposerOpen ? 'block' : 'hidden xl:block'}>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {/* Primary 3-Tab Mode Selector: Expense | Income | Transfer */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#F5F3F1] dark:bg-[#1B1B1B]">
              <button
                type="button"
                onClick={() => handleModeSwitch('expense')}
                className={`min-h-[36px] px-2 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  txMode === 'expense'
                    ? 'bg-[#E95420] text-white'
                    : 'text-[#5E5C64] dark:text-[#9A9996] hover:text-[#2B2929] dark:hover:text-white'
                }`}
              >
                {t.txModeExpense}
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('income')}
                className={`min-h-[36px] px-2 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  txMode === 'income'
                    ? 'bg-[#0E8420] text-white'
                    : 'text-[#5E5C64] dark:text-[#9A9996] hover:text-[#2B2929] dark:hover:text-white'
                }`}
              >
                {t.txModeIncome}
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('transfer')}
                className={`min-h-[36px] px-2 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  txMode === 'transfer'
                    ? 'bg-[#3584E4] text-white'
                    : 'text-[#5E5C64] dark:text-[#9A9996] hover:text-[#2B2929] dark:hover:text-white'
                }`}
              >
                {t.txModeTransfer}
              </button>
            </div>

            {txMode === 'transfer' ? (
              <div className="space-y-4">
                {/* Transfer Quick Templates */}
                <div>
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1.5">
                    {t.txTransferTemplates}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => applyTransferTemplate('atm')}
                      className="min-h-[38px] px-3 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] hover:border-[#3584E4] text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Banknote className="w-3.5 h-3.5 text-[#0E8420] dark:text-[#26A269] shrink-0" />
                        <span className="truncate">{t.txTemplateAtm}</span>
                      </span>
                      <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] shrink-0">
                        {t.accountDebitShort} → {t.accountCashShort}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTransferTemplate('repay')}
                      className="min-h-[38px] px-3 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] hover:border-[#3584E4] text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <CreditCard className="w-3.5 h-3.5 text-[#77216F] dark:text-[#D47CD0] shrink-0" />
                        <span className="truncate">{t.txTemplateCardRepay}</span>
                      </span>
                      <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] shrink-0">
                        {t.accountDebitShort} → {t.accountCreditShort}
                      </span>
                    </button>
                  </div>
                </div>

                {/* From Account */}
                <div>
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1.5">
                    {t.txFromAccountLabel}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ACCOUNT_OPTIONS.map(({ id, short, Icon }) => {
                      const selected = fromAccountId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            setFromAccountId(id);
                            if (toAccountId === id) {
                              const fallback = ACCOUNT_OPTIONS.find((o) => o.id !== id);
                              if (fallback) setToAccountId(fallback.id);
                            }
                          }}
                          className={`min-h-[38px] px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            selected
                              ? 'border-[#3584E4] bg-[#3584E4]/12 text-[#3584E4]'
                              : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{short}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* To Account */}
                <div>
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1.5">
                    {t.txToAccountLabel}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ACCOUNT_OPTIONS.map(({ id, short, Icon }) => {
                      const selected = toAccountId === id;
                      const disabled = fromAccountId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={disabled}
                          onClick={() => setToAccountId(id)}
                          className={`min-h-[38px] px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-35 cursor-pointer ${
                            selected
                              ? 'border-[#3584E4] bg-[#3584E4]/12 text-[#3584E4]'
                              : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{short}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-lg border border-[#3584E4]/25 bg-[#3584E4]/8 px-3 py-2 text-[11px] text-[#3584E4] leading-relaxed">
                  {t.txTransferExcludedHint}
                </div>
              </div>
            ) : (
              <>
                {/* Expense Sub-Group Toggle (Variable / Bills / Savings) */}
                {txMode === 'expense' && (
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#F5F3F1] dark:bg-[#1B1B1B]">
                    {EXPENSE_GROUPS.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => updateGroupWithBucket(g)}
                        className={`min-h-[34px] px-2 py-1 rounded-md text-xs font-medium transition-colors truncate cursor-pointer ${
                          group === g
                            ? g === 'savings'
                              ? 'bg-[#77216F] text-white'
                              : 'bg-[#E95420] text-white'
                            : 'text-[#5E5C64] dark:text-[#9A9996] hover:text-[#2B2929] dark:hover:text-white'
                        }`}
                      >
                        {getGroupTitle(g, lang)}
                      </button>
                    ))}
                  </div>
                )}

                {/* Payment Account Selector */}
                <div>
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1.5">
                    {t.txAccountLabel}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ACCOUNT_OPTIONS.map(({ id, short, Icon }) => {
                      const selected = accountId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setAccountId(id)}
                          className={`min-h-[38px] px-2 py-1.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            selected
                              ? 'border-[#E95420] bg-[#E95420]/10 text-[#E95420]'
                              : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC] hover:text-[#2B2929] dark:hover:text-white'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{short}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Search EN/BG Subcategories */}
                <div>
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#77767B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={taxonomySearch}
                      onChange={(e) => setTaxonomySearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && searchMatches.length > 0) {
                          e.preventDefault();
                          applySubcategory(
                            searchMatches[0].category,
                            searchMatches[0].subcategory
                          );
                        }
                      }}
                      placeholder={t.searchCategoriesPlaceholder}
                      className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-xs focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                    />
                  </div>

                  {searchMatches.length > 0 && (
                    <div className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] divide-y divide-[#ECE9E6] dark:divide-[#2F2F2F]">
                      {searchMatches.map(({ category, subcategory }) => (
                        <button
                          key={subcategory.id}
                          type="button"
                          onClick={() => applySubcategory(category, subcategory)}
                          className="w-full px-3 py-2 text-left hover:bg-[#F5F3F1] dark:hover:bg-[#2C2C2C] flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: category.color }}
                            />
                            <span className="font-medium truncate">
                              {getSubcategoryName(subcategory, lang)}
                            </span>
                          </div>
                          <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] shrink-0">
                            {getMainCategoryName(category, lang)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Picker Mode Switch: All Categories vs Month Lines */}
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F5F3F1] dark:bg-[#1B1B1B]">
                  <button
                    type="button"
                    onClick={() => setPickerMode('taxonomy')}
                    className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      pickerMode === 'taxonomy'
                        ? 'bg-white dark:bg-[#383838] text-[#2B2929] dark:text-white shadow-xs'
                        : 'text-[#5E5C64] dark:text-[#9A9996]'
                    }`}
                  >
                    {t.quickEntryModeTaxonomy}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerMode('existing')}
                    className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      pickerMode === 'existing'
                        ? 'bg-white dark:bg-[#383838] text-[#2B2929] dark:text-white shadow-xs'
                        : 'text-[#5E5C64] dark:text-[#9A9996]'
                    }`}
                  >
                    {t.quickEntryModeExisting}
                  </button>
                </div>

                {pickerMode === 'taxonomy' ? (
                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                        {t.mainCategoryLabel}
                      </label>
                      <div className="relative flex items-center">
                        {selectedCategory && (
                          <span
                            className="w-2.5 h-2.5 rounded-xs absolute left-3 pointer-events-none"
                            style={{ backgroundColor: selectedCategory.color }}
                          />
                        )}
                        <select
                          value={selectedCategoryId}
                          onChange={(e) => handleMainCategoryChange(e.target.value)}
                          className={`w-full min-h-[42px] pr-3 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420] ${
                            selectedCategory ? 'pl-8' : 'pl-3'
                          }`}
                        >
                          <option value="">{t.mainCategoryLabel}...</option>
                          {orderedCategories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {getMainCategoryName(cat, lang)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                        {t.subcategoryLabel}
                      </label>
                      <select
                        value={selectedSubcategoryId}
                        disabled={!selectedCategory}
                        onChange={(e) => {
                          setSelectedSubcategoryId(e.target.value);
                          if (e.target.value) {
                            requestAnimationFrame(() => amountInputRef.current?.focus());
                          }
                        }}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420] disabled:opacity-50"
                      >
                        <option value="">{t.selectSubcategoryPrompt}</option>
                        {(selectedCategory?.subcategories || []).map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            {getSubcategoryName(sub, lang)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedCategory && selectedSubcategory && (
                      <div className="rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1F1F1F] px-3 py-2 space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs font-medium">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: selectedCategory.color }}
                          />
                          <span className="text-[#5E5C64] dark:text-[#9A9996] truncate">
                            {getMainCategoryName(selectedCategory, lang)}
                          </span>
                          <ChevronRight className="w-3.5 h-3.5 text-[#77767B] shrink-0" />
                          <span className="truncate">
                            {getSubcategoryName(selectedSubcategory, lang)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] font-mono tabular-nums truncate">
                          {matchedExistingFromTaxonomy
                            ? `${t.quickEntryMatchedExisting}: ${getItemLabel(matchedExistingFromTaxonomy, lang)}`
                            : `${t.quickEntryWillCreate}: ${getSubcategoryName(selectedSubcategory, lang)}`}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                      {t.entryCategory}
                    </label>
                    <select
                      value={lineItemId}
                      onChange={(e) => setLineItemId(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                    >
                      {filteredItemsForGroup.map((item) => (
                        <option key={item.id} value={item.id}>
                          {getItemLabel(item, lang)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Forecast Status (Cleared / Upcoming) & Virtual Bucket */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                      {t.txStatusLabel}
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F5F3F1] dark:bg-[#1B1B1B]">
                      <button
                        type="button"
                        onClick={() => setStatus('cleared')}
                        className={`min-h-[34px] px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          status === 'cleared'
                            ? 'bg-[#0E8420] text-white'
                            : 'text-[#5E5C64] dark:text-[#9A9996]'
                        }`}
                      >
                        {t.txStatusCleared}
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatus('upcoming')}
                        className={`min-h-[34px] px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                          status === 'upcoming'
                            ? 'bg-[#E99002] text-white'
                            : 'text-[#5E5C64] dark:text-[#9A9996]'
                        }`}
                      >
                        {t.txStatusUpcoming}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="tx-bucket"
                      className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1"
                    >
                      {t.txBucketLabel}
                    </label>
                    <select
                      id="tx-bucket"
                      value={bucket}
                      onChange={(e) => {
                        setBucket(e.target.value as MoneyBucket);
                        setBucketManual(true);
                      }}
                      className="w-full min-h-[42px] px-3 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                    >
                      <option value="living">{t.bucketLiving}</option>
                      <option value="bills">{t.bucketBills}</option>
                      <option value="savings">{t.bucketSavings}</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            {/* Amount + Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="tx-amount"
                  className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1"
                >
                  {t.entryAmount}
                </label>
                <input
                  ref={amountInputRef}
                  id="tx-amount"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-base font-bold focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="tx-date"
                    className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]"
                  >
                    {t.entryDate}
                  </label>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDate(getTodayISO())}
                      className="text-[#E95420] hover:underline cursor-pointer"
                    >
                      {t.txTodayBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDate(getYesterdayISO())}
                      className="text-[#5E5C64] dark:text-[#9A9996] hover:underline cursor-pointer"
                    >
                      {t.txYesterdayBtn}
                    </button>
                  </div>
                </div>
                <input
                  id="tx-date"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                />
              </div>
            </div>

            {/* Note */}
            <div>
              <label
                htmlFor="tx-note"
                className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1"
              >
                {t.entryNote}
              </label>
              <input
                id="tx-note"
                type="text"
                maxLength={180}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  txMode === 'transfer'
                    ? t.txTransferNotePlaceholder
                    : t.entryNotePlaceholder
                }
                className="w-full min-h-[42px] px-3.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420]"
              />
            </div>

            <button
              type="submit"
              disabled={!canSubmit}
              className={`w-full min-h-[44px] px-4 py-2 rounded-lg text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer ${
                txMode === 'transfer'
                  ? 'bg-[#3584E4] hover:bg-[#286EC4]'
                  : txMode === 'income'
                  ? 'bg-[#0E8420] hover:bg-[#0B6B19]'
                  : 'bg-[#E95420] hover:bg-[#D34615]'
              }`}
            >
              {txMode === 'transfer' ? (
                <ArrowLeftRight className="w-4 h-4" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>{saving ? t.saving : editingTx ? t.txUpdateBtn : t.saveEntry}</span>
            </button>
          </form>
          </div>
        </div>

        {/* Right Daily Activity Timeline Window */}
        <div className="xl:col-span-8 bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl overflow-hidden">
          {/* Toolbar */}
          <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-4 sm:px-5 py-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0">
                {/* Type Filter */}
                <div className="flex items-center p-0.5 rounded-lg bg-[#E6E3DF] dark:bg-[#1B1B1B] overflow-x-auto scrollbar-none flex-nowrap">
                  {(['all', 'expenses', 'income', 'savings', 'transfer'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTypeFilter(key)}
                      className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        typeFilter === key
                          ? 'bg-white dark:bg-[#383838] text-[#2B2929] dark:text-white shadow-xs'
                          : 'text-[#5E5C64] dark:text-[#9A9996]'
                      }`}
                    >
                      {key === 'all'
                        ? t.txFilterAll
                        : key === 'expenses'
                        ? t.txFilterExpenses
                        : key === 'income'
                        ? t.txFilterIncome
                        : key === 'savings'
                        ? t.txFilterSavings
                        : t.txFilterTransfer}
                    </button>
                  ))}
                </div>

                {/* Account Filter */}
                <div className="flex items-center p-0.5 rounded-lg bg-[#E6E3DF] dark:bg-[#1B1B1B] overflow-x-auto scrollbar-none flex-nowrap">
                  {(
                    [
                      { key: 'all', label: t.txFilterAll },
                      { key: ACCOUNT_ID_DEBIT, label: t.accountDebitShort },
                      { key: ACCOUNT_ID_CREDIT, label: t.accountCreditShort },
                      { key: ACCOUNT_ID_CASH, label: t.accountCashShort },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAccountFilter(opt.key)}
                      className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        accountFilter === opt.key
                          ? 'bg-white dark:bg-[#383838] text-[#E95420] shadow-xs'
                          : 'text-[#5E5C64] dark:text-[#9A9996]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'newest' | 'oldest' | 'highest')}
                aria-label="Sort transactions"
                className="min-h-[34px] px-2.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#E95420]"
              >
                <option value="newest">{t.txSortNewest}</option>
                <option value="oldest">{t.txSortOldest}</option>
                <option value="highest">{t.txSortHighest}</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-5 relative">
                <Search className="w-3.5 h-3.5 text-[#77767B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.txSearchPlaceholder}
                  className="w-full min-h-[36px] pl-8 pr-3 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-xs focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                />
              </div>

              <div className="sm:col-span-4">
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label={t.mainCategoryLabel}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-xs focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                >
                  <option value="all">{t.txAllCategories}</option>
                  {MAIN_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {getMainCategoryName(cat, lang)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3 flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Calendar className="w-3.5 h-3.5 text-[#77767B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={dayFilter}
                    onChange={(e) => setDayFilter(e.target.value)}
                    aria-label={t.txFilterByDay}
                    className="w-full min-h-[36px] pl-8 pr-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-xs focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                  />
                </div>
                {dayFilter && (
                  <button
                    type="button"
                    onClick={() => setDayFilter('')}
                    className="min-h-[36px] min-w-[36px] rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] flex items-center justify-center text-[#5E5C64] hover:text-[#2B2929] dark:hover:text-white cursor-pointer"
                    aria-label={t.txClearDay}
                    title={t.txClearDay}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Content Area: Loading / Empty / Daily Timeline */}
          {loading ? (
            <div className="p-5 space-y-3 animate-pulse">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-14 rounded-lg bg-[#F5F3F1] dark:bg-[#1F1F1F]"
                />
              ))}
            </div>
          ) : transactions.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="font-display text-sm font-bold">{t.txEmptyTitle}</p>
              <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] max-w-md mx-auto">
                {t.txEmptyDesc}
              </p>
              <button
                type="button"
                onClick={() => {
                  setMobileComposerOpen(true);
                  requestAnimationFrame(() => searchInputRef.current?.focus());
                }}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t.txLogFirstBtn}</span>
              </button>
            </div>
          ) : filteredTransactions.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-[#5E5C64] dark:text-[#9A9996]">{t.txNoMatches}</p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setTypeFilter('all');
                    setAccountFilter('all');
                    setCategoryFilter('all');
                    setDayFilter('');
                    setSearchQuery('');
                  }}
                  className="min-h-[38px] px-4 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] text-xs font-medium hover:bg-[#F5F3F1] dark:hover:bg-[#383838] cursor-pointer"
                >
                  {t.txResetFilters}
                </button>
              )}
            </div>
          ) : groupedDays ? (
            <div className="divide-y divide-[#DEDAD6] dark:divide-[#3D3D3D]">
              {groupedDays.map((dayGroup) => (
                <div key={dayGroup.date}>
                  <div className="bg-[#FAF9F8] dark:bg-[#242424] px-4 sm:px-5 py-2.5 border-b border-[#ECE9E6] dark:border-[#353535] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-medium text-[#2B2929] dark:text-[#EEEEEC]">
                        {formatDayHeading(dayGroup.date, lang)}
                      </span>
                      <span className="text-[#5E5C64] dark:text-[#9A9996] font-mono tabular-nums">
                        · {dayGroup.items.length}{' '}
                        {dayGroup.items.length === 1 ? t.txEntrySingular : t.txEntriesCount}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                      {dayGroup.incomeTotal > 0 && (
                        <span className="text-[#0E8420] dark:text-[#26A269] font-medium">
                          +{formatEUR(dayGroup.incomeTotal, lang)}
                        </span>
                      )}
                      {dayGroup.outflowTotal > 0 && (
                        <span className="text-[#5E5C64] dark:text-[#C0BFBC] font-medium">
                          -{formatEUR(dayGroup.outflowTotal, lang)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-[#ECE9E6] dark:divide-[#3A3A3A]">
                    {dayGroup.items.map((tx) => renderTransactionRow(tx))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y divide-[#ECE9E6] dark:divide-[#3A3A3A]">
              {filteredTransactions.map((tx) => renderTransactionRow(tx))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
