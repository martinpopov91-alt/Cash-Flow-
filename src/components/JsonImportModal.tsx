import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Check,
  Copy,
  FileJson,
  Upload,
  X,
} from 'lucide-react';
import { BudgetGroup, Language, TransactionEntry } from '../types/budget';
import { TRANSLATIONS } from '../i18n/translations';
import {
  MAIN_CATEGORIES,
  findSubcategoryById,
  getMainCategoryName,
  getSubcategoryName,
  mapCategoryGroupToLedgerGroup,
} from '../data/categories';
import {
  JSON_IMPORT_EXAMPLE,
  ParsedJsonTransaction,
  buildExistingTransactionLookup,
  parseAndValidateJsonTransactions,
} from '../lib/jsonTransactionImport';
import {
  ACCOUNT_ID_CASH,
  ACCOUNT_ID_CREDIT,
  ACCOUNT_ID_DEBIT,
  ACCOUNT_ID_REVOLUT,
  getAccountShortLabel,
} from '../lib/accounts';
import { formatEUR, round2 } from '../lib/calculations';
import { TransactionPayloadInput } from '../hooks/useBudgetData';

interface JsonImportModalProps {
  isOpen: boolean;
  lang: Language;
  fetchExistingForMonths: (
    monthKeys: string[]
  ) => Promise<Array<Pick<TransactionEntry, 'id' | 'date' | 'time' | 'amount' | 'note'>>>;
  onImportMonth: (monthKey: string, payloads: TransactionPayloadInput[]) => Promise<number>;
  onClose: () => void;
  onSuccess: (summary: {
    importedCount: number;
    skippedDuplicates: number;
    latestMonthKey: string;
    monthCount: number;
  }) => void;
}

interface EditableJsonRow extends ParsedJsonTransaction {
  selected: boolean;
}

