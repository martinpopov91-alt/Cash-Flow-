import { useEffect, useMemo, useState } from 'react';
import { Ban, Check, Copy, CreditCard, Landmark, X } from 'lucide-react';
import { BudgetGroup, Language, TransactionEntry } from '../types/budget';
import {
  MAIN_CATEGORIES,
  findSubcategoryById,
  getMainCategoryName,
  getSubcategoryName,
  mapCategoryGroupToLedgerGroup,
} from '../data/categories';
import {
  WALLET_BATCH_2026_12_18,
  WalletExtractedTx,
} from '../data/walletBatch202612';
import { formatEUR, round2 } from '../lib/calculations';
import { deriveMoneyBucket } from '../lib/cashFlowForecast';
import { ACCOUNT_ID_CASH, ACCOUNT_ID_CREDIT, ACCOUNT_ID_DEBIT } from '../lib/accounts';
import {
  DedupeCandidate,
  DuplicateMatchType,
  findDuplicateMatch,
  generateDeterministicTxId,
} from '../lib/jsonTransactionImport';
import { TransactionPayloadInput } from '../hooks/useBudgetData';

interface StatementImportModalProps {
  isOpen: boolean;
  lang: Language;
  fetchExistingForMonths: (
    monthKeys: string[]
  ) => Promise<Array<Pick<TransactionEntry, 'id' | 'date' | 'time' | 'amount' | 'note'>>>;
  onImport: (monthKey: string, payloads: TransactionPayloadInput[]) => Promise<number>;
  onClose: () => void;
  onSuccess: (summary: { importedCount: number; skippedDuplicates: number }) => void;
}

interface EditableRowState extends WalletExtractedTx {
  deterministicId: string;
  selected: boolean;
  duplicateReason: 'none' | 'within_batch' | 'already_saved';
  duplicateMatchType?: DuplicateMatchType;
  duplicateOf?: string;
}

