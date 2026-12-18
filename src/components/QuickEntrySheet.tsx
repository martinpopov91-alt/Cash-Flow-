import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Banknote,
  Bus,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Coffee,
  CreditCard,
  Fuel,
  Landmark,
  Pill,
  Search,
  ShoppingBag,
  ShoppingCart,
  Utensils,
  X,
  Zap,
} from 'lucide-react';
import {
  BudgetGroup,
  BudgetLineItem,
  CategorySubitem,
  Language,
  MainCategory,
  MoneyBucket,
  TransactionStatus,
} from '../types/budget';
import {
  ACCOUNT_ID_CASH,
  ACCOUNT_ID_CREDIT,
  ACCOUNT_ID_DEBIT,
  ACCOUNT_ID_REVOLUT,
} from '../lib/accounts';
import { TRANSLATIONS, getGroupTitle, getItemLabel } from '../i18n/translations';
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
} from '../lib/calculations';
import { deriveMoneyBucket } from '../lib/cashFlowForecast';

interface QuickEntrySheetProps {
  isOpen: boolean;
  monthKey: string;
  items: BudgetLineItem[];
  lang: Language;
  initialGroup?: BudgetGroup;
  initialItemId?: string;
  onSave: (payload: {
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
  }) => Promise<void>;
  onClose: () => void;
}

type SheetMode = 'expense' | 'income' | 'transfer';

const GROUPS: BudgetGroup[] = ['variable', 'bills', 'savings', 'income'];
const QUICK_AMOUNTS = [5, 10, 20, 50];

function getYesterdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function QuickEntrySheet({
  isOpen,
  monthKey,
  items,
  lang,
  initialGroup = 'variable',
  initialItemId,
  onSave,
  onClose,
}: QuickEntrySheetProps) {
  const t = TRANSLATIONS[lang];
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<SheetMode>(
    initialGroup === 'income' ? 'income' : 'expense'
  );
  const [pickerMode, setPickerMode] = useState<'existing' | 'taxonomy'>(
    initialItemId ? 'existing' : 'taxonomy'
  );
  const [showMoreOptions, setShowMoreOptions] = useState(false);

  const [group, setGroup] = useState<BudgetGroup>(initialGroup);
  const [bucket, setBucket] = useState<MoneyBucket>(() => deriveMoneyBucket(initialGroup));
  const [bucketManual, setBucketManual] = useState<boolean>(false);
  const [status, setStatus] = useState<TransactionStatus>('cleared');
  const [accountId, setAccountId] = useState<string>(ACCOUNT_ID_DEBIT);
  const [fromAccountId, setFromAccountId] = useState<string>(ACCOUNT_ID_DEBIT);
  const [toAccountId, setToAccountId] = useState<string>(ACCOUNT_ID_CASH);
  const [lineItemId, setLineItemId] = useState<string>(initialItemId || '');

  // Cascading taxonomy picker state
  const [taxonomySearch, setTaxonomySearch] = useState<string>('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>('');

  const [amountStr, setAmountStr] = useState<string>('');
  const [date, setDate] = useState<string>(() => getDefaultDateForMonth(monthKey));
  const [note, setNote] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const todayISO = useMemo(() => getTodayISO(), []);
  const yesterdayISO = useMemo(() => getYesterdayISO(), []);

  const quickExpenseChips = useMemo(
    () => [
      { subId: 'sub_groceries', label: t.quickChipGroceries, Icon: ShoppingCart },
      { subId: 'sub_rest_fastfood', label: t.quickChipDining, Icon: Utensils },
      { subId: 'sub_bar_cafe', label: t.quickChipCafe, Icon: Coffee },
      { subId: 'sub_fuel', label: t.quickChipFuel, Icon: Fuel },
      { subId: 'sub_drugstore_chemist', label: t.quickChipPharmacy, Icon: Pill },
      { subId: 'sub_clothes_footwear', label: t.quickChipShopping, Icon: ShoppingBag },
      { subId: 'sub_energy_utilities', label: t.quickChipUtilities, Icon: Zap },
      { subId: 'sub_public_transport', label: t.quickChipTransport, Icon: Bus },
    ],
    [t]
  );

  const quickIncomeChips = useMemo(
    () => [
      { subId: 'sub_inc_wage_invoices', label: lang === 'bg' ? 'Заплата' : 'Salary' },
      { subId: 'sub_inc_refunds', label: lang === 'bg' ? 'Възстановени' : 'Refund' },
      { subId: 'sub_inc_gifts', label: lang === 'bg' ? 'Подарък' : 'Gift' },
      { subId: 'sub_inc_sale', label: lang === 'bg' ? 'Продажба' : 'Sale' },
    ],
    [lang]
  );

  const filteredItems = useMemo(
    () => items.filter((item) => item.group === group),
    [items, group]
  );

  const selectedExistingItem = useMemo(
    () => filteredItems.find((i) => i.id === lineItemId) || null,
    [filteredItems, lineItemId]
  );

  const selectedExistingTaxonomy = useMemo(() => {
    if (!selectedExistingItem) return null;
    const cat = resolveItemMainCategory(selectedExistingItem);
    const subMatch = findSubcategoryById(selectedExistingItem.subcategoryId);
    return {
      category: subMatch?.category || cat,
      subcategory: subMatch?.subcategory || null,
    };
  }, [selectedExistingItem]);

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
      if (mode === 'income' && cat.group !== 'income') continue;
      if (mode === 'expense' && cat.group === 'income') continue;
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
  }, [taxonomySearch, mode]);

  const matchedExistingFromTaxonomy = useMemo(() => {
    if (!selectedSubcategory) return null;
    return (
      items.find(
        (i) =>
          i.subcategoryId === selectedSubcategory.id ||
          i.labelEn.toLowerCase() === selectedSubcategory.name.toLowerCase() ||
          i.labelBg.toLowerCase() === selectedSubcategory.nameBg.toLowerCase()
      ) || null
    );
  }, [items, selectedSubcategory]);

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialGroup === 'income' ? 'income' : 'expense');
    setPickerMode(initialItemId ? 'existing' : 'taxonomy');
    setShowMoreOptions(Boolean(initialItemId));
    setGroup(initialGroup);
    setBucket(deriveMoneyBucket(initialGroup));
    setBucketManual(false);
    setStatus('cleared');
    setAccountId(ACCOUNT_ID_DEBIT);
    setFromAccountId(ACCOUNT_ID_DEBIT);
    setToAccountId(ACCOUNT_ID_CASH);
    setDate(getDefaultDateForMonth(monthKey));
    setAmountStr('');
    setNote('');
    setTaxonomySearch('');

    if (initialItemId) {
      const target = items.find((i) => i.id === initialItemId);
      if (target) {
        const cat = resolveItemMainCategory(target);
        setSelectedCategoryId(cat.id);
        setSelectedSubcategoryId(target.subcategoryId || '');
      } else {
        setSelectedCategoryId('');
        setSelectedSubcategoryId('');
      }
    } else if (initialGroup === 'income') {
      setSelectedCategoryId('cat_income');
      setSelectedSubcategoryId('sub_inc_wage_invoices');
    } else {
      setSelectedCategoryId('');
      setSelectedSubcategoryId('');
    }

    const focusTimer = window.setTimeout(() => {
      amountInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(focusTimer);
  }, [isOpen, initialGroup, initialItemId, monthKey, items]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialItemId && filteredItems.some((i) => i.id === initialItemId)) {
      setLineItemId(initialItemId);
    } else if (filteredItems.length > 0 && !filteredItems.some((i) => i.id === lineItemId)) {
      setLineItemId(filteredItems[0].id);
    } else if (filteredItems.length === 0) {
      setLineItemId('');
    }
  }, [isOpen, filteredItems, initialItemId, lineItemId]);

  if (!isOpen) return null;

  function updateGroupWithBucket(nextGroup: BudgetGroup) {
    setGroup(nextGroup);
    if (nextGroup === 'income') {
      setAccountId(ACCOUNT_ID_DEBIT);
    }
    if (!bucketManual) {
      setBucket(deriveMoneyBucket(nextGroup));
    }
  }

  function handleModeChange(nextMode: SheetMode) {
    setMode(nextMode);
    if (nextMode === 'income') {
      updateGroupWithBucket('income');
      setAccountId(ACCOUNT_ID_DEBIT);
      const incMatch = findSubcategoryById('sub_inc_wage_invoices');
      if (incMatch) {
        setPickerMode('taxonomy');
        setSelectedCategoryId(incMatch.category.id);
        setSelectedSubcategoryId(incMatch.subcategory.id);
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
    requestAnimationFrame(() => amountInputRef.current?.focus());
  }

  function handleQuickChipSubcategory(subId: string) {
    const match = findSubcategoryById(subId);
    if (!match) return;
    setPickerMode('taxonomy');
    setSelectedCategoryId(match.category.id);
    setSelectedSubcategoryId(match.subcategory.id);
    const mappedGroup = mapCategoryGroupToLedgerGroup(match.category.group);
    setMode(mappedGroup === 'income' ? 'income' : 'expense');
    updateGroupWithBucket(mappedGroup);
    setTaxonomySearch('');
  }

  function applySubcategory(cat: MainCategory, sub: CategorySubitem) {
    setPickerMode('taxonomy');
    setSelectedCategoryId(cat.id);
    setSelectedSubcategoryId(sub.id);
    const mappedGroup = mapCategoryGroupToLedgerGroup(cat.group);
    setMode(mappedGroup === 'income' ? 'income' : 'expense');
    updateGroupWithBucket(mappedGroup);
    setTaxonomySearch('');
    requestAnimationFrame(() => amountInputRef.current?.focus());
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
      setMode(mappedGroup === 'income' ? 'income' : 'expense');
      updateGroupWithBucket(mappedGroup);
      setSelectedSubcategoryId(
        cat.subcategories.length === 1 ? cat.subcategories[0].id : ''
      );
    } else {
      setSelectedSubcategoryId('');
    }
  }

  function addQuickAmount(delta: number) {
    const current = parseNumberInput(amountStr);
    const next = Math.max(0, current + delta);
    setAmountStr(Number.isInteger(next) ? String(next) : next.toFixed(2));
    amountInputRef.current?.focus();
  }

  const parsedAmount = parseNumberInput(amountStr);
  const canSubmit =
    parsedAmount > 0 &&
    date.length === 10 &&
    !saving &&
    (mode === 'transfer'
      ? fromAccountId !== toAccountId
      : pickerMode === 'existing'
      ? Boolean(selectedExistingItem)
      : Boolean(selectedCategory && selectedSubcategory));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    try {
      if (mode === 'transfer') {
        const isAtm =
          fromAccountId === ACCOUNT_ID_DEBIT && toAccountId === ACCOUNT_ID_CASH;
        const isRepay = toAccountId === ACCOUNT_ID_CREDIT;
        const isRevolut = toAccountId === ACCOUNT_ID_REVOLUT;
        await onSave({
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
            : isRevolut
            ? 'Revolut Top-up'
            : 'Internal Transfer',
          subcategoryNameBg: isAtm
            ? 'Теглене на кеш от карта'
            : isRepay
            ? 'Погасяване на кредитна карта'
            : isRevolut
            ? 'Захранване на Revolut'
            : 'Вътрешен трансфер',
        });
      } else if (pickerMode === 'existing' && selectedExistingItem) {
        const resolvedCat = selectedExistingTaxonomy?.category;
        const resolvedSub = selectedExistingTaxonomy?.subcategory;
        await onSave({
          lineItemId: selectedExistingItem.id,
          group,
          bucket,
          status,
          accountId,
          amount: parsedAmount,
          note,
          date,
          categoryId: resolvedCat?.id,
          subcategoryId: resolvedSub?.id || selectedExistingItem.subcategoryId,
          subcategoryNameEn: selectedExistingItem.labelEn || resolvedSub?.name,
          subcategoryNameBg: selectedExistingItem.labelBg || resolvedSub?.nameBg,
        });
      } else if (selectedCategory && selectedSubcategory) {
        if (matchedExistingFromTaxonomy) {
          await onSave({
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
          });
        } else {
          await onSave({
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
          });
        }
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const transferAccountOptions = [
    { id: ACCOUNT_ID_DEBIT, label: t.accountDebitShort, Icon: Landmark },
    { id: ACCOUNT_ID_CASH, label: t.accountCashShort, Icon: Banknote },
    { id: ACCOUNT_ID_CREDIT, label: t.accountCreditShort, Icon: CreditCard },
    { id: ACCOUNT_ID_REVOLUT, label: 'Revolut', Icon: ArrowLeftRight },
  ];

  const saveAccentClass =
    mode === 'transfer'
      ? 'bg-[#3584E4] hover:bg-[#286EC4]'
      : mode === 'income'
      ? 'bg-[#0E8420] hover:bg-[#0B6B19]'
      : 'bg-[#E95420] hover:bg-[#D34615]';

  const activeCategorySummary =
    pickerMode === 'existing' && selectedExistingItem
      ? getItemLabel(selectedExistingItem, lang)
      : selectedCategory && selectedSubcategory
      ? getSubcategoryName(selectedSubcategory, lang)
      : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-t-3xl sm:rounded-xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 bg-[#F7F6F5] dark:bg-[#242424] flex justify-center shrink-0">
          <span className="w-10 h-1.5 rounded-full bg-[#D0CBC5] dark:bg-[#4F4F4F]" />
        </div>

        {/* Sticky Sheet Header */}
        <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-4 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold truncate">
              {t.quickEntryTitle}
            </h3>
            <p className="text-[11px] text-[#5E5C64] dark:text-[#9A9996] truncate hidden sm:block">
              {t.quickEntrySubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-[#5E5C64] hover:bg-[#EAE6E1] dark:hover:bg-[#383838] cursor-pointer shrink-0"
            aria-label={t.cancel}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="overflow-y-auto flex-1 p-4 sm:p-5 space-y-4">
            {/* 1. Primary 3-Tab Mode Selector: Expense | Income | Transfer */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F5F3F1] dark:bg-[#1B1B1B]">
              {(
                [
                  { id: 'expense', label: t.txModeExpense, active: 'bg-[#E95420] text-white' },
                  { id: 'income', label: t.txModeIncome, active: 'bg-[#0E8420] text-white' },
                  { id: 'transfer', label: t.txModeTransfer, active: 'bg-[#3584E4] text-white' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleModeChange(tab.id)}
                  className={`min-h-[42px] px-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    mode === tab.id
                      ? tab.active
                      : 'text-[#5E5C64] dark:text-[#9A9996] hover:text-[#2B2929] dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* 2. Amount-First Hero Input + Quick Add Chips */}
            <div className="space-y-2">
              <div className="relative flex items-center">
                <span className="absolute left-4 font-mono text-2xl font-bold text-[#77767B] dark:text-[#9A9996] pointer-events-none select-none">
                  €
                </span>
                <input
                  ref={amountInputRef}
                  id="qe-amount"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="w-full min-h-[60px] pl-10 pr-16 rounded-2xl border-2 border-[#DEDAD6] dark:border-[#3D3D3D] focus:border-[#E95420] bg-[#FAF9F8] dark:bg-[#1B1B1B] font-mono tabular-nums text-3xl font-bold tracking-tight focus:outline-none transition-colors"
                />
                {amountStr && (
                  <button
                    type="button"
                    onClick={() => {
                      setAmountStr('');
                      amountInputRef.current?.focus();
                    }}
                    className="absolute right-2 min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#77767B] hover:bg-[#EAE6E1] dark:hover:bg-[#333333] cursor-pointer"
                    aria-label={t.jsonImportClearBtn}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {QUICK_AMOUNTS.map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    onClick={() => addQuickAmount(delta)}
                    className="min-h-[38px] rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#232323] hover:bg-[#F5F3F1] dark:hover:bg-[#333333] font-mono tabular-nums text-xs font-semibold text-[#2B2929] dark:text-[#EEEEEC] active:scale-[0.97] transition-all cursor-pointer"
                  >
                    +€{delta}
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Mode-Specific Quick Selection */}
            {mode === 'transfer' ? (
              <div className="space-y-3">
                {/* Quick Transfer Templates */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFromAccountId(ACCOUNT_ID_DEBIT);
                      setToAccountId(ACCOUNT_ID_CASH);
                      if (!note.trim()) setNote(t.txTemplateAtm);
                    }}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                      fromAccountId === ACCOUNT_ID_DEBIT && toAccountId === ACCOUNT_ID_CASH
                        ? 'border-[#3584E4] bg-[#3584E4]/10 text-[#3584E4]'
                        : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B]'
                    }`}
                  >
                    <Banknote className="w-4 h-4 shrink-0" />
                    <span className="truncate">{t.accountDebitShort} → {t.accountCashShort}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFromAccountId(ACCOUNT_ID_DEBIT);
                      setToAccountId(ACCOUNT_ID_CREDIT);
                      if (!note.trim()) setNote(t.txTemplateCardRepay);
                    }}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                      fromAccountId === ACCOUNT_ID_DEBIT && toAccountId === ACCOUNT_ID_CREDIT
                        ? 'border-[#3584E4] bg-[#3584E4]/10 text-[#3584E4]'
                        : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B]'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 shrink-0" />
                    <span className="truncate">{t.accountDebitShort} → {t.accountCreditShort}</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]">
                    {t.txFromAccountLabel}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {transferAccountOptions.slice(0, 3).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setFromAccountId(id);
                          if (toAccountId === id) {
                            const fallback = transferAccountOptions.find((o) => o.id !== id);
                            if (fallback) setToAccountId(fallback.id);
                          }
                        }}
                        className={`min-h-[44px] px-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          fromAccountId === id
                            ? 'border-[#3584E4] bg-[#3584E4]/12 text-[#3584E4]'
                            : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]">
                    {t.txToAccountLabel}
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {transferAccountOptions.map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        disabled={fromAccountId === id}
                        onClick={() => setToAccountId(id)}
                        className={`min-h-[44px] px-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-35 cursor-pointer ${
                          toAccountId === id
                            ? 'border-[#3584E4] bg-[#3584E4]/12 text-[#3584E4]'
                            : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* 1-Tap Frequent Category Chips */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]">
                      {t.quickEntryFrequentCategories}
                    </span>
                    {activeCategorySummary && (
                      <span className="text-[11px] font-semibold text-[#E95420] truncate max-w-[60%]">
                        {t.quickEntrySelectedCategory}: {activeCategorySummary}
                      </span>
                    )}
                  </div>

                  {mode === 'expense' ? (
                    <div className="grid grid-cols-4 gap-1.5">
                      {quickExpenseChips.map(({ subId, label, Icon }) => {
                        const selected =
                          pickerMode === 'taxonomy' && selectedSubcategoryId === subId;
                        return (
                          <button
                            key={subId}
                            type="button"
                            onClick={() => handleQuickChipSubcategory(subId)}
                            className={`min-h-[58px] px-1.5 py-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all active:scale-[0.97] cursor-pointer ${
                              selected
                                ? 'border-[#E95420] bg-[#E95420]/12 text-[#E95420]'
                                : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#FAF9F8] dark:bg-[#232323] text-[#2B2929] dark:text-[#DEDDDA] hover:bg-[#F0ECE8] dark:hover:bg-[#333333]'
                            }`}
                          >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="text-[11px] font-medium leading-tight truncate max-w-full">
                              {label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {quickIncomeChips.map(({ subId, label }) => {
                        const selected =
                          pickerMode === 'taxonomy' && selectedSubcategoryId === subId;
                        return (
                          <button
                            key={subId}
                            type="button"
                            onClick={() => handleQuickChipSubcategory(subId)}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-medium transition-all active:scale-[0.97] cursor-pointer ${
                              selected
                                ? 'border-[#0E8420] bg-[#0E8420]/12 text-[#0E8420] dark:border-[#26A269] dark:bg-[#26A269]/20 dark:text-[#26A269]'
                                : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#FAF9F8] dark:bg-[#232323] text-[#2B2929] dark:text-[#DEDDDA]'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Payment Account Selector */}
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: ACCOUNT_ID_DEBIT, label: t.accountDebitShort, Icon: Landmark },
                    { id: ACCOUNT_ID_CREDIT, label: t.accountCreditShort, Icon: CreditCard },
                    { id: ACCOUNT_ID_CASH, label: t.accountCashShort, Icon: Banknote },
                  ].map(({ id, label, Icon }) => {
                    const selected = accountId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setAccountId(id)}
                        className={`min-h-[44px] px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#E95420] bg-[#E95420]/10 text-[#E95420]'
                            : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC]'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* 4. Quick Date Row (Today / Yesterday / Picker) */}
            <div className="grid grid-cols-[auto_auto_1fr] items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDate(todayISO)}
                className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  date === todayISO
                    ? 'border-[#2B2929] dark:border-[#EEEEEC] bg-[#2B2929] dark:bg-[#EEEEEC] text-white dark:text-[#1B1B1B]'
                    : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC]'
                }`}
              >
                {t.txTodayBtn}
              </button>
              <button
                type="button"
                onClick={() => setDate(yesterdayISO)}
                className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  date === yesterdayISO
                    ? 'border-[#2B2929] dark:border-[#EEEEEC] bg-[#2B2929] dark:bg-[#EEEEEC] text-white dark:text-[#1B1B1B]'
                    : 'border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-[#5E5C64] dark:text-[#C0BFBC]'
                }`}
              >
                {t.txYesterdayBtn}
              </button>
              <input
                id="qe-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                aria-label={t.entryDate}
                className="w-full min-h-[42px] px-2.5 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums text-xs focus:outline-none focus:ring-2 focus:ring-[#E95420]"
              />
            </div>

            {/* 5. Quick Note Input */}
            <input
              id="qe-note"
              type="text"
              maxLength={180}
              placeholder={
                mode === 'transfer' ? t.txTransferNotePlaceholder : t.entryNotePlaceholder
              }
              value={note}
              onChange={(e) => setNote(e.target.value)}
              aria-label={t.entryNote}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420]"
            />

            {/* 6. Collapsible More Options (Full Category Search, Month Lines, Status, Bucket) */}
            {mode !== 'transfer' && (
              <div className="border-t border-[#ECE9E6] dark:border-[#3A3A3A] pt-3">
                <button
                  type="button"
                  onClick={() => setShowMoreOptions((prev) => !prev)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F5F3F1] dark:bg-[#232323] text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">
                    {showMoreOptions ? t.quickEntryHideOptions : t.quickEntryMoreOptions}
                  </span>
                  {showMoreOptions ? (
                    <ChevronUp className="w-4 h-4 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 shrink-0" />
                  )}
                </button>

                {showMoreOptions && (
                  <div className="pt-3.5 space-y-3.5">
                    {/* Search EN/BG Subcategories */}
                    <div>
                      <div className="relative">
                        <Search className="w-4 h-4 text-[#77767B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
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
                          className="w-full min-h-[44px] pl-9 pr-3.5 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                        />
                      </div>

                      {searchMatches.length > 0 && (
                        <div className="mt-2 max-h-44 overflow-y-auto rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] divide-y divide-[#ECE9E6] dark:divide-[#2F2F2F]">
                          {searchMatches.map(({ category, subcategory }) => (
                            <button
                              key={subcategory.id}
                              type="button"
                              onClick={() => applySubcategory(category, subcategory)}
                              className="w-full min-h-[44px] px-3.5 py-2 text-left hover:bg-[#F5F3F1] dark:hover:bg-[#2C2C2C] flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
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

                    {/* Picker Mode Switch */}
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F5F3F1] dark:bg-[#1B1B1B]">
                      <button
                        type="button"
                        onClick={() => setPickerMode('taxonomy')}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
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
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          pickerMode === 'existing'
                            ? 'bg-white dark:bg-[#383838] text-[#2B2929] dark:text-white shadow-xs'
                            : 'text-[#5E5C64] dark:text-[#9A9996]'
                        }`}
                      >
                        {t.quickEntryModeExisting}
                      </button>
                    </div>

                    {pickerMode === 'taxonomy' ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                                className={`w-full min-h-[44px] pr-3 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420] ${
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
                              onChange={(e) => setSelectedSubcategoryId(e.target.value)}
                              className="w-full min-h-[44px] px-3 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420] disabled:opacity-50"
                            >
                              <option value="">{t.selectSubcategoryPrompt}</option>
                              {(selectedCategory?.subcategories || []).map((sub) => (
                                <option key={sub.id} value={sub.id}>
                                  {getSubcategoryName(sub, lang)}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {selectedCategory && selectedSubcategory && (
                          <div className="rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1F1F1F] px-3.5 py-2.5 space-y-1">
                            <div className="flex items-center gap-1.5 text-xs font-medium">
                              <span
                                className="w-2.5 h-2.5 rounded-xs shrink-0"
                                style={{ backgroundColor: selectedCategory.color }}
                              />
                              <span className="text-[#5E5C64] dark:text-[#9A9996] truncate">
                                {getMainCategoryName(selectedCategory, lang)}
                              </span>
                              <ChevronRight className="w-3.5 h-3.5 text-[#77767B] shrink-0" />
                              <span className="text-[#2B2929] dark:text-white truncate">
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
                      <div className="space-y-2">
                        <label
                          htmlFor="qe-category"
                          className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC]"
                        >
                          {t.entryCategory}
                        </label>
                        <select
                          id="qe-category"
                          value={lineItemId}
                          onChange={(e) => setLineItemId(e.target.value)}
                          className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-sm focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                        >
                          {filteredItems.map((item) => (
                            <option key={item.id} value={item.id}>
                              {getItemLabel(item, lang)}
                            </option>
                          ))}
                        </select>

                        {selectedExistingItem && selectedExistingTaxonomy && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#5E5C64] dark:text-[#9A9996] px-1">
                            <span className="truncate">
                              {getMainCategoryName(selectedExistingTaxonomy.category, lang)}
                            </span>
                            <span className="font-mono tabular-nums shrink-0">
                              {formatEUR(selectedExistingItem.actualAmount, lang)} /{' '}
                              {formatEUR(selectedExistingItem.budgetAmount, lang)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Section Tabs */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-[#F5F3F1] dark:bg-[#1B1B1B]">
                      {GROUPS.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => updateGroupWithBucket(g)}
                          className={`min-h-[38px] px-2 rounded-lg text-xs font-medium transition-colors truncate cursor-pointer ${
                            group === g
                              ? 'bg-[#E95420] text-white'
                              : 'text-[#5E5C64] dark:text-[#9A9996]'
                          }`}
                        >
                          {getGroupTitle(g, lang)}
                        </button>
                      ))}
                    </div>

                    {/* Status & Virtual Bucket */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1">
                          {t.txStatusLabel}
                        </label>
                        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F5F3F1] dark:bg-[#1B1B1B]">
                          <button
                            type="button"
                            onClick={() => setStatus('cleared')}
                            className={`min-h-[36px] px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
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
                            className={`min-h-[36px] px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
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
                          htmlFor="qe-bucket"
                          className="block text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] mb-1"
                        >
                          {t.txBucketLabel}
                        </label>
                        <select
                          id="qe-bucket"
                          value={bucket}
                          onChange={(e) => {
                            setBucket(e.target.value as MoneyBucket);
                            setBucketManual(true);
                          }}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#E95420]"
                        >
                          <option value="living">{t.bucketLiving}</option>
                          <option value="bills">{t.bucketBills}</option>
                          <option value="savings">{t.bucketSavings}</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sticky Thumb-Zone Save Bar */}
          <div className="border-t border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#242424] px-4 sm:px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="hidden sm:inline-flex min-h-[46px] px-4 py-2 rounded-xl border border-[#DEDAD6] dark:border-[#3D3D3D] text-sm font-medium hover:bg-[#ECE8E3] dark:hover:bg-[#383838] transition-colors cursor-pointer"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className={`flex-1 min-h-[48px] px-5 py-2.5 rounded-xl text-white text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-40 cursor-pointer ${saveAccentClass}`}
            >
              <span>
                {saving
                  ? t.saving
                  : parsedAmount > 0
                  ? `${t.saveEntry} · ${formatEUR(parsedAmount, lang)}`
                  : t.saveEntry}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
