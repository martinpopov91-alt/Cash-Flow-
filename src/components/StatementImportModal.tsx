import { useEffect, useMemo, useState } from 'react';
import { Check, CreditCard, Landmark, X } from 'lucide-react';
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
import { TransactionPayloadInput } from '../hooks/useBudgetData';

interface StatementImportModalProps {
  isOpen: boolean;
  lang: Language;
  existingTransactions: TransactionEntry[];
  onImport: (monthKey: string, payloads: TransactionPayloadInput[]) => Promise<number>;
  onClose: () => void;
  onSuccess: (importedCount: number) => void;
}

interface EditableRowState extends WalletExtractedTx {
  selected: boolean;
  alreadySaved: boolean;
}

function makeTxSignature(date: string, amount: number, note: string): string {
  return `${date}|${round2(amount).toFixed(2)}|${note.trim().toLowerCase()}`;
}

export function StatementImportModal({
  isOpen,
  lang,
  existingTransactions,
  onImport,
  onClose,
  onSuccess,
}: StatementImportModalProps) {
  const isBg = lang === 'bg';
  const [rows, setRows] = useState<EditableRowState[]>([]);
  const [saving, setSaving] = useState(false);

  const existingSignatures = useMemo(() => {
    const set = new Set<string>();
    for (const tx of existingTransactions) {
      set.add(makeTxSignature(tx.date, tx.amount, tx.note || ''));
    }
    return set;
  }, [existingTransactions]);

  useEffect(() => {
    if (!isOpen) return;
    setRows(
      WALLET_BATCH_2026_12_18.map((item) => {
        const alreadySaved = existingSignatures.has(
          makeTxSignature(item.date, item.amount, item.merchant)
        );
        return {
          ...item,
          selected: !alreadySaved,
          alreadySaved,
        };
      })
    );
  }, [isOpen, existingSignatures]);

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

  const selectedRows = useMemo(() => rows.filter((r) => r.selected), [rows]);
  const selectedTotal = useMemo(
    () => selectedRows.reduce((sum, r) => round2(sum + r.amount), 0),
    [selectedRows]
  );

  if (!isOpen) return null;

  function toggleRow(id: string) {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, selected: !r.selected } : r))
    );
  }

  function toggleAll(checked: boolean) {
    setRows((prev) =>
      prev.map((r) => (r.alreadySaved ? r : { ...r, selected: checked }))
    );
  }

  function updateRowAction(id: string, value: string) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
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

      const count = await onImport('2026-12', payloads);
      onSuccess(count);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const allImportableSelected =
    rows.some((r) => !r.alreadySaved) &&
    rows.filter((r) => !r.alreadySaved).every((r) => r.selected);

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
                  ? '25 уникални транзакции от 3-те снимки (10–18 декември 2026) · Дебитна карта'
                  : '25 deduplicated transactions from your screenshots (Dec 10–18, 2026) · Debit Card'}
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
        <div className="px-5 py-3 border-b border-[#ECE9E6] dark:border-[#353535] flex flex-wrap items-center justify-between gap-3 bg-[#FAF9F8] dark:bg-[#262626]">
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => toggleAll(!allImportableSelected)}
              className="px-2.5 py-1.5 rounded-md border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-medium hover:bg-[#F5F3F1] dark:hover:bg-[#333333] cursor-pointer"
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

        {/* Scrollable Rows */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#ECE9E6] dark:divide-[#353535]">
          {rows.map((row) => {
            const selectValue = row.isTransfer
              ? row.toAccountId === ACCOUNT_ID_CREDIT
                ? 'transfer_credit'
                : 'transfer_cash'
              : row.subcategoryId;

            return (
              <div
                key={row.id}
                className={`px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                  row.alreadySaved
                    ? 'opacity-55 bg-[#FAF9F8] dark:bg-[#232323]'
                    : row.selected
                    ? 'bg-white dark:bg-[#2C2C2C]'
                    : 'opacity-70 bg-[#FAF9F8] dark:bg-[#252525]'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    disabled={row.alreadySaved}
                    onClick={() => toggleRow(row.id)}
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed ${
                      row.selected || row.alreadySaved
                        ? 'bg-[#E95420] border-[#E95420] text-white'
                        : 'border-[#C7C2BD] dark:border-[#555555] bg-white dark:bg-[#1B1B1B]'
                    }`}
                    aria-label={row.merchant}
                  >
                    {(row.selected || row.alreadySaved) && <Check className="w-3.5 h-3.5" />}
                  </button>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium truncate">{row.merchant}</span>
                      {row.alreadySaved && (
                        <span className="px-1.5 py-0.5 rounded-sm bg-[#0E8420]/12 text-[#0E8420] dark:bg-[#26A269]/20 dark:text-[#26A269] text-[10px] font-semibold">
                          {isBg ? 'Вече записана' : 'Already saved'}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996]">
                      {row.date}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 pl-8 sm:pl-0">
                  <select
                    value={selectValue}
                    disabled={row.alreadySaved}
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
                    <optgroup label={isBg ? 'Вътрешен трансфер (не се брои за разход)' : 'Internal Transfer'}>
                      <option value="transfer_cash">
                        {isBg ? 'Трансфер: Дебитна → Кеш/Друга' : 'Transfer: Debit → Cash/Other'}
                      </option>
                      <option value="transfer_credit">
                        {isBg ? 'Трансфер: Погасяване на кредитна' : 'Transfer: Credit Card Repay'}
                      </option>
                    </optgroup>
                  </select>

                  <span className="font-mono tabular-nums text-sm font-bold whitespace-nowrap min-w-[76px] text-right">
                    -{formatEUR(row.amount, lang)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="bg-[#F7F6F5] dark:bg-[#242424] border-t border-[#DEDAD6] dark:border-[#3D3D3D] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#5E5C64] dark:text-[#9A9996]">
            {isBg
              ? 'Записва директно в Декември 2026 и обновява наличността по Дебитната карта.'
              : 'Saves directly into December 2026 and updates your Debit Card balance.'}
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
              disabled={selectedRows.length === 0 || saving}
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