export function StatementImportModal({
  isOpen,
  lang,
  fetchExistingForMonths,
  onImport,
  onClose,
  onSuccess,
}: StatementImportModalProps) {
  const isBg = lang === 'bg';
  const [rows, setRows] = useState<EditableRowState[]>([]);
  const [checkingExisting, setCheckingExisting] = useState(false);
  const [hideDuplicates, setHideDuplicates] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setHideDuplicates(false);
    setCheckingExisting(true);

    (async () => {
      try {
        const existingDocs = await fetchExistingForMonths(['2026-12']);
        if (cancelled) return;
        const existingCandidates: DedupeCandidate[] = existingDocs.map((tx) => ({
          id: tx.id,
          date: tx.date,
          ...(tx.time ? { time: tx.time } : {}),
          amount: tx.amount,
          note: tx.note || '',
        }));
        const seenBatch: DedupeCandidate[] = [];

        const prepared: EditableRowState[] = WALLET_BATCH_2026_12_18.map((item) => {
          const deterministicId = generateDeterministicTxId(
            item.date,
            '',
            item.amount,
            item.merchant
          );
          const candidate: DedupeCandidate = {
            id: deterministicId,
            date: item.date,
            amount: item.amount,
            note: item.merchant,
          };
          const match = findDuplicateMatch(candidate, existingCandidates, seenBatch);
          if (!match) {
            seenBatch.push(candidate);
          }
          return {
            ...item,
            deterministicId,
            selected: !match,
            duplicateReason: match ? match.reason : 'none',
            ...(match ? { duplicateMatchType: match.matchType, duplicateOf: match.matchedLabel } : {}),
          };
        });

        setRows(prepared);
      } finally {
        if (!cancelled) setCheckingExisting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, fetchExistingForMonths]);

  const subcategoryOptions = useMemo(() => {
    const list: { value: string; label: string; categoryId: string; group: BudgetGroup }[] = [];
    for (const cat of MAIN_CATEGORIES) {
      if (cat.group === 'income') continue;
      for (const sub of cat.subcategories) {
        list.push({
          value: sub.id,
          label: `${getMainCategoryName(cat, lang)} → ${getSubcategoryName(sub, lang)}`,
          categoryId: cat.id,
          group: mapCategoryGroupToLedgerGroup(cat.group),
        });
      }
    }
    return list;
  }, [lang]);

  const alreadySavedDupCount = useMemo(
    () => rows.filter((r) => r.duplicateReason === 'already_saved').length,
    [rows]
  );
  const withinBatchDupCount = useMemo(
    () => rows.filter((r) => r.duplicateReason === 'within_batch').length,
    [rows]
  );
  const totalDupCount = alreadySavedDupCount + withinBatchDupCount;

  const visibleRows = useMemo(
    () => (hideDuplicates ? rows.filter((r) => r.duplicateReason === 'none') : rows),
    [rows, hideDuplicates]
  );

  const selectedRows = useMemo(
    () => rows.filter((r) => r.selected && r.duplicateReason === 'none'),
    [rows]
  );
  const selectedTotal = useMemo(
    () => selectedRows.reduce((sum, r) => round2(sum + r.amount), 0),
    [selectedRows]
  );

  if (!isOpen) return null;

  function toggleRow(id: string) {
    setRows((prev) =>
      prev.map((r) =>
        r.id === id && r.duplicateReason === 'none'
          ? { ...r, selected: !r.selected }
          : r
      )
    );
  }

  function toggleAll(checked: boolean) {
    setRows((prev) =>
      prev.map((r) =>
        r.duplicateReason !== 'none' ? r : { ...r, selected: checked }
      )
    );
  }

  function updateRowAction(id: string, value: string) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id || r.duplicateReason !== 'none') return r;
        if (value === 'transfer_cash') {
          return { ...r, isTransfer: true, toAccountId: ACCOUNT_ID_CASH };
        }
        if (value === 'transfer_credit') {
          return { ...r, isTransfer: true, toAccountId: ACCOUNT_ID_CREDIT };
        }
        const match = findSubcategoryById(value);
        if (!match) return r;
        const mappedGroup = mapCategoryGroupToLedgerGroup(match.category.group);
        return {
          ...r,
          isTransfer: false,
          toAccountId: undefined,
          categoryId: match.category.id,
          subcategoryId: match.subcategory.id,
          group: mappedGroup,
        };
      })
    );
  }

  async function handleConfirmImport() {
    if (selectedRows.length === 0 || saving) return;
    setSaving(true);
    try {
      const payloads: TransactionPayloadInput[] = selectedRows.map((row) => {
        if (row.isTransfer) {
          const toAcc = row.toAccountId || ACCOUNT_ID_CASH;
          const isRepay = toAcc === ACCOUNT_ID_CREDIT;
          return {
            id: row.deterministicId,
            lineItemId: 'internal_transfer',
            group: 'variable',
            bucket: 'living',
            status: 'cleared',
            accountId: ACCOUNT_ID_DEBIT,
            isTransfer: true,
            toAccountId: toAcc,
            amount: row.amount,
            note: row.merchant,
            date: row.date,
            subcategoryNameEn: isRepay ? 'Credit Card Repayment' : 'Internal Transfer',
            subcategoryNameBg: isRepay ? 'Погасяване на кредитна карта' : 'Вътрешен трансфер',
          };
        }

        const subMatch = findSubcategoryById(row.subcategoryId);
        return {
          id: row.deterministicId,
          group: row.group,
          bucket: deriveMoneyBucket(row.group),
          status: 'cleared',
          accountId: row.accountId,
          amount: row.amount,
          note: row.merchant,
          date: row.date,
          categoryId: row.categoryId,
          subcategoryId: row.subcategoryId,
          subcategoryNameEn: subMatch?.subcategory.name || row.merchant,
          subcategoryNameBg: subMatch?.subcategory.nameBg || row.merchant,
        };
      });

      const importedCount = await onImport('2026-12', payloads);
      const skippedDuplicates = Math.max(0, rows.length - importedCount);
      onSuccess({ importedCount, skippedDuplicates });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const allImportableSelected =
    rows.some((r) => r.duplicateReason === 'none') &&
    rows.filter((r) => r.duplicateReason === 'none').every((r) => r.selected);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="statement-import-title"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-5 py-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#E95420]/12 text-[#E95420] flex items-center justify-center shrink-0 mt-0.5">
              <CreditCard className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 id="statement-import-title" className="font-display text-base font-bold">
                {isBg
                  ? 'Импорт на разходи · Mastercard Debit ••1771'
                  : 'Import Card Expenses · Mastercard Debit ••1771'}
              </h3>
              <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] mt-0.5">
                {isBg
                  ? '25 транзакции от снимките (10–18 декември 2026) · Дебитна карта'
                  : '25 transactions from screenshots (Dec 10–18, 2026) · Debit Card'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#77767B] hover:text-[#2B2929] dark:hover:text-white hover:bg-[#EFECE8] dark:hover:bg-[#383838] cursor-pointer"
            aria-label={isBg ? 'Затвори' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Controls */}
        <div className="px-5 py-3 border-b border-[#ECE9E6] dark:border-[#353535] space-y-2.5 bg-[#FAF9F8] dark:bg-[#262626]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <button
                type="button"
                disabled={checkingExisting}
                onClick={() => toggleAll(!allImportableSelected)}
                className="px-2.5 py-1.5 rounded-md border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-medium hover:bg-[#F5F3F1] dark:hover:bg-[#333333] cursor-pointer disabled:opacity-50"
              >
                {allImportableSelected
                  ? isBg
                    ? 'Отмаркирай всички'
                    : 'Deselect all'
                  : isBg
                  ? 'Избери всички нови'
                  : 'Select all new'}
              </button>
              <span className="inline-flex items-center gap-1.5 text-[#5E5C64] dark:text-[#C0BFBC]">
                <Landmark className="w-3.5 h-3.5 text-[#E95420]" />
                <span>{isBg ? 'Сметка: Дебитна карта' : 'Account: Debit Card'}</span>
              </span>
              {totalDupCount > 0 && (
                <label className="inline-flex items-center gap-1.5 text-xs text-[#5E5C64] dark:text-[#C0BFBC] cursor-pointer select-none pl-1">
                  <input
                    type="checkbox"
                    checked={hideDuplicates}
                    onChange={(e) => setHideDuplicates(e.target.checked)}
                    className="rounded accent-[#E95420]"
                  />
                  <span>
                    {isBg ? 'Скрий дубликатите' : 'Hide duplicates'} ({totalDupCount})
                  </span>
                </label>
              )}
            </div>

            <div className="text-xs font-mono tabular-nums">
              <span className="text-[#5E5C64] dark:text-[#9A9996]">
                {isBg ? 'Избрани:' : 'Selected:'} <strong>{selectedRows.length}</strong> ·{' '}
              </span>
              <span className="font-bold text-[#2B2929] dark:text-white">
                {formatEUR(selectedTotal, lang)}
              </span>
            </div>
          </div>

          {!checkingExisting && totalDupCount > 0 && (
            <div className="rounded-lg border border-[#E99002]/40 bg-[#FFF7E8] dark:bg-[#2B2418] px-3.5 py-2.5 text-xs text-[#8A5200] dark:text-[#F8C15C] flex items-start gap-2.5">
              <Copy className="w-4 h-4 shrink-0 mt-0.5 text-[#D98200] dark:text-[#F5A623]" />
              <div className="min-w-0 leading-relaxed">
                <p className="font-semibold">
                  {isBg
                    ? `Открити са ${totalDupCount} дублирани записа — отбелязани са и няма да бъдат добавени.`
                    : `Found ${totalDupCount} duplicate entries — flagged and will not be added.`}
                </p>
                <p className="text-[11px] opacity-90 mt-0.5">
                  {isBg
                    ? `${alreadySavedDupCount > 0 ? `${alreadySavedDupCount} вече съществуват в приложението` : ''}${alreadySavedDupCount > 0 && withinBatchDupCount > 0 ? ' · ' : ''}${withinBatchDupCount > 0 ? `${withinBatchDupCount} се повтарят в списъка` : ''}`
                    : `${alreadySavedDupCount > 0 ? `${alreadySavedDupCount} already saved in your records` : ''}${alreadySavedDupCount > 0 && withinBatchDupCount > 0 ? ' · ' : ''}${withinBatchDupCount > 0 ? `${withinBatchDupCount} repeated in this batch` : ''}`}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Rows */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#ECE9E6] dark:divide-[#353535]">
          {checkingExisting ? (
            <div className="p-8 text-center text-xs text-[#5E5C64] dark:text-[#9A9996]">
              {isBg
                ? 'Проверка за дублирани записи...'
                : 'Checking for duplicate entries...'}
            </div>
          ) : (
            visibleRows.map((row) => {
              const isAlreadySaved = row.duplicateReason === 'already_saved';
              const isBatchDup = row.duplicateReason === 'within_batch';
              const isDuplicate = isAlreadySaved || isBatchDup;
              const isFuzzy = row.duplicateMatchType === 'fuzzy_merchant';
              const selectValue = row.isTransfer
                ? row.toAccountId === ACCOUNT_ID_CREDIT
                  ? 'transfer_credit'
                  : 'transfer_cash'
                : row.subcategoryId;

              return (
                <div
                  key={row.id}
                  className={`px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    isAlreadySaved
                      ? 'opacity-65 bg-[#F4F7F4] dark:bg-[#212622] border-l-4 border-l-[#0E8420]/60'
                      : isBatchDup
                      ? 'opacity-75 bg-[#FFF7E8] dark:bg-[#2B2418] border-l-4 border-l-[#E99002]'
                      : row.selected
                      ? 'bg-white dark:bg-[#2C2C2C]'
                      : 'opacity-70 bg-[#FAF9F8] dark:bg-[#252525]'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      disabled={isDuplicate}
                      onClick={() => toggleRow(row.id)}
                      title={
                        isDuplicate
                          ? isBg
                            ? 'Дублиран запис — пропуснат автоматично'
                            : 'Duplicate record — skipped automatically'
                          : undefined
                      }
                      className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed ${
                        isAlreadySaved
                          ? 'bg-[#0E8420]/15 border-[#0E8420]/40 text-[#0E8420] dark:text-[#26A269]'
                          : isBatchDup
                          ? 'bg-[#E99002]/15 border-[#E99002]/50 text-[#B86E00] dark:text-[#F5A623]'
                          : row.selected
                          ? 'bg-[#E95420] border-[#E95420] text-white'
                          : 'border-[#C7C2BD] dark:border-[#555555] bg-white dark:bg-[#1B1B1B]'
                      }`}
                      aria-label={row.merchant}
                    >
                      {isAlreadySaved ? (
                        <Ban className="w-3 h-3" />
                      ) : isBatchDup ? (
                        <Copy className="w-3 h-3" />
                      ) : (
                        row.selected && <Check className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-sm font-medium truncate ${
                            isDuplicate ? 'line-through opacity-75' : ''
                          }`}
                        >
                          {row.merchant}
                        </span>
                        {isAlreadySaved && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-[#0E8420]/15 text-[#0E8420] dark:bg-[#26A269]/20 dark:text-[#26A269] text-[10px] font-semibold">
                            {isBg
                              ? `Вече записана · Пропусната${isFuzzy ? ' (подобно име)' : ''}`
                              : `Already saved · Skipped${isFuzzy ? ' (similar merchant)' : ''}`}
                          </span>
                        )}
                        {isBatchDup && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-[#E99002]/20 text-[#9A5B00] dark:bg-[#F5A623]/20 dark:text-[#F5A623] text-[10px] font-semibold">
                            {isBg
                              ? `Дубликат в списъка · Пропусната${isFuzzy ? ' (подобно име)' : ''}`
                              : `Duplicate in batch · Skipped${isFuzzy ? ' (similar merchant)' : ''}`}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996]">
                        {row.date}
                      </span>
                      {isDuplicate && row.duplicateOf && (
                        <p className="text-[11px] text-[#7A5008] dark:text-[#E8BA67] mt-0.5 truncate">
                          {isBg ? 'Съвпада с: ' : 'Matches: '}
                          <span className="font-mono tabular-nums">{row.duplicateOf}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 pl-8 sm:pl-0">
                    <select
                      value={selectValue}
                      disabled={isDuplicate}
                      onChange={(e) => updateRowAction(row.id, e.target.value)}
                      aria-label={row.merchant}
                      className="min-h-[34px] max-w-[230px] px-2.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-xs focus:outline-none focus:ring-2 focus:ring-[#E95420] disabled:opacity-60"
                    >
                      <optgroup label={isBg ? 'Категория разход' : 'Expense Category'}>
                        {subcategoryOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup
                        label={
                          isBg
                            ? 'Вътрешен трансфер (не се брои за разход)'
                            : 'Internal Transfer'
                        }
                      >
                        <option value="transfer_cash">
                          {isBg ? 'Трансфер: Дебитна → Кеш/Друга' : 'Transfer: Debit → Cash/Other'}
                        </option>
                        <option value="transfer_credit">
                          {isBg
                            ? 'Трансфер: Погасяване на кредитна'
                            : 'Transfer: Credit Card Repay'}
                        </option>
                      </optgroup>
                    </select>

                    <span
                      className={`font-mono tabular-nums text-sm font-bold whitespace-nowrap min-w-[76px] text-right ${
                        isDuplicate ? 'line-through opacity-60' : ''
                      }`}
                    >
                      -{formatEUR(row.amount, lang)}
                    </span>
                  </div>
                </div>
              );
            })
          )}

          {!checkingExisting && visibleRows.length === 0 && (
            <div className="p-8 text-center text-xs text-[#5E5C64] dark:text-[#9A9996]">
              {isBg
                ? 'Няма нови записи за показване.'
                : 'No new records to display.'}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-[#F7F6F5] dark:bg-[#242424] border-t border-[#DEDAD6] dark:border-[#3D3D3D] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#5E5C64] dark:text-[#9A9996]">
            {isBg
              ? `${selectedRows.length} за запис в Декември 2026${totalDupCount > 0 ? ` · ${totalDupCount} пропуснати дубликата` : ''}`
              : `${selectedRows.length} to save in December 2026${totalDupCount > 0 ? ` · ${totalDupCount} duplicate(s) skipped` : ''}`}
          </p>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] text-xs font-medium hover:bg-[#EFECE8] dark:hover:bg-[#383838] cursor-pointer"
            >
              {isBg ? 'Отказ' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={checkingExisting || selectedRows.length === 0 || saving}
              onClick={handleConfirmImport}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-45 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>
                {saving
                  ? isBg
                    ? 'Записване...'
                    : 'Saving...'
                  : isBg
                  ? `Запиши (${selectedRows.length}) в Транзакции`
                  : `Save (${selectedRows.length}) to Transactions`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
