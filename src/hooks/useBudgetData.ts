import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  testFirestoreConnection,
} from '../lib/firebase';
import {
  AuthFlowStatus,
  BudgetGroup,
  BudgetLineItem,
  Language,
  MoneyBucket,
  MonthlyBudget,
  PaymentAccount,
  ThemeMode,
  TransactionEntry,
  TransactionStatus,
  UserSettings,
} from '../types/budget';
import {
  createSampleMonthTransactions,
  createSeedMayItems,
} from '../data/seedTemplate';
import {
  cloneMonthItemsWithoutCarryover,
  getCurrentMonthKey,
  round2,
} from '../lib/calculations';
import { deriveMoneyBucket } from '../lib/cashFlowForecast';
import {
  ACCOUNT_ID_CASH,
  ACCOUNT_ID_DEBIT,
  computeAccountSummary,
  loadBaseAccounts,
  migrateTransactionAccount,
  recalculateAccountBalances,
  saveBaseAccounts,
} from '../lib/accounts';

export interface TransactionPayloadInput {
  id?: string;
  lineItemId?: string;
  group: BudgetGroup;
  bucket?: MoneyBucket;
  status?: TransactionStatus;
  accountId?: string;
  isTransfer?: boolean;
  toAccountId?: string;
  amount: number;
  note: string;
  date: string;
  time?: string;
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

export function useBudgetData() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthFlowStatus>('checking');

  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [monthsMap, setMonthsMap] = useState<Record<string, MonthlyBudget>>({});
  const [monthsLoaded, setMonthsLoaded] = useState(false);
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(() => getCurrentMonthKey());
  const [transactions, setTransactions] = useState<TransactionEntry[]>([]);
  const [txLoading, setTxLoading] = useState(false);
  const [localLanguage, setLocalLanguage] = useState<Language>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('cf_lang') : null;
    return saved === 'bg' ? 'bg' : 'en';
  });
  const [localTheme, setLocalTheme] = useState<ThemeMode>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('cf_theme') : null;
    return saved === 'dark' ? 'dark' : 'light';
  });

  const seedingRef = useRef(false);
  const monthsMapRef = useRef<Record<string, MonthlyBudget>>({});
  const monthMutationQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    monthsMapRef.current = monthsMap;
  }, [monthsMap]);

  const enqueueMonthMutation = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = monthMutationQueueRef.current.then(task, task);
    monthMutationQueueRef.current = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }, []);

  // Sync dark class onto <html>
  const activeTheme: ThemeMode = settings?.theme ?? localTheme;
  const activeLanguage: Language = settings?.language ?? localLanguage;

  // Base PaymentAccounts persisted in localStorage (with migration)
  const [baseAccounts, setBaseAccounts] = useState<PaymentAccount[]>(() =>
    loadBaseAccounts(activeLanguage, null)
  );

  useEffect(() => {
    setBaseAccounts(loadBaseAccounts(activeLanguage, user?.uid ?? null));
  }, [activeLanguage, user?.uid]);

  const updateBaseAccounts = useCallback(
    (nextAccounts: PaymentAccount[]) => {
      setBaseAccounts(nextAccounts);
      saveBaseAccounts(nextAccounts, user?.uid ?? null);
    },
    [user?.uid]
  );

  // Recalculate live account balances from base accounts + cleared transactions
  const accounts = useMemo(
    () => recalculateAccountBalances(baseAccounts, transactions),
    [baseAccounts, transactions]
  );

  const accountSummary = useMemo(() => computeAccountSummary(accounts), [accounts]);

  useEffect(() => {
    const root = document.documentElement;
    if (activeTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('cf_theme', activeTheme);
  }, [activeTheme]);

  useEffect(() => {
    localStorage.setItem('cf_lang', activeLanguage);
  }, [activeLanguage]);

  // Initial Firestore connection check
  useEffect(() => {
    testFirestoreConnection();
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setSettings(null);
        setMonthsMap({});
        setMonthsLoaded(false);
        setTransactions([]);
        setAuthStatus((prev) =>
          prev === 'error' || prev === 'cancelled' ? prev : 'idle'
        );
      } else {
        setAuthError(null);
        setAuthStatus('verifying');
      }
    });
    return () => unsub();
  }, []);

  // Bootstrap UserSettings on first sign-in without pre-seeding demo months
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;

    async function bootstrapUser(u: User) {
      if (seedingRef.current) return;
      seedingRef.current = true;
      const userPath = `users/${u.uid}`;
      const userRef = doc(db, 'users', u.uid);

      try {
        const snap = await getDoc(userRef);
        if (cancelled) return;

        if (!snap.exists()) {
          const initialSettings: UserSettings = {
            uid: u.uid,
            language: localLanguage,
            theme: localTheme,
            currency: 'EUR',
            defaultSeeded: true,
            updatedAt: serverTimestamp(),
          };
          await setDoc(userRef, initialSettings);
        } else {
          const data = snap.data() as UserSettings;
          if (!data.defaultSeeded) {
            await updateDoc(userRef, {
              defaultSeeded: true,
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, userPath);
      } finally {
        seedingRef.current = false;
      }
    }

    bootstrapUser(user);

    const userUnsub = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) {
          setSettings(snap.data() as UserSettings);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }
    );

    const monthsPath = `users/${user.uid}/months`;
    const monthsQuery = query(
      collection(db, 'users', user.uid, 'months'),
      where('ownerId', '==', user.uid)
    );
    const monthsUnsub = onSnapshot(
      monthsQuery,
      (snapshot) => {
        const nextMap: Record<string, MonthlyBudget> = {};
        snapshot.forEach((d) => {
          const data = d.data() as MonthlyBudget;
          nextMap[data.monthKey || d.id] = {
            ...data,
            monthKey: data.monthKey || d.id,
          };
        });
        monthsMapRef.current = nextMap;
        setMonthsMap(nextMap);
        setMonthsLoaded(true);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, monthsPath);
      }
    );

    return () => {
      cancelled = true;
      userUnsub();
      monthsUnsub();
    };
  }, [authReady, user]);

  // Subscribe to transactions for selected month when that month exists
  const currentMonth = monthsMap[selectedMonthKey] ?? null;
  const currentMonthExists = Boolean(currentMonth);

  useEffect(() => {
    if (!authReady || !user || !currentMonthExists) {
      setTransactions([]);
      setTxLoading(false);
      return;
    }

    setTxLoading(true);
    const txPath = `users/${user.uid}/months/${selectedMonthKey}/transactions`;
    const txQuery = query(
      collection(db, 'users', user.uid, 'months', selectedMonthKey, 'transactions'),
      where('ownerId', '==', user.uid)
    );

    const unsub = onSnapshot(
      txQuery,
      (snapshot) => {
        const list: TransactionEntry[] = [];
        snapshot.forEach((d) => {
          const raw = d.data() as Omit<
            TransactionEntry,
            'id' | 'bucket' | 'status' | 'accountId'
          > & {
            bucket?: MoneyBucket;
            status?: TransactionStatus;
            accountId?: string;
          };
          const migrated = migrateTransactionAccount(raw);
          list.push({
            ...migrated,
            id: d.id,
            bucket: raw.bucket ?? deriveMoneyBucket(raw.group),
            status: raw.status ?? 'cleared',
          });
        });
        list.sort((a, b) => {
          if (a.date !== b.date) return b.date.localeCompare(a.date);
          const ta = a.time || '';
          const tb = b.time || '';
          if (ta !== tb) return tb.localeCompare(ta);
          return b.id.localeCompare(a.id);
        });
        setTransactions(list);
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(
              `cf_tx_cache_${user.uid}_${selectedMonthKey}`,
              JSON.stringify(list)
            );
          } catch {
            // Ignore localStorage quota issues
          }
        }
        setTxLoading(false);
      },
      (err) => {
        setTxLoading(false);
        handleFirestoreError(err, OperationType.LIST, txPath);
      }
    );

    return () => unsub();
  }, [authReady, user, selectedMonthKey, currentMonthExists]);

  const sortedMonths = useMemo(() => {
    return Object.values(monthsMap).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }, [monthsMap]);

  const signInWithGoogle = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthStatus('opening_popup');
    try {
      await signInWithPopup(auth, googleProvider);
      setAuthStatus('verifying');
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        msg.includes('auth/popup-closed-by-user')
      ) {
        setAuthStatus('cancelled');
      } else {
        setAuthStatus('error');
      }
      setAuthError(msg);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const clearAuthFeedback = useCallback(() => {
    setAuthError(null);
    setAuthStatus('idle');
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
    setAuthError(null);
    setAuthStatus('idle');
  }, []);

  const setLanguage = useCallback(
    async (lang: Language) => {
      setLocalLanguage(lang);
      if (!user) return;
      const path = `users/${user.uid}`;
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          language: lang,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user]
  );

  const toggleTheme = useCallback(async () => {
    const nextTheme: ThemeMode = activeTheme === 'dark' ? 'light' : 'dark';
    setLocalTheme(nextTheme);
    if (!user) return;
    const path = `users/${user.uid}`;
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        theme: nextTheme,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }, [activeTheme, user]);

  const createMonth = useCallback(
    async (
      targetMonthKey: string,
      mode: 'blank' | 'recurring' | 'template' = 'blank'
    ) => {
      if (!user) return;
      const [yStr, mStr] = targetMonthKey.split('-');
      const year = Number(yStr);
      const month = Number(mStr);

      const priorMonths = sortedMonths.filter((m) => m.monthKey < targetMonthKey);
      const sourceMonth =
        priorMonths.length > 0
          ? priorMonths[priorMonths.length - 1]
          : sortedMonths[sortedMonths.length - 1];

      let items: BudgetLineItem[] =
        mode === 'recurring' && sourceMonth
          ? cloneMonthItemsWithoutCarryover(sourceMonth.items)
          : mode === 'template'
          ? createSeedMayItems().map((item) => ({
              ...item,
              budgetAmount: item.key === 'prev_month' ? 0 : item.budgetAmount,
              actualAmount: 0,
            }))
          : [];

      const path = `users/${user.uid}/months/${targetMonthKey}`;
      const monthRef = doc(db, 'users', user.uid, 'months', targetMonthKey);

      try {
        if (mode === 'template') {
          const sampleTxs = createSampleMonthTransactions();
          // Reflect cleared non-transfer sample transactions in line item actuals
          items = items.map((item) => {
            const matchedSum = sampleTxs
              .filter(
                (tx) =>
                  !tx.isTransfer &&
                  tx.status === 'cleared' &&
                  tx.lineItemId === item.id
              )
              .reduce((acc, tx) => round2(acc + tx.amount), 0);
            return matchedSum > 0 ? { ...item, actualAmount: matchedSum } : item;
          });

          const batch = writeBatch(db);
          batch.set(monthRef, {
            ownerId: user.uid,
            monthKey: targetMonthKey,
            year,
            month,
            items: items.slice(0, 100),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          sampleTxs.forEach((sample, idx) => {
            const day = String(sample.dayOfMonth).padStart(2, '0');
            const txId = `seed_${Date.now().toString(36)}_${idx}`;
            const txRef = doc(
              db,
              'users',
              user.uid,
              'months',
              targetMonthKey,
              'transactions',
              txId
            );
            batch.set(txRef, {
              ownerId: user.uid,
              monthKey: targetMonthKey,
              lineItemId: sample.lineItemId,
              group: sample.group,
              bucket: sample.bucket,
              status: sample.status,
              accountId: sample.accountId,
              ...(sample.isTransfer ? { isTransfer: true } : {}),
              ...(sample.toAccountId ? { toAccountId: sample.toAccountId } : {}),
              amount: sample.amount,
              note: sample.note,
              date: `${targetMonthKey}-${day}`,
              ...(sample.categoryId ? { categoryId: sample.categoryId } : {}),
              ...(sample.subcategoryId ? { subcategoryId: sample.subcategoryId } : {}),
              subcategoryNameEn: sample.subcategoryNameEn,
              subcategoryNameBg: sample.subcategoryNameBg,
              createdAt: serverTimestamp(),
            });
          });

          await batch.commit();
        } else {
          await setDoc(monthRef, {
            ownerId: user.uid,
            monthKey: targetMonthKey,
            year,
            month,
            items: items.slice(0, 100),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [sortedMonths, user]
  );

  const updateLineItem = useCallback(
    async (monthKey: string, itemId: string, updates: Partial<BudgetLineItem>) => {
      if (!user) return;
      return enqueueMonthMutation(async () => {
        const target = monthsMapRef.current[monthKey];
        if (!target) return;

        const updatedItems = target.items.map((item) => {
          if (item.id !== itemId) return item;
          return {
            ...item,
            ...updates,
            budgetAmount:
              updates.budgetAmount !== undefined
                ? round2(Math.max(0, updates.budgetAmount))
                : item.budgetAmount,
            actualAmount:
              updates.actualAmount !== undefined
                ? round2(Math.max(0, updates.actualAmount))
                : item.actualAmount,
          };
        });

        const path = `users/${user.uid}/months/${monthKey}`;
        try {
          await updateDoc(doc(db, 'users', user.uid, 'months', monthKey), {
            items: updatedItems,
            updatedAt: serverTimestamp(),
          });
          monthsMapRef.current = {
            ...monthsMapRef.current,
            [monthKey]: { ...target, items: updatedItems },
          };
          setMonthsMap(monthsMapRef.current);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      });
    },
    [enqueueMonthMutation, user]
  );

  const addLineItem = useCallback(
    async (
      monthKey: string,
      payload: {
        group: BudgetGroup;
        labelEn: string;
        labelBg: string;
        dueDate: string;
        budgetAmount: number;
        isRecurring: boolean;
        categoryId?: string;
        subcategoryId?: string;
      }
    ) => {
      if (!user) return;
      return enqueueMonthMutation(async () => {
        const target = monthsMapRef.current[monthKey];
        if (!target || target.items.length >= 100) return;

        const id = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const newItem: BudgetLineItem = {
          id,
          group: payload.group,
          key: id,
          labelEn: payload.labelEn.trim().slice(0, 80),
          labelBg: (payload.labelBg.trim() || payload.labelEn.trim()).slice(0, 80),
          dueDate: payload.dueDate.trim().slice(0, 20),
          budgetAmount: round2(Math.max(0, payload.budgetAmount)),
          actualAmount: 0,
          isRecurring: payload.isRecurring,
          highlightType: payload.group === 'savings' ? 'vault' : 'none',
          ...(payload.categoryId ? { categoryId: payload.categoryId } : {}),
          ...(payload.subcategoryId ? { subcategoryId: payload.subcategoryId } : {}),
        };

        const updatedItems = [...target.items, newItem];
        const path = `users/${user.uid}/months/${monthKey}`;
        try {
          await updateDoc(doc(db, 'users', user.uid, 'months', monthKey), {
            items: updatedItems,
            updatedAt: serverTimestamp(),
          });
          monthsMapRef.current = {
            ...monthsMapRef.current,
            [monthKey]: { ...target, items: updatedItems },
          };
          setMonthsMap(monthsMapRef.current);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      });
    },
    [enqueueMonthMutation, user]
  );

  const deleteLineItem = useCallback(
    async (monthKey: string, itemId: string) => {
      if (!user) return;
      return enqueueMonthMutation(async () => {
        const target = monthsMapRef.current[monthKey];
        if (!target) return;

        const filtered = target.items.filter((i) => i.id !== itemId);
        const path = `users/${user.uid}/months/${monthKey}`;
        try {
          await updateDoc(doc(db, 'users', user.uid, 'months', monthKey), {
            items: filtered,
            updatedAt: serverTimestamp(),
          });
          monthsMapRef.current = {
            ...monthsMapRef.current,
            [monthKey]: { ...target, items: filtered },
          };
          setMonthsMap(monthsMapRef.current);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      });
    },
    [enqueueMonthMutation, user]
  );

  const logTransaction = useCallback(
    async (monthKey: string, payload: TransactionPayloadInput) => {
      if (!user) return;
      return enqueueMonthMutation(async () => {
        const target = monthsMapRef.current[monthKey];
        if (!target) return;

        const safeAmount = round2(Math.max(0, Math.min(payload.amount, 10_000_000)));
        if (safeAmount <= 0) return;

        const safeId = (val?: string) =>
          val && /^[a-zA-Z0-9_-]{1,64}$/.test(val) ? val : undefined;

        const resolvedAccountId = safeId(payload.accountId) || ACCOUNT_ID_DEBIT;
        const resolvedIsTransfer = Boolean(payload.isTransfer);
        const resolvedToAccountId = resolvedIsTransfer
          ? safeId(payload.toAccountId) || ACCOUNT_ID_CASH
          : undefined;

        if (resolvedIsTransfer && resolvedAccountId === resolvedToAccountId) {
          return;
        }

        const txId = `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const txRef = doc(db, 'users', user.uid, 'months', monthKey, 'transactions', txId);
        const monthRef = doc(db, 'users', user.uid, 'months', monthKey);

        if (resolvedIsTransfer) {
          const transferEn = (payload.subcategoryNameEn || 'Internal Transfer')
            .trim()
            .slice(0, 100);
          const transferBg = (payload.subcategoryNameBg || 'Вътрешен трансфер')
            .trim()
            .slice(0, 100);

          try {
            await setDoc(txRef, {
              ownerId: user.uid,
              monthKey,
              lineItemId: 'internal_transfer',
              group: 'variable',
              bucket: 'living',
              status: payload.status ?? 'cleared',
              accountId: resolvedAccountId,
              isTransfer: true,
              toAccountId: resolvedToAccountId,
              amount: safeAmount,
              note: payload.note.trim().slice(0, 200),
              date: payload.date,
              subcategoryNameEn: transferEn,
              subcategoryNameBg: transferBg,
              createdAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(
              err,
              OperationType.WRITE,
              `users/${user.uid}/months/${monthKey}/transactions/${txId}`
            );
          }
          return;
        }

        const selectedCategoryId = safeId(payload.categoryId || payload.newItem?.categoryId);
        const selectedSubcategoryId = safeId(
          payload.subcategoryId || payload.newItem?.subcategoryId
        );

        let resolvedLineItemId = payload.lineItemId || '';
        let resolvedCategoryId = selectedCategoryId;
        let resolvedSubcategoryId = selectedSubcategoryId;
        let resolvedSubNameEn = (payload.subcategoryNameEn || payload.newItem?.labelEn || '')
          .trim()
          .slice(0, 100);
        let resolvedSubNameBg = (payload.subcategoryNameBg || payload.newItem?.labelBg || '')
          .trim()
          .slice(0, 100);
        let updatedItems = target.items;

        const existingItem = resolvedLineItemId
          ? target.items.find((i) => i.id === resolvedLineItemId)
          : undefined;

        if (existingItem) {
          resolvedCategoryId = resolvedCategoryId || safeId(existingItem.categoryId);
          resolvedSubcategoryId = resolvedSubcategoryId || safeId(existingItem.subcategoryId);
          if (!resolvedSubNameEn) resolvedSubNameEn = existingItem.labelEn.slice(0, 100);
          if (!resolvedSubNameBg) resolvedSubNameBg = existingItem.labelBg.slice(0, 100);

          updatedItems = target.items.map((item) => {
            if (item.id !== resolvedLineItemId) return item;
            return {
              ...item,
              actualAmount: round2(item.actualAmount + safeAmount),
              ...(selectedCategoryId ? { categoryId: selectedCategoryId } : {}),
              ...(selectedSubcategoryId ? { subcategoryId: selectedSubcategoryId } : {}),
            };
          });
        } else if (payload.newItem && target.items.length < 100) {
          resolvedLineItemId = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          const createdItem: BudgetLineItem = {
            id: resolvedLineItemId,
            group: payload.group,
            key: resolvedLineItemId,
            labelEn: payload.newItem.labelEn.trim().slice(0, 80),
            labelBg: (payload.newItem.labelBg.trim() || payload.newItem.labelEn.trim()).slice(
              0,
              80
            ),
            dueDate: '',
            budgetAmount: 0,
            actualAmount: safeAmount,
            isRecurring: false,
            highlightType: payload.group === 'savings' ? 'vault' : 'none',
            categoryId: payload.newItem.categoryId,
            ...(payload.newItem.subcategoryId
              ? { subcategoryId: payload.newItem.subcategoryId }
              : {}),
          };
          updatedItems = [...target.items, createdItem];
        } else {
          return;
        }

        const resolvedBucket: MoneyBucket = payload.bucket ?? deriveMoneyBucket(payload.group);
        const resolvedStatus: TransactionStatus = payload.status ?? 'cleared';

        const batch = writeBatch(db);
        batch.set(txRef, {
          ownerId: user.uid,
          monthKey,
          lineItemId: resolvedLineItemId,
          group: payload.group,
          bucket: resolvedBucket,
          status: resolvedStatus,
          accountId: resolvedAccountId,
          amount: safeAmount,
          note: payload.note.trim().slice(0, 200),
          date: payload.date,
          ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
          ...(resolvedSubcategoryId ? { subcategoryId: resolvedSubcategoryId } : {}),
          ...(resolvedSubNameEn ? { subcategoryNameEn: resolvedSubNameEn } : {}),
          ...(resolvedSubNameBg ? { subcategoryNameBg: resolvedSubNameBg } : {}),
          createdAt: serverTimestamp(),
        });
        batch.update(monthRef, {
          items: updatedItems,
          updatedAt: serverTimestamp(),
        });

        try {
          await batch.commit();
          monthsMapRef.current = {
            ...monthsMapRef.current,
            [monthKey]: { ...target, items: updatedItems },
          };
          setMonthsMap(monthsMapRef.current);
        } catch (err) {
          handleFirestoreError(
            err,
            OperationType.WRITE,
            `users/${user.uid}/months/${monthKey}/transactions/${txId}`
          );
        }
      });
    },
    [enqueueMonthMutation, user]
  );

  const deleteTransaction = useCallback(
    async (monthKey: string, tx: TransactionEntry) => {
      if (!user) return;
      return enqueueMonthMutation(async () => {
        const target = monthsMapRef.current[monthKey];
        if (!target) return;

        const txRef = doc(db, 'users', user.uid, 'months', monthKey, 'transactions', tx.id);
        const monthRef = doc(db, 'users', user.uid, 'months', monthKey);

        if (tx.isTransfer) {
          try {
            const batch = writeBatch(db);
            batch.delete(txRef);
            await batch.commit();
          } catch (err) {
            handleFirestoreError(
              err,
              OperationType.DELETE,
              `users/${user.uid}/months/${monthKey}/transactions/${tx.id}`
            );
          }
          return;
        }

        const updatedItems = target.items.map((item) =>
          item.id === tx.lineItemId
            ? { ...item, actualAmount: round2(Math.max(0, item.actualAmount - tx.amount)) }
            : item
        );

        const batch = writeBatch(db);
        batch.delete(txRef);
        batch.update(monthRef, {
          items: updatedItems,
          updatedAt: serverTimestamp(),
        });

        try {
          await batch.commit();
          monthsMapRef.current = {
            ...monthsMapRef.current,
            [monthKey]: { ...target, items: updatedItems },
          };
          setMonthsMap(monthsMapRef.current);
        } catch (err) {
          handleFirestoreError(
            err,
            OperationType.DELETE,
            `users/${user.uid}/months/${monthKey}/transactions/${tx.id}`
          );
        }
      });
    },
    [enqueueMonthMutation, user]
  );

  const updateTransaction = useCallback(
    async (monthKey: string, oldTx: TransactionEntry, payload: TransactionPayloadInput) => {
      if (!user) return;
      return enqueueMonthMutation(async () => {
        const target = monthsMapRef.current[monthKey];
        if (!target) return;

        const safeAmount = round2(Math.max(0, Math.min(payload.amount, 10_000_000)));
        if (safeAmount <= 0) return;

        const safeId = (val?: string) =>
          val && /^[a-zA-Z0-9_-]{1,64}$/.test(val) ? val : undefined;

        const resolvedAccountId =
          safeId(payload.accountId) || oldTx.accountId || ACCOUNT_ID_DEBIT;
        const resolvedIsTransfer = Boolean(payload.isTransfer);
        const resolvedToAccountId = resolvedIsTransfer
          ? safeId(payload.toAccountId) || oldTx.toAccountId || ACCOUNT_ID_CASH
          : undefined;

        if (resolvedIsTransfer && resolvedAccountId === resolvedToAccountId) {
          return;
        }

        const txRef = doc(db, 'users', user.uid, 'months', monthKey, 'transactions', oldTx.id);
        const monthRef = doc(db, 'users', user.uid, 'months', monthKey);

        // First revert oldTx impact on budget line items if it wasn't a transfer
        let nextItems = oldTx.isTransfer
          ? target.items
          : target.items.map((item) =>
              item.id === oldTx.lineItemId
                ? {
                    ...item,
                    actualAmount: round2(Math.max(0, item.actualAmount - oldTx.amount)),
                  }
                : item
            );

        if (resolvedIsTransfer) {
          const transferEn = (payload.subcategoryNameEn || 'Internal Transfer')
            .trim()
            .slice(0, 100);
          const transferBg = (payload.subcategoryNameBg || 'Вътрешен трансфер')
            .trim()
            .slice(0, 100);

          const batch = writeBatch(db);
          batch.update(txRef, {
            lineItemId: 'internal_transfer',
            group: 'variable',
            bucket: 'living',
            status: payload.status ?? oldTx.status ?? 'cleared',
            accountId: resolvedAccountId,
            isTransfer: true,
            toAccountId: resolvedToAccountId,
            amount: safeAmount,
            note: payload.note.trim().slice(0, 200),
            date: payload.date,
            subcategoryNameEn: transferEn,
            subcategoryNameBg: transferBg,
          });
          if (!oldTx.isTransfer) {
            batch.update(monthRef, {
              items: nextItems,
              updatedAt: serverTimestamp(),
            });
          }

          try {
            await batch.commit();
            if (!oldTx.isTransfer) {
              monthsMapRef.current = {
                ...monthsMapRef.current,
                [monthKey]: { ...target, items: nextItems },
              };
              setMonthsMap(monthsMapRef.current);
            }
          } catch (err) {
            handleFirestoreError(
              err,
              OperationType.UPDATE,
              `users/${user.uid}/months/${monthKey}/transactions/${oldTx.id}`
            );
          }
          return;
        }

        const selectedCategoryId = safeId(payload.categoryId || payload.newItem?.categoryId);
        const selectedSubcategoryId = safeId(
          payload.subcategoryId || payload.newItem?.subcategoryId
        );

        let resolvedLineItemId = payload.lineItemId || '';
        let resolvedCategoryId = selectedCategoryId;
        let resolvedSubcategoryId = selectedSubcategoryId;
        let resolvedSubNameEn = (payload.subcategoryNameEn || payload.newItem?.labelEn || '')
          .trim()
          .slice(0, 100);
        let resolvedSubNameBg = (payload.subcategoryNameBg || payload.newItem?.labelBg || '')
          .trim()
          .slice(0, 100);

        const existingTarget = resolvedLineItemId
          ? nextItems.find((i) => i.id === resolvedLineItemId)
          : undefined;

        if (existingTarget) {
          resolvedCategoryId = resolvedCategoryId || safeId(existingTarget.categoryId);
          resolvedSubcategoryId = resolvedSubcategoryId || safeId(existingTarget.subcategoryId);
          if (!resolvedSubNameEn) resolvedSubNameEn = existingTarget.labelEn.slice(0, 100);
          if (!resolvedSubNameBg) resolvedSubNameBg = existingTarget.labelBg.slice(0, 100);

          nextItems = nextItems.map((item) =>
            item.id === resolvedLineItemId
              ? {
                  ...item,
                  actualAmount: round2(item.actualAmount + safeAmount),
                  ...(selectedCategoryId ? { categoryId: selectedCategoryId } : {}),
                  ...(selectedSubcategoryId ? { subcategoryId: selectedSubcategoryId } : {}),
                }
              : item
          );
        } else if (payload.newItem && nextItems.length < 100) {
          resolvedLineItemId = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          const createdItem: BudgetLineItem = {
            id: resolvedLineItemId,
            group: payload.group,
            key: resolvedLineItemId,
            labelEn: payload.newItem.labelEn.trim().slice(0, 80),
            labelBg: (payload.newItem.labelBg.trim() || payload.newItem.labelEn.trim()).slice(
              0,
              80
            ),
            dueDate: '',
            budgetAmount: 0,
            actualAmount: safeAmount,
            isRecurring: false,
            highlightType: payload.group === 'savings' ? 'vault' : 'none',
            categoryId: payload.newItem.categoryId,
            ...(payload.newItem.subcategoryId
              ? { subcategoryId: payload.newItem.subcategoryId }
              : {}),
          };
          nextItems = [...nextItems, createdItem];
        } else {
          resolvedLineItemId = oldTx.lineItemId;
          nextItems = nextItems.map((item) =>
            item.id === resolvedLineItemId
              ? { ...item, actualAmount: round2(item.actualAmount + safeAmount) }
              : item
          );
        }

        const resolvedBucket: MoneyBucket = payload.bucket ?? deriveMoneyBucket(payload.group);
        const resolvedStatus: TransactionStatus = payload.status ?? oldTx.status ?? 'cleared';

        const batch = writeBatch(db);
        batch.update(txRef, {
          lineItemId: resolvedLineItemId,
          group: payload.group,
          bucket: resolvedBucket,
          status: resolvedStatus,
          accountId: resolvedAccountId,
          isTransfer: false,
          amount: safeAmount,
          note: payload.note.trim().slice(0, 200),
          date: payload.date,
          ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
          ...(resolvedSubcategoryId ? { subcategoryId: resolvedSubcategoryId } : {}),
          ...(resolvedSubNameEn ? { subcategoryNameEn: resolvedSubNameEn } : {}),
          ...(resolvedSubNameBg ? { subcategoryNameBg: resolvedSubNameBg } : {}),
        });
        batch.update(monthRef, {
          items: nextItems,
          updatedAt: serverTimestamp(),
        });

        try {
          await batch.commit();
          monthsMapRef.current = {
            ...monthsMapRef.current,
            [monthKey]: { ...target, items: nextItems },
          };
          setMonthsMap(monthsMapRef.current);
        } catch (err) {
          handleFirestoreError(
            err,
            OperationType.UPDATE,
            `users/${user.uid}/months/${monthKey}/transactions/${oldTx.id}`
          );
        }
      });
    },
    [enqueueMonthMutation, user]
  );

  const toggleTransactionStatus = useCallback(
    async (monthKey: string, tx: TransactionEntry) => {
      if (!user) return;
      const nextStatus: TransactionStatus = tx.status === 'cleared' ? 'upcoming' : 'cleared';
      const path = `users/${user.uid}/months/${monthKey}/transactions/${tx.id}`;
      try {
        await updateDoc(doc(db, 'users', user.uid, 'months', monthKey, 'transactions', tx.id), {
          status: nextStatus,
          bucket: tx.bucket ?? deriveMoneyBucket(tx.group),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user]
  );

  const fetchExistingTransactionsForMonths = useCallback(
    async (
      monthKeys: string[]
    ): Promise<Array<Pick<TransactionEntry, 'id' | 'date' | 'time' | 'amount' | 'note'>>> => {
      if (!user || monthKeys.length === 0) return [];
      const uniqueMonths = Array.from(new Set(monthKeys)).filter((mk) =>
        /^[0-9]{4}-[0-9]{2}$/.test(mk)
      );
      const results: Array<Pick<TransactionEntry, 'id' | 'date' | 'time' | 'amount' | 'note'>> = [];

      await Promise.all(
        uniqueMonths.map(async (monthKey) => {
          const txCol = collection(db, 'users', user.uid, 'months', monthKey, 'transactions');
          try {
            const snap = await getDocs(
              query(txCol, where('ownerId', '==', user.uid), limit(500))
            );
            snap.forEach((d) => {
              const data = d.data() as Partial<TransactionEntry>;
              results.push({
                id: d.id,
                date: data.date || '',
                ...(typeof data.time === 'string' && data.time ? { time: data.time } : {}),
                amount: typeof data.amount === 'number' ? data.amount : 0,
                note: data.note || '',
              });
            });
          } catch (err) {
            // Month may not exist yet; only report unexpected errors
            const msg = err instanceof Error ? err.message : String(err);
            if (!msg.includes('not-found') && !msg.includes('missing')) {
              handleFirestoreError(
                err,
                OperationType.LIST,
                `users/${user.uid}/months/${monthKey}/transactions`
              );
            }
          }
        })
      );

      return results;
    },
    [user]
  );

  const bulkImportTransactions = useCallback(
    async (monthKey: string, payloads: TransactionPayloadInput[]): Promise<number> => {
      if (!user || payloads.length === 0) return 0;

      return enqueueMonthMutation(async () => {
        const monthRef = doc(db, 'users', user.uid, 'months', monthKey);
        const monthPath = `users/${user.uid}/months/${monthKey}`;

        let target = monthsMapRef.current[monthKey];
        if (!target) {
          try {
            const snap = await getDoc(monthRef);
            if (snap.exists()) {
              target = {
                ...(snap.data() as MonthlyBudget),
                monthKey,
              };
            }
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, monthPath);
          }
        }

        if (!target) {
          const [yStr, mStr] = monthKey.split('-');
          const year = Number(yStr);
          const month = Number(mStr);
          const blankMonth: MonthlyBudget = {
            ownerId: user.uid,
            monthKey,
            year,
            month,
            items: [],
          };
          try {
            await setDoc(monthRef, {
              ownerId: user.uid,
              monthKey,
              year,
              month,
              items: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            target = blankMonth;
            monthsMapRef.current = {
              ...monthsMapRef.current,
              [monthKey]: target,
            };
            setMonthsMap(monthsMapRef.current);
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, monthPath);
          }
        }

        // Load existing transactions for monthKey to skip duplicates by ID or signature
        const existingDocIds = new Set<string>();
        const existingSignatures = new Set<string>();
        const existingFallbackSignatures = new Set<string>();
        try {
          const txCol = collection(db, 'users', user.uid, 'months', monthKey, 'transactions');
          const existingSnap = await getDocs(
            query(txCol, where('ownerId', '==', user.uid), limit(500))
          );
          existingSnap.forEach((d) => {
            existingDocIds.add(d.id);
            const data = d.data() as Partial<TransactionEntry>;
            const amt = typeof data.amount === 'number' ? round2(Math.abs(data.amount)).toFixed(2) : '0.00';
            const noteKey = (data.note || '').trim().toLowerCase().replace(/\s+/g, ' ');
            const timeKey = (data.time || '').trim();
            if (timeKey) {
              existingSignatures.add(`${data.date || ''}|${timeKey}|${amt}|${noteKey}`);
            } else {
              existingFallbackSignatures.add(`${data.date || ''}|${amt}|${noteKey}`);
            }
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, `${monthPath}/transactions`);
        }

        const safeId = (val?: string) =>
          val && /^[a-zA-Z0-9_-]{1,64}$/.test(val) ? val : undefined;

        const safeTime = (val?: string) =>
          val && /^[0-9]{2}:[0-9]{2}$/.test(val.trim()) ? val.trim() : undefined;

        let workingItems = [...target.items];
        const docsToWrite: Array<{
          id: string;
          data: Record<string, unknown>;
        }> = [];
        let itemsChanged = false;

        payloads.forEach((payload, idx) => {
          const safeAmount = round2(Math.max(0, Math.min(Math.abs(payload.amount), 10_000_000)));
          if (safeAmount <= 0) return;

          const cleanNote = payload.note.trim().slice(0, 200);
          const cleanNoteKey = cleanNote.toLowerCase().replace(/\s+/g, ' ');
          const resolvedTime = safeTime(payload.time);
          const explicitId = safeId(payload.id);

          const timedSignature = resolvedTime
            ? `${payload.date}|${resolvedTime}|${safeAmount.toFixed(2)}|${cleanNoteKey}`
            : undefined;
          const fallbackSignature = `${payload.date}|${safeAmount.toFixed(2)}|${cleanNoteKey}`;

          if (explicitId && existingDocIds.has(explicitId)) return;
          if (timedSignature && existingSignatures.has(timedSignature)) return;
          if (!resolvedTime && existingFallbackSignatures.has(fallbackSignature)) return;

          if (explicitId) existingDocIds.add(explicitId);
          if (timedSignature) {
            existingSignatures.add(timedSignature);
          } else {
            existingFallbackSignatures.add(fallbackSignature);
          }

          const resolvedAccountId = safeId(payload.accountId) || ACCOUNT_ID_DEBIT;
          const resolvedIsTransfer = Boolean(payload.isTransfer);
          const resolvedToAccountId = resolvedIsTransfer
            ? safeId(payload.toAccountId) || ACCOUNT_ID_CASH
            : undefined;

          if (resolvedIsTransfer && resolvedAccountId === resolvedToAccountId) return;

          const txId =
            explicitId ||
            `imp_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;

          if (resolvedIsTransfer) {
            docsToWrite.push({
              id: txId,
              data: {
                ownerId: user.uid,
                monthKey,
                lineItemId: 'internal_transfer',
                group: 'variable',
                bucket: 'living',
                status: payload.status ?? 'cleared',
                accountId: resolvedAccountId,
                isTransfer: true,
                toAccountId: resolvedToAccountId,
                amount: safeAmount,
                note: cleanNote,
                date: payload.date,
                ...(resolvedTime ? { time: resolvedTime } : {}),
                subcategoryNameEn: (payload.subcategoryNameEn || 'Internal Transfer')
                  .trim()
                  .slice(0, 100),
                subcategoryNameBg: (payload.subcategoryNameBg || 'Вътрешен трансфер')
                  .trim()
                  .slice(0, 100),
                createdAt: serverTimestamp(),
              },
            });
            return;
          }

          const selectedCategoryId = safeId(payload.categoryId || payload.newItem?.categoryId);
          const selectedSubcategoryId = safeId(
            payload.subcategoryId || payload.newItem?.subcategoryId
          );
          let resolvedSubNameEn = (payload.subcategoryNameEn || payload.newItem?.labelEn || '')
            .trim()
            .slice(0, 100);
          let resolvedSubNameBg = (payload.subcategoryNameBg || payload.newItem?.labelBg || '')
            .trim()
            .slice(0, 100);

          const matchedItem =
            (payload.lineItemId
              ? workingItems.find((i) => i.id === payload.lineItemId)
              : undefined) ||
            (selectedSubcategoryId
              ? workingItems.find(
                  (i) => i.subcategoryId === selectedSubcategoryId && i.group === payload.group
                )
              : undefined);

          let resolvedLineItemId = matchedItem?.id || '';

          if (matchedItem) {
            if (!resolvedSubNameEn) resolvedSubNameEn = matchedItem.labelEn.slice(0, 100);
            if (!resolvedSubNameBg) resolvedSubNameBg = matchedItem.labelBg.slice(0, 100);
            workingItems = workingItems.map((item) =>
              item.id === matchedItem.id
                ? {
                    ...item,
                    actualAmount: round2(item.actualAmount + safeAmount),
                  }
                : item
            );
            itemsChanged = true;
          } else if (workingItems.length < 100) {
            resolvedLineItemId = `custom_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
            const labelEn = (resolvedSubNameEn || cleanNote || 'Expense').slice(0, 80);
            const labelBg = (resolvedSubNameBg || labelEn).slice(0, 80);
            const createdItem: BudgetLineItem = {
              id: resolvedLineItemId,
              group: payload.group,
              key: resolvedLineItemId,
              labelEn,
              labelBg,
              dueDate: '',
              budgetAmount: 0,
              actualAmount: safeAmount,
              isRecurring: false,
              highlightType: payload.group === 'savings' ? 'vault' : 'none',
              ...(selectedCategoryId ? { categoryId: selectedCategoryId } : {}),
              ...(selectedSubcategoryId ? { subcategoryId: selectedSubcategoryId } : {}),
            };
            workingItems = [...workingItems, createdItem];
            itemsChanged = true;
          } else {
            return;
          }

          const resolvedBucket: MoneyBucket = payload.bucket ?? deriveMoneyBucket(payload.group);
          const resolvedStatus: TransactionStatus = payload.status ?? 'cleared';

          docsToWrite.push({
            id: txId,
            data: {
              ownerId: user.uid,
              monthKey,
              lineItemId: resolvedLineItemId,
              group: payload.group,
              bucket: resolvedBucket,
              status: resolvedStatus,
              accountId: resolvedAccountId,
              amount: safeAmount,
              note: cleanNote,
              date: payload.date,
              ...(resolvedTime ? { time: resolvedTime } : {}),
              ...(selectedCategoryId ? { categoryId: selectedCategoryId } : {}),
              ...(selectedSubcategoryId ? { subcategoryId: selectedSubcategoryId } : {}),
              ...(resolvedSubNameEn ? { subcategoryNameEn: resolvedSubNameEn } : {}),
              ...(resolvedSubNameBg ? { subcategoryNameBg: resolvedSubNameBg } : {}),
              createdAt: serverTimestamp(),
            },
          });
        });

        if (docsToWrite.length === 0) return 0;

        // Commit in chunks of 400 to stay safely within Firestore's 500-op batch limit
        const CHUNK_SIZE = 400;
        for (let start = 0; start < docsToWrite.length; start += CHUNK_SIZE) {
          const chunk = docsToWrite.slice(start, start + CHUNK_SIZE);
          const batch = writeBatch(db);
          chunk.forEach(({ id, data }) => {
            const txRef = doc(db, 'users', user.uid, 'months', monthKey, 'transactions', id);
            batch.set(txRef, data);
          });
          if (itemsChanged && start + CHUNK_SIZE >= docsToWrite.length) {
            batch.update(monthRef, {
              items: workingItems.slice(0, 100),
              updatedAt: serverTimestamp(),
            });
          }

          try {
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `${monthPath}/transactions`);
          }
        }

        if (itemsChanged) {
          monthsMapRef.current = {
            ...monthsMapRef.current,
            [monthKey]: { ...target, items: workingItems.slice(0, 100) },
          };
          setMonthsMap(monthsMapRef.current);
        }
        return docsToWrite.length;
      });
    },
    [enqueueMonthMutation, user]
  );

  return {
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
  };
}