export function JsonImportModal({
  isOpen,
  lang,
  fetchExistingForMonths,
  onImportMonth,
  onClose,
  onSuccess,
}: JsonImportModalProps) {
  const t = TRANSLATIONS[lang];
  const isBg = lang === 'bg';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [rawText, setRawText] = useState<string>('');
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [checkingExisting, setCheckingExisting] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [syntaxError, setSyntaxError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<
    Array<{ index: number; message: string }>
  >([]);
  const [rows, setRows] = useState<EditableJsonRow[]>([]);
  const [showErrors, setShowErrors] = useState<boolean>(true);
  const [fileError, setFileError] = useState<string | null>(null);
  const [hideDuplicates, setHideDuplicates] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    setSyntaxError(null);
    setFileError(null);
    setValidationErrors([]);
    setRows([]);
    setStep('input');
    setShowErrors(true);
    setHideDuplicates(false);
  }, [isOpen]);

  const subcategoryOptions = useMemo(() => {
    const expenseOpts: { value: string; label: string; categoryId: string; group: BudgetGroup }[] = [];
    const incomeOpts: { value: string; label: string; categoryId: string; group: BudgetGroup }[] = [];
    for (const cat of MAIN_CATEGORIES) {
      for (const sub of cat.subcategories) {
        const entry = {
          value: sub.id,
          label: `${getMainCategoryName(cat, lang)} → ${getSubcategoryName(sub, lang)}`,
          categoryId: cat.id,
          group: mapCategoryGroupToLedgerGroup(cat.group),
        };
        if (cat.group === 'income') {
          incomeOpts.push(entry);
        } else {
          expenseOpts.push(entry);
        }
      }
    }
    return { expenseOpts, incomeOpts };
  }, [lang]);

  // Quick live syntax / row count check while typing in input step
  const quickCheck = useMemo(() => {
    const trimmed = rawText.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        return {
          ok: false as const,
          message: isBg
            ? 'Очаква се JSON масив [...] от записи.'
            : 'Expected a JSON array [...] of records.',
        };
      }
      return { ok: true as const, count: parsed.length };
    } catch (err) {
      return {
        ok: false as const,
        message:
          isBg
            ? `Невалиден JSON: ${err instanceof Error ? err.message : String(err)}`
            : `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }, [rawText, isBg]);

  const selectedRows = useMemo(() => rows.filter((r) => r.selected), [rows]);
  const selectedStats = useMemo(() => {
    let income = 0;
    let expense = 0;
    let transfer = 0;
    const months = new Map<string, number>();

    for (const r of selectedRows) {
      months.set(r.monthKey, (months.get(r.monthKey) || 0) + 1);
      if (r.isTransfer) {
        transfer = round2(transfer + r.amount);
      } else if (r.type === 'income') {
        income = round2(income + r.amount);
      } else {
        expense = round2(expense + r.amount);
      }
    }

    return {
      income,
      expense,
      transfer,
      months: Array.from(months.entries()).sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [selectedRows]);

  const withinBatchDupCount = useMemo(
    () => rows.filter((r) => r.duplicateReason === 'within_batch').length,
    [rows]
  );
  const alreadySavedDupCount = useMemo(
    () => rows.filter((r) => r.duplicateReason === 'already_saved').length,
    [rows]
  );
  const visibleRows = useMemo(
    () => (hideDuplicates ? rows.filter((r) => r.duplicateReason === 'none') : rows),
    [rows, hideDuplicates]
  );

  if (!isOpen) return null;

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setFileError(
        isBg ? 'Файлът е твърде голям (макс. 5 MB).' : 'File is too large (max 5 MB).'
      );
      e.target.value = '';
      return;
    }
    try {
      const content = await file.text();
      setRawText(content);
      setSyntaxError(null);
    } catch {
      setFileError(
        isBg ? 'Неуспешно прочитане на файла.' : 'Failed to read the selected file.'
      );
    } finally {
      e.target.value = '';
    }
  }

  async function handleAnalyze() {
    setSyntaxError(null);
    setValidationErrors([]);
    setFileError(null);

    const initialParse = parseAndValidateJsonTransactions(rawText, lang, {
      ids: new Set(),
      keys: new Set(),
      fallbackKeys: new Set(),
      records: [],
    });

    if (initialParse.syntaxError) {
      setSyntaxError(initialParse.syntaxError);
      return;
    }

    if (initialParse.items.length === 0 && initialParse.errors.length === 0) {
      setSyntaxError(
        isBg ? 'JSON масивът е празен.' : 'The JSON array is empty.'
      );
      return;
    }

    setCheckingExisting(true);
    try {
      const monthKeys = Array.from(new Set(initialParse.items.map((i) => i.monthKey)));
      const existingDocs = await fetchExistingForMonths(monthKeys);
      const lookup = buildExistingTransactionLookup(existingDocs);
      const fullParse = parseAndValidateJsonTransactions(rawText, lang, lookup);

      if (fullParse.syntaxError) {
        setSyntaxError(fullParse.syntaxError);
        return;
      }

      setValidationErrors(fullParse.errors);
      setRows(
        fullParse.items.map((item) => ({
          ...item,
          selected: item.duplicateReason === 'none',
        }))
      );
      setStep('preview');
    } finally {
      setCheckingExisting(false);
    }
  }

  function toggleRow(idx: number) {
    setRows((prev) =>
      prev.map((r, i) =>
        i === idx && r.duplicateReason === 'none'
          ? { ...r, selected: !r.selected }
          : r
      )
    );
  }

  function toggleAllImportable() {
    const selectable = rows.filter((r) => r.duplicateReason === 'none');
    const allSelected = selectable.length > 0 && selectable.every((r) => r.selected);
    setRows((prev) =>
      prev.map((r) =>
        r.duplicateReason === 'none' ? { ...r, selected: !allSelected } : r
      )
    );
  }

  function updateRowCategory(idx: number, value: string) {
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        if (value === '__transfer_revolut') {
          return {
            ...r,
            type: 'transfer',
            isTransfer: true,
            toAccountId: ACCOUNT_ID_REVOLUT,
            subcategoryNameEn: 'Transfer to Revolut',
            subcategoryNameBg: 'Трансфер към Revolut',
          };
        }
        if (value === '__transfer_cash') {
          return {
            ...r,
            type: 'transfer',
            isTransfer: true,
            toAccountId: ACCOUNT_ID_CASH,
            subcategoryNameEn: 'ATM Cash Withdrawal',
            subcategoryNameBg: 'Теглене на кеш от карта',
          };
        }
        if (value === '__transfer_credit') {
          return {
            ...r,
            type: 'transfer',
            isTransfer: true,
            toAccountId: ACCOUNT_ID_CREDIT,
            subcategoryNameEn: 'Credit Card Repayment',
            subcategoryNameBg: 'Погасяване на кредитна карта',
          };
        }

        const match = findSubcategoryById(value);
        if (!match) return r;
        const mappedGroup = mapCategoryGroupToLedgerGroup(match.category.group);
        return {
          ...r,
          type: mappedGroup === 'income' ? 'income' : 'expense',
          isTransfer: false,
          toAccountId: undefined,
          group: mappedGroup,
          categoryId: match.category.id,
          subcategoryId: match.subcategory.id,
          subcategoryNameEn: match.subcategory.name,
          subcategoryNameBg: match.subcategory.nameBg,
          bucket: mappedGroup === 'bills' ? 'bills' : mappedGroup === 'savings' ? 'savings' : 'living',
        };
      })
    );
  }

  async function handleSaveSelected() {
    const safeSelectedRows = selectedRows.filter((r) => r.duplicateReason === 'none');
    if (safeSelectedRows.length === 0 || saving) return;
    setSaving(true);
    try {
      const byMonth = new Map<string, TransactionPayloadInput[]>();
      for (const row of safeSelectedRows) {
        const list = byMonth.get(row.monthKey) || [];
        const payload: TransactionPayloadInput = row.isTransfer
          ? {
              id: row.deterministicId,
              lineItemId: 'internal_transfer',
              group: 'variable',
              bucket: 'living',
              status: 'cleared',
              accountId: row.accountId || ACCOUNT_ID_DEBIT,
              isTransfer: true,
              toAccountId: row.toAccountId || ACCOUNT_ID_REVOLUT,
              amount: row.amount,
              note: row.merchant,
              date: row.date,
              ...(row.time ? { time: row.time } : {}),
              subcategoryNameEn: row.subcategoryNameEn,
              subcategoryNameBg: row.subcategoryNameBg,
            }
          : {
              id: row.deterministicId,
              group: row.group,
              bucket: row.bucket,
              status: 'cleared',
              accountId: row.accountId || ACCOUNT_ID_DEBIT,
              amount: row.amount,
              note: row.merchant,
              date: row.date,
              ...(row.time ? { time: row.time } : {}),
              categoryId: row.categoryId,
              subcategoryId: row.subcategoryId,
              subcategoryNameEn: row.subcategoryNameEn,
              subcategoryNameBg: row.subcategoryNameBg,
            };
        list.push(payload);
        byMonth.set(row.monthKey, list);
      }

      const monthEntries = Array.from(byMonth.entries()).sort((a, b) =>
        a[0].localeCompare(b[0])
      );
      let totalImported = 0;
      for (const [monthKey, payloads] of monthEntries) {
        const count = await onImportMonth(monthKey, payloads);
        totalImported += count;
      }

      const latestMonthKey = monthEntries[monthEntries.length - 1][0];
      const skippedDuplicates = Math.max(0, rows.length - totalImported);
      onSuccess({
        importedCount: totalImported,
        skippedDuplicates,
        latestMonthKey,
        monthCount: monthEntries.length,
      });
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
      aria-labelledby="json-import-title"
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col bg-white dark:bg-[#2C2C2C] border border-[#DEDAD6] dark:border-[#3D3D3D] rounded-xl overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="bg-[#F7F6F5] dark:bg-[#242424] border-b border-[#DEDAD6] dark:border-[#3D3D3D] px-5 py-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#E95420]/12 text-[#E95420] flex items-center justify-center shrink-0 mt-0.5">
              <FileJson className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 id="json-import-title" className="font-display text-base font-bold">
                {t.jsonImportTitle}
              </h3>
              <p className="text-xs text-[#5E5C64] dark:text-[#9A9996] mt-0.5">
                {t.jsonImportSubtitle}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[#77767B] hover:text-[#2B2929] dark:hover:text-white hover:bg-[#EFECE8] dark:hover:bg-[#383838] cursor-pointer"
            aria-label={t.cancel}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'input' ? (
          <>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Upload / Example toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] hover:bg-[#EFECE8] dark:hover:bg-[#333333] text-xs font-medium flex items-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#E95420]" />
                    <span>{t.jsonImportUploadBtn}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setRawText(JSON_IMPORT_EXAMPLE);
                      setSyntaxError(null);
                      setFileError(null);
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#2C2C2C] hover:bg-[#F5F3F1] dark:hover:bg-[#383838] text-xs font-medium text-[#5E5C64] dark:text-[#C0BFBC] cursor-pointer"
                  >
                    {t.jsonImportLoadExample}
                  </button>
                </div>

                {rawText.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setRawText('');
                      setSyntaxError(null);
                      setFileError(null);
                    }}
                    className="text-xs text-[#5E5C64] dark:text-[#9A9996] hover:text-[#2B2929] dark:hover:text-white cursor-pointer"
                  >
                    {t.jsonImportClearBtn}
                  </button>
                )}
              </div>

              {/* Schema hint */}
              <div className="rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#FAF9F8] dark:bg-[#222222] px-3.5 py-2.5 text-[11px] text-[#5E5C64] dark:text-[#C0BFBC] leading-relaxed">
                <span className="font-semibold text-[#2B2929] dark:text-[#EEEEEC]">
                  {t.jsonImportSchemaLabel}:{' '}
                </span>
                <code className="font-mono text-[11px]">
                  date, time, type (expense | income | transfer), amount, currency, account, toAccount?, category, merchant
                </code>
                <span className="block mt-1">{t.jsonImportDedupeHint}</span>
              </div>

              {/* Textarea */}
              <div>
                <textarea
                  value={rawText}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    setSyntaxError(null);
                  }}
                  spellCheck={false}
                  rows={12}
                  placeholder={`[\n  { "date": "2026-12-10", "time": "11:10", "type": "income", "amount": 3551.03, "currency": "EUR", "account": "debit", "category": "salary", "merchant": "ЗАПЛАТИ" }\n]`}
                  className="w-full p-3.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#FAF9F8] dark:bg-[#1B1B1B] font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#E95420] resize-y"
                />

                {quickCheck && (
                  <p
                    className={`mt-1.5 text-xs flex items-center gap-1.5 ${
                      quickCheck.ok
                        ? 'text-[#0E8420] dark:text-[#26A269]'
                        : 'text-[#C7162B] dark:text-[#FF7B89]'
                    }`}
                  >
                    {quickCheck.ok ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isBg
                            ? `Валиден JSON масив · ${quickCheck.count} записа за проверка`
                            : `Valid JSON array · ${quickCheck.count} records ready to validate`}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{quickCheck.message}</span>
                      </>
                    )}
                  </p>
                )}

                {(syntaxError || fileError) && (
                  <div className="mt-2.5 rounded-lg border border-[#C7162B]/35 bg-[#C7162B]/8 px-3.5 py-2.5 text-xs text-[#C7162B] dark:text-[#FF7B89] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{syntaxError || fileError}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-[#F7F6F5] dark:bg-[#242424] border-t border-[#DEDAD6] dark:border-[#3D3D3D] px-5 py-3.5 flex items-center justify-between gap-3">
              <span className="text-[11px] text-[#5E5C64] dark:text-[#9A9996]">
                {t.jsonImportCsvHint}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] text-xs font-medium hover:bg-[#EFECE8] dark:hover:bg-[#383838] cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={!rawText.trim() || checkingExisting || (quickCheck !== null && !quickCheck.ok)}
                  onClick={handleAnalyze}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-45 cursor-pointer"
                >
                  <FileJson className="w-4 h-4" />
                  <span>{checkingExisting ? t.jsonImportChecking : t.jsonImportPreviewBtn}</span>
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Preview Summary Toolbar */}
            <div className="px-5 py-3 border-b border-[#ECE9E6] dark:border-[#353535] bg-[#FAF9F8] dark:bg-[#262626] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setStep('input')}
                    className="px-2.5 py-1.5 rounded-md border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-medium hover:bg-[#F5F3F1] dark:hover:bg-[#333333] cursor-pointer"
                  >
                    ← {t.jsonImportBackBtn}
                  </button>
                  <button
                    type="button"
                    onClick={toggleAllImportable}
                    className="px-2.5 py-1.5 rounded-md border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-medium hover:bg-[#F5F3F1] dark:hover:bg-[#333333] cursor-pointer"
                  >
                    {allImportableSelected
                      ? isBg
                        ? 'Отмаркирай новите'
                        : 'Deselect new'
                      : isBg
                      ? 'Избери всички нови'
                      : 'Select all new'}
                  </button>

                  {(withinBatchDupCount > 0 || alreadySavedDupCount > 0) && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-[#5E5C64] dark:text-[#C0BFBC] cursor-pointer select-none pl-1">
                      <input
                        type="checkbox"
                        checked={hideDuplicates}
                        onChange={(e) => setHideDuplicates(e.target.checked)}
                        className="rounded accent-[#E95420]"
                      />
                      <span>
                        {isBg ? 'Скрий дубликатите' : 'Hide duplicates'} (
                        {withinBatchDupCount + alreadySavedDupCount})
                      </span>
                    </label>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                  {selectedStats.income > 0 && (
                    <span className="text-[#0E8420] dark:text-[#26A269] font-semibold">
                      +{formatEUR(selectedStats.income, lang)}
                    </span>
                  )}
                  {selectedStats.expense > 0 && (
                    <span className="font-semibold text-[#2B2929] dark:text-white">
                      -{formatEUR(selectedStats.expense, lang)}
                    </span>
                  )}
                  {selectedStats.transfer > 0 && (
                    <span className="text-[#3584E4] font-semibold">
                      ⇄ {formatEUR(selectedStats.transfer, lang)}
                    </span>
                  )}
                </div>
              </div>

              {/* Month badges & duplicate counts */}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {selectedStats.months.map(([mk, cnt]) => (
                  <span
                    key={mk}
                    className="px-2 py-0.5 rounded-md border border-[#DEDAD6] dark:border-[#3D3D3D] bg-white dark:bg-[#1B1B1B] font-mono tabular-nums"
                  >
                    {mk}: <strong>{cnt}</strong>
                  </span>
                ))}
                {alreadySavedDupCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-[#0E8420]/12 text-[#0E8420] dark:bg-[#26A269]/20 dark:text-[#26A269] font-medium">
                    {isBg
                      ? `${alreadySavedDupCount} вече записани`
                      : `${alreadySavedDupCount} already saved`}
                  </span>
                )}
                {withinBatchDupCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-[#E99002]/15 text-[#B86E00] dark:bg-[#F5A623]/20 dark:text-[#F5A623] font-medium">
                    {isBg
                      ? `${withinBatchDupCount} дубликат(а) в JSON`
                      : `${withinBatchDupCount} duplicate(s) in JSON`}
                  </span>
                )}
                {validationErrors.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowErrors((prev) => !prev)}
                    className="px-2 py-0.5 rounded-md bg-[#C7162B]/12 text-[#C7162B] dark:text-[#FF7B89] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>
                      {isBg
                        ? `${validationErrors.length} грешка(и) при валидация`
                        : `${validationErrors.length} validation error(s)`}
                    </span>
                  </button>
                )}
              </div>

              {(alreadySavedDupCount > 0 || withinBatchDupCount > 0) && (
                <div className="rounded-lg border border-[#E99002]/40 bg-[#FFF7E8] dark:bg-[#2B2418] px-3.5 py-2.5 text-xs text-[#8A5200] dark:text-[#F8C15C] flex items-start gap-2.5">
                  <Copy className="w-4 h-4 shrink-0 mt-0.5 text-[#D98200] dark:text-[#F5A623]" />
                  <div className="min-w-0 leading-relaxed">
                    <p className="font-semibold">
                      {isBg
                        ? `Открити са ${alreadySavedDupCount + withinBatchDupCount} дублирани записа — отбелязани са и няма да бъдат добавени.`
                        : `Found ${alreadySavedDupCount + withinBatchDupCount} duplicate entries — flagged and will not be added.`}
                    </p>
                    <p className="text-[11px] opacity-90 mt-0.5">
                      {isBg
                        ? `${alreadySavedDupCount > 0 ? `${alreadySavedDupCount} вече съществуват в приложението` : ''}${alreadySavedDupCount > 0 && withinBatchDupCount > 0 ? ' · ' : ''}${withinBatchDupCount > 0 ? `${withinBatchDupCount} се повтарят вътре в JSON файла (запазва се само първият)` : ''}`
                        : `${alreadySavedDupCount > 0 ? `${alreadySavedDupCount} already saved in your records` : ''}${alreadySavedDupCount > 0 && withinBatchDupCount > 0 ? ' · ' : ''}${withinBatchDupCount > 0 ? `${withinBatchDupCount} repeated inside the JSON file (only the first is kept)` : ''}`}
                    </p>
                  </div>
                </div>
              )}

              {validationErrors.length > 0 && showErrors && (
                <div className="rounded-lg border border-[#C7162B]/30 bg-[#C7162B]/8 px-3 py-2 max-h-28 overflow-y-auto text-[11px] text-[#C7162B] dark:text-[#FF7B89] space-y-1">
                  {validationErrors.map((err) => (
                    <p key={`${err.index}-${err.message}`}>
                      <strong>#{err.index}:</strong> {err.message}
                    </p>
                  ))}
                </div>
              )}
            </div>

            {/* Scrollable Preview Rows */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#ECE9E6] dark:divide-[#353535]">
              {visibleRows.map((row) => {
                const realIdx = rows.indexOf(row);
                const isAlreadySaved = row.duplicateReason === 'already_saved';
                const isBatchDup = row.duplicateReason === 'within_batch';
                const isDuplicate = isAlreadySaved || isBatchDup;
                const isFuzzy = row.duplicateMatchType === 'fuzzy_merchant';
                const selectValue = row.isTransfer
                  ? row.toAccountId === ACCOUNT_ID_CREDIT
                    ? '__transfer_credit'
                    : row.toAccountId === ACCOUNT_ID_CASH
                    ? '__transfer_cash'
                    : '__transfer_revolut'
                  : row.subcategoryId;

                return (
                  <div
                    key={`${row.deterministicId}_${realIdx}`}
                    className={`px-4 sm:px-5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
                      isAlreadySaved
                        ? 'opacity-65 bg-[#F4F7F4] dark:bg-[#212622] border-l-4 border-l-[#0E8420]/60'
                        : isBatchDup
                        ? 'opacity-75 bg-[#FFF7E8] dark:bg-[#2B2418] border-l-4 border-l-[#E99002]'
                        : row.selected
                        ? 'bg-white dark:bg-[#2C2C2C]'
                        : 'opacity-65 bg-[#FAF9F8] dark:bg-[#252525]'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        disabled={isDuplicate}
                        onClick={() => toggleRow(realIdx)}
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
                          <span className="px-1.5 py-0.5 rounded-sm border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F5F3F1] dark:bg-[#1E1E1E] text-[10px] font-medium">
                            {row.isTransfer
                              ? `${getAccountShortLabel(row.accountId, lang)} → ${getAccountShortLabel(row.toAccountId, lang)}`
                              : getAccountShortLabel(row.accountId, lang)}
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
                                ? `Дубликат в JSON · Пропусната${isFuzzy ? ' (подобно име)' : ''}`
                                : `Duplicate in JSON · Skipped${isFuzzy ? ' (similar merchant)' : ''}`}
                            </span>
                          )}
                          {row.currencyWarning && (
                            <span className="px-1.5 py-0.5 rounded-sm bg-[#E99002]/15 text-[#B86E00] text-[10px]">
                              {row.currencyWarning}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-[#5E5C64] dark:text-[#9A9996] mt-0.5">
                          <span>
                            {row.date}
                            {row.time ? ` ${row.time}` : ''}
                          </span>
                          <span className="font-sans">· {row.rawCategory}</span>
                        </div>
                        {isDuplicate && row.duplicateOf && (
                          <p className="text-[11px] text-[#7A5008] dark:text-[#E8BA67] mt-0.5 truncate">
                            {isBg ? 'Съвпада с: ' : 'Matches: '}
                            <span className="font-mono tabular-nums">{row.duplicateOf}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between lg:justify-end gap-3 pl-8 lg:pl-0 shrink-0">
                      <select
                        value={selectValue}
                        disabled={isDuplicate}
                        onChange={(e) => updateRowCategory(realIdx, e.target.value)}
                        aria-label={row.merchant}
                        className="min-h-[34px] max-w-[235px] px-2.5 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] bg-[#F7F6F5] dark:bg-[#1B1B1B] text-xs focus:outline-none focus:ring-2 focus:ring-[#E95420] disabled:opacity-60"
                      >
                        <optgroup label={isBg ? 'Разход / Сметка' : 'Expense / Bill'}>
                          {subcategoryOptions.expenseOpts.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label={isBg ? 'Приход' : 'Income'}>
                          {subcategoryOptions.incomeOpts.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label={isBg ? 'Вътрешен трансфер' : 'Internal Transfer'}>
                          <option value="__transfer_revolut">
                            {isBg ? 'Трансфер → Revolut' : 'Transfer → Revolut'}
                          </option>
                          <option value="__transfer_cash">
                            {isBg ? 'Трансфер → Кеш' : 'Transfer → Cash'}
                          </option>
                          <option value="__transfer_credit">
                            {isBg ? 'Погасяване → Кредитна' : 'Repay → Credit Card'}
                          </option>
                        </optgroup>
                      </select>

                      <span
                        className={`font-mono tabular-nums text-sm font-bold whitespace-nowrap min-w-[82px] text-right ${
                          isDuplicate
                            ? 'line-through opacity-60'
                            : row.isTransfer
                            ? 'text-[#3584E4]'
                            : row.type === 'income'
                            ? 'text-[#0E8420] dark:text-[#26A269]'
                            : ''
                        }`}
                      >
                        {row.isTransfer ? '' : row.type === 'income' ? '+' : '-'}
                        {formatEUR(row.amount, lang)}
                      </span>
                    </div>
                  </div>
                );
              })}

              {visibleRows.length === 0 && (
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
                  ? `${selectedRows.length} за импорт${alreadySavedDupCount + withinBatchDupCount > 0 ? ` · ${alreadySavedDupCount + withinBatchDupCount} пропуснати дубликата` : ''}`
                  : `${selectedRows.length} to import${alreadySavedDupCount + withinBatchDupCount > 0 ? ` · ${alreadySavedDupCount + withinBatchDupCount} duplicate(s) skipped` : ''}`}
              </p>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-[#DEDAD6] dark:border-[#3D3D3D] text-xs font-medium hover:bg-[#EFECE8] dark:hover:bg-[#383838] cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  disabled={selectedRows.length === 0 || saving}
                  onClick={handleSaveSelected}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#E95420] hover:bg-[#D34615] text-white text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-45 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {saving
                      ? t.saving
                      : isBg
                      ? `Импортирай (${selectedRows.length})`
                      : `Import (${selectedRows.length})`}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
