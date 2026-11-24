import { useCallback, useEffect, useMemo, useRef, useState, createContext, useContext, type FormEvent, type ReactNode } from 'react';
import { Link, Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ArrowRight, CalendarDays, ChartNoAxesColumn, Check, CheckCircle2, ChevronRight, Clock3, Compass, Flame, Heart, Leaf, LogOut, Pause, Pencil, Play, Plus, RotateCcw, Sparkles, Target, Timer, Trash2, X } from 'lucide-react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ClerkProvider, Show, SignIn, SignUp, useUser, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import { useGetHustleState, useImportHustleState, useSaveHustleState, type HustleState } from '@workspace/api-client-react';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';

type Goal = { id: string; title: string; dueDate: string; completedAt?: string; priority: 'gentle' | 'steady' | 'important' };
type Habit = { id: string; name: string; category: string; color: string; createdAt: string; completedDates: string[]; targetDays: number };
type FocusSession = { id: string; startedAt: string; plannedMinutes: number; completedSeconds: number };
type VisionItem = { id: string; title: string; description: string; category: string; color: string };
type CoachReflection = { id: string; date: string; mood: 'Hopeful' | 'Okay' | 'Tired' | 'Stressed' | 'Proud'; message: string; nextStep: string };
type ActiveFocus = { startedAt: number; plannedMinutes: number; elapsedBefore: number; running: boolean };
type DaymarkState = HustleState;
type ModalKind = 'goal' | 'habit' | 'vision';
type ModalState = { kind: ModalKind; item?: Goal | Habit | VisionItem } | null;

const STORAGE_KEY = 'daymark.personal-state.v1';
const LEGACY_IMPORT_CLAIM_KEY = 'hustle.legacy-import-claimed.v1';
const USER_CACHE_PREFIX = 'hustle.account-cache.v1.';
const USER_CACHE_PENDING_PREFIX = 'hustle.account-cache-pending.v1.';
const GOLD = '#f1c969';
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in the app environment');
}
const habitTone = (color: string) => {
  const value = color.toLowerCase();
  if (['#e98e73', '#f1d891', '#f1c969', '#f4d780', '#f5d990'].includes(value)) return GOLD;
  if (['#c5b4d4', '#999999', '#8f8f8f', '#a8a8a8'].includes(value)) return '#999999';
  if (['#d9d9d9', '#dedede', '#eeeeee', '#e0e0e0'].includes(value)) return '#dedede';
  return '#111111';
};
const visionTone = (color: string) => {
  const value = color.toLowerCase();
  if (['#f1d891', '#f1c969', '#f4d780', '#f5d990'].includes(value)) return GOLD;
  if (['#d2e2d0', '#f5f5f3', '#f1f1ef', '#eeeeee', '#e9e9e9'].includes(value)) return '#f1f1ef';
  return '#dedede';
};
const dayKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const addDays = (date: Date, amount: number) => { const d = new Date(date); d.setDate(d.getDate() + amount); return d; };
const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const emptyState = (): DaymarkState => ({ goals: [], habits: [], focusSessions: [], visionItems: [], reflections: [], activeFocus: null });
const accountCacheKey = (userId: string) => `${USER_CACHE_PREFIX}${userId}`;
const accountPendingKey = (userId: string) => `${USER_CACHE_PENDING_PREFIX}${userId}`;
const setLocalValue = (key: string, value: string) => { try { window.localStorage.setItem(key, value); } catch { /* Cloud sync remains available if browser storage is full. */ } };
const removeLocalValue = (key: string) => { try { window.localStorage.removeItem(key); } catch { /* The server remains the source of truth. */ } };
function cacheAccountState(userId: string, state: DaymarkState, pending = false) {
  setLocalValue(accountCacheKey(userId), JSON.stringify(state));
  if (pending) setLocalValue(accountPendingKey(userId), 'true');
  else removeLocalValue(accountPendingKey(userId));
}
function usePageMeta(title: string, description: string) {
  useEffect(() => {
    const pageTitle = `${title} · Hustle`;
    const entries = [
      ['name', 'description', description],
      ['property', 'og:title', pageTitle],
      ['property', 'og:description', description],
      ['name', 'twitter:title', pageTitle],
      ['name', 'twitter:description', description],
    ] as const;
    document.title = pageTitle;
    const prior = entries.map(([attribute, name, content]) => {
      let element = document.querySelector<HTMLMetaElement>(`meta[${attribute}="${name}"]`);
      const created = !element;
      if (!element) {
        element = document.createElement('meta');
        element.setAttribute(attribute, name);
        document.head.appendChild(element);
      }
      const previousContent = element.content;
      element.content = content;
      return { element, created, previousContent };
    });
    return () => {
      prior.forEach(({ element, created, previousContent }) => {
        if (created) element.remove();
        else element.content = previousContent;
      });
    };
  }, [title, description]);
}
function readLocalState(key: string): DaymarkState | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DaymarkState>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      habits: Array.isArray(parsed.habits) ? parsed.habits : [],
      focusSessions: Array.isArray(parsed.focusSessions) ? parsed.focusSessions : [],
      visionItems: Array.isArray(parsed.visionItems) ? parsed.visionItems : [],
      reflections: Array.isArray(parsed.reflections) ? parsed.reflections : [],
      activeFocus: parsed.activeFocus ?? null,
    } as DaymarkState;
  } catch {
    return null;
  }
}
const hasProgress = (state: DaymarkState) => Boolean(
  state.goals.length || state.habits.length || state.focusSessions.length ||
  state.visionItems.length || state.reflections.length || state.activeFocus,
);

type SyncStatus = 'saved' | 'saving' | 'error';
type AppContextType = { data: DaymarkState; setData: React.Dispatch<React.SetStateAction<DaymarkState>>; openModal: (kind: ModalKind, item?: Goal | Habit | VisionItem) => void; notify: (message: string) => void; syncStatus: SyncStatus; retrySync: () => void };
const AppContext = createContext<AppContextType | null>(null);
function useApp() { const value = useContext(AppContext); if (!value) throw new Error('Daymark context missing'); return value; }

const navItems = [
  { href: '/', label: 'Today', icon: CalendarDays },
  { href: '/goals', label: 'Daily goals', icon: Target },
  { href: '/habits', label: 'Habits', icon: Leaf },
  { href: '/insights', label: 'Insights', icon: ChartNoAxesColumn },
  { href: '/focus', label: 'Focus', icon: Timer },
  { href: '/vision', label: 'Vision board', icon: Compass },
  { href: '/coach', label: 'Guided coach', icon: Heart },
];
const dateLabel = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());
const prettyDate = (value: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(`${value}T12:00:00`));
const shortDay = (value: Date) => new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(value);

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
    logoLinkUrl: basePath || '/',
  },
  variables: {
    colorPrimary: '#111111',
    colorForeground: '#111111',
    colorBackground: '#fffefa',
    colorMutedForeground: '#707070',
    colorInput: '#d8d8d6',
    colorInputForeground: '#111111',
    colorDanger: '#9b2424',
    colorNeutral: '#111111',
    colorRing: GOLD,
    fontFamily: 'Manrope, sans-serif',
    borderRadius: '14px',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: '!w-[440px] !max-w-full !overflow-hidden !rounded-2xl !border !border-[#dededc] !bg-[#fffefa] !shadow-none',
    card: '!border-0 !bg-transparent !shadow-none !rounded-none',
    footer: '!border-0 !bg-transparent !shadow-none !rounded-none',
    headerTitle: '!text-[#111111]',
    headerSubtitle: '!text-[#686868]',
    identityPreviewEditButton: '!text-[#111111]',
    formFieldSuccessText: '!text-[#111111]',
    alertText: '!text-[#111111]',
    logoBox: '!overflow-hidden !rounded-xl',
    logoImage: '!rounded-xl',
    socialButtonsBlockButton: '!border-[#d8d8d6] !bg-white hover:!bg-[#f1f1ef]',
    socialButtonsBlockButtonText: '!text-[#111111]',
    formFieldLabel: '!text-[#444444]',
    formFieldInput: '!border-[#d8d8d6] !bg-white !text-[#111111]',
    formButtonPrimary: '!bg-[#050505] !text-white hover:!bg-[#242424]',
    footerActionText: '!text-[#686868]',
    footerActionLink: '!text-[#111111]',
    footerAction: '!text-[#666666]',
    dividerLine: '!bg-[#dededc]',
    dividerText: '!text-[#707070]',
    alert: '!border-[#dededc] !bg-[#f1f1ef]',
    otpCodeFieldInput: '!border-[#d8d8d6] !text-[#111111]',
    formFieldRow: 'w-full',
    main: '!text-[#111111]',
  },
};

function stripBase(path: string) {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

function App() {
  return <WouterRouter base={basePath}>
    <ClerkProviderWithRoutes />
  </WouterRouter>;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  return <ClerkProvider
    publishableKey={clerkPubKey}
    proxyUrl={clerkProxyUrl}
    appearance={clerkAppearance}
    signInUrl={`${basePath}/sign-in`}
    signUpUrl={`${basePath}/sign-up`}
    localization={{
      signIn: {
        start: {
          title: 'Welcome back',
          subtitle: 'Sign in to return to your Hustle space',
        },
      },
      signUp: {
        start: {
          title: 'Create your account',
          subtitle: 'Start building a space that feels like yours',
        },
      },
    }}
    routerPush={(to) => setLocation(stripBase(to))}
    routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
  >
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ClerkQueryClientCacheInvalidator />
        <Switch>
          <Route path="/" component={HomeRedirect} />
          <Route path="/sign-in/*?" component={SignInPage} />
          <Route path="/sign-up/*?" component={SignUpPage} />
          <Route path="/user-portal/*?" component={UserPortalRoute} />
          <Route component={PublicNotFound} />
        </Switch>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  </ClerkProvider>;
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const queryClient = useQueryClient();
  const previousUserId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (previousUserId.current !== undefined && previousUserId.current !== userId) {
        queryClient.clear();
      }
      previousUserId.current = userId;
    });
    return unsubscribe;
  }, [addListener, queryClient]);
  return null;
}

function HomeRedirect() {
  return <>
    <Show when="signed-out"><PublicLanding /></Show>
    <Show when="signed-in"><Redirect to="/user-portal" /></Show>
  </>;
}

function SignInPage() {
  return <>
    <Show when="signed-out">
      <AuthPage heading="Welcome back">
        <SignIn
          routing="path"
          path={`${basePath}/sign-in`}
          signUpUrl={`${basePath}/sign-up`}
          forceRedirectUrl={`${basePath}/user-portal`}
        />
      </AuthPage>
    </Show>
    <Show when="signed-in"><Redirect to="/user-portal" /></Show>
  </>;
}

function SignUpPage() {
  return <>
    <Show when="signed-out">
      <AuthPage heading="Start with one small step">
        <SignUp
          routing="path"
          path={`${basePath}/sign-up`}
          signInUrl={`${basePath}/sign-in`}
          forceRedirectUrl={`${basePath}/user-portal`}
        />
      </AuthPage>
    </Show>
    <Show when="signed-in"><Redirect to="/user-portal" /></Show>
  </>;
}

function AuthPage({ heading, children }: { heading: string; children: ReactNode }) {
  usePageMeta(heading === 'Welcome back' ? 'Sign in' : 'Create an account', 'Sign in or create an account to keep your private Hustle progress in one place.');
  return <main className="auth-page">
    <Link href="/" className="auth-back-link"><ArrowRight size={14} className="auth-back-arrow" /> Back to Hustle</Link>
    <section className="auth-card">
      <p className="eyebrow">YOUR SPACE, YOUR PACE</p>
      <h1>{heading}</h1>
      {children}
    </section>
    <p className="auth-privacy">Your progress is private to your account.</p>
  </main>;
}

function PublicLanding() {
  usePageMeta('A personal growth space', 'Build habits, make progress on daily goals, reflect, and shape your vision for the future with Hustle.');
  return <div className="landing-page">
    <header className="landing-header">
      <Link href="/" className="landing-brand"><img src={`${basePath}/hustle-logo.png`} alt="" /> <span>Hustle</span></Link>
      <nav className="landing-nav" aria-label="Account">
        <Link href="/sign-in" className="landing-login">Sign in</Link>
        <Link href="/sign-up" className="btn">Create your account <ArrowRight size={15} /></Link>
      </nav>
    </header>
    <main className="landing-main">
      <section className="landing-hero">
        <div className="landing-copy">
          <p className="eyebrow">YOUR SPACE, YOUR PACE</p>
          <h1>Become a little more <span>you.</span></h1>
          <p className="landing-description">A calmer place to build habits, notice your progress, and make room for the things that matter to you.</p>
          <div className="landing-actions">
            <Link href="/sign-up" className="btn">Start your space <ArrowRight size={15} /></Link>
            <Link href="/sign-in" className="landing-secondary">I already have an account</Link>
          </div>
          <p className="landing-reassurance"><span aria-hidden="true">✦</span> No perfect streaks. No comparison. Just your next step.</p>
        </div>
        <div className="landing-preview" aria-label="A preview of Hustle's progress dashboard">
          <div className="preview-topline"><span>YOUR DAY, YOUR WAY</span><span className="preview-dot" /></div>
          <p className="preview-date">A little progress adds up</p>
          <h2>Today, your way.</h2>
          <div className="preview-goal-card">
            <div className="preview-goal-heading"><span>DAILY GOALS</span><span>2 / 3</span></div>
            <div className="preview-progress"><span /></div>
            <div className="preview-check"><span className="checked">✓</span> Take a short walk</div>
            <div className="preview-check"><span className="checked">✓</span> Read a few pages</div>
            <div className="preview-check"><span className="unchecked" /> Write one kind thought</div>
          </div>
          <div className="preview-habit-card"><span className="preview-spark">✦</span><div><strong>Showing up counts.</strong><small>Your progress, saved across devices.</small></div><span className="preview-streak">4 day rhythm</span></div>
          <p className="preview-caption">A gentle place to keep going.</p>
        </div>
      </section>
      <section className="landing-features" id="features">
        <p className="eyebrow">A FEW WAYS TO GROW</p>
        <div className="feature-grid">
          <article><span>01</span><h2>Set gentle goals</h2><p>Keep your daily list focused on what matters now.</p></article>
          <article><span>02</span><h2>Build your rhythm</h2><p>Track habits and streaks without needing perfection.</p></article>
          <article><span>03</span><h2>See your progress</h2><p>Notice small wins and keep your future in view.</p></article>
        </div>
      </section>
    </main>
    <footer className="landing-footer">Hustle is a personal space. Your progress belongs to you.</footer>
  </div>;
}

function UserPortalRoute() {
  const { isLoaded, user } = useUser();
  if (!isLoaded) return <AuthLoading />;
  if (!user) return <Redirect to="/" />;
  return <WouterRouter base={`${basePath}/user-portal`}>
    <AuthenticatedHustle key={user.id} userId={user.id} />
  </WouterRouter>;
}

function AuthenticatedHustle({ userId }: { userId: string }) {
  const stateQuery = useGetHustleState({ query: { refetchOnMount: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false } });
  const saveMutation = useSaveHustleState();
  const importMutation = useImportHustleState();
  const [data, setDataState] = useState<DaymarkState | null>(null);
  const [hydration, setHydration] = useState<'loading' | 'import' | 'recovery' | 'ready'>('loading');
  const [legacyCandidate, setLegacyCandidate] = useState<DaymarkState | null>(null);
  const [recovery, setRecovery] = useState<{ device: DaymarkState; cloud: DaymarkState } | null>(null);
  const [recoveryError, setRecoveryError] = useState('');
  const [importError, setImportError] = useState('');
  const [syncError, setSyncError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [modal, setModal] = useState<ModalState>(null);
  const [toast, setToast] = useState('');
  const dirtyRef = useRef(false);
  const cacheKey = accountCacheKey(userId);
  const dataRef = useRef<DaymarkState | null>(data);
  dataRef.current = data;

  useEffect(() => {
    if (!stateQuery.isSuccess || stateQuery.isFetching) return;
    const cloudState = stateQuery.data.state;
    const accountCache = readLocalState(cacheKey);
    const hasPendingLocalChanges = window.localStorage.getItem(accountPendingKey(userId)) === 'true';
    if (cloudState) {
      setLocalValue(LEGACY_IMPORT_CLAIM_KEY, userId);
      if (accountCache && hasPendingLocalChanges) {
        setRecovery({ device: accountCache, cloud: cloudState });
        setHydration('recovery');
        return;
      }
      setDataState(cloudState);
      setLegacyCandidate(null);
      setRecovery(null);
      dirtyRef.current = false;
      cacheAccountState(userId, cloudState);
      setHydration('ready');
      return;
    }

    if (accountCache) {
      setDataState(accountCache);
      dirtyRef.current = hasProgress(accountCache);
      setLocalValue(LEGACY_IMPORT_CLAIM_KEY, userId);
      if (dirtyRef.current) cacheAccountState(userId, accountCache, true);
      setHydration('ready');
      return;
    }

    const alreadyClaimed = window.localStorage.getItem(LEGACY_IMPORT_CLAIM_KEY);
    const legacyState = alreadyClaimed ? null : readLocalState(STORAGE_KEY);
    if (legacyState && hasProgress(legacyState)) {
      setLegacyCandidate(legacyState);
      setHydration('import');
      return;
    }

    setLocalValue(LEGACY_IMPORT_CLAIM_KEY, userId);
    setDataState(emptyState());
    setHydration('ready');
  }, [cacheKey, stateQuery.data, stateQuery.isFetching, stateQuery.isSuccess, userId]);

  const setData: React.Dispatch<React.SetStateAction<DaymarkState>> = useCallback((update) => {
    setSyncError(false);
    setDataState((current) => {
      if (!current) return current;
      const next = typeof update === 'function' ? update(current) : update;
      dirtyRef.current = true;
      cacheAccountState(userId, next, true);
      return next;
    });
  }, [userId]);

  useEffect(() => {
    if (hydration !== 'ready' || !data || !dirtyRef.current || saveMutation.isPending || syncError) return;
    const snapshot = data;
    const timer = window.setTimeout(() => {
      dirtyRef.current = false;
      saveMutation.mutate({ data: snapshot }, {
        onSuccess: (response) => {
          setSyncError(false);
          if (dataRef.current === snapshot) {
            cacheAccountState(userId, response.state ?? snapshot);
          }
        },
        onError: () => {
          dirtyRef.current = true;
          setSyncError(true);
        },
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [data, hydration, retryCount, saveMutation.isPending, syncError, userId]);

  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(''), 2600); return () => window.clearTimeout(timer); }, [toast]);
  const openModal = useCallback((kind: ModalKind, item?: Goal | Habit | VisionItem) => setModal({ kind, item }), []);
  const notify = useCallback((message: string) => setToast(message), []);
  const retrySync = useCallback(() => { setSyncError(false); setRetryCount((count) => count + 1); }, []);
  const syncStatus: SyncStatus = syncError ? 'error' : saveMutation.isPending || dirtyRef.current ? 'saving' : 'saved';
  const context = useMemo<AppContextType | null>(
    () => data ? ({ data, setData, openModal, notify, syncStatus, retrySync }) : null,
    [data, setData, openModal, notify, syncStatus, retrySync],
  );

  const importLegacy = async () => {
    if (!legacyCandidate) return;
    setImportError('');
    try {
      const response = await importMutation.mutateAsync({ data: legacyCandidate });
      const importedState = response.state ?? legacyCandidate;
      cacheAccountState(userId, importedState);
      setLocalValue(LEGACY_IMPORT_CLAIM_KEY, userId);
      dirtyRef.current = false;
      dataRef.current = importedState;
      setDataState(importedState);
      setLegacyCandidate(null);
      setHydration('ready');
    } catch (error) {
      const errorStatus = typeof error === 'object' && error !== null && 'status' in error ? error.status : undefined;
      if (errorStatus === 409) {
        const latest = await stateQuery.refetch();
        const cloudState = latest.data?.state;
        if (cloudState) {
          cacheAccountState(userId, cloudState);
          setLocalValue(LEGACY_IMPORT_CLAIM_KEY, userId);
          dirtyRef.current = false;
          dataRef.current = cloudState;
          setDataState(cloudState);
          setLegacyCandidate(null);
          setHydration('ready');
          setImportError('');
        } else {
          setImportError('This account now has saved progress. Refresh the page to load it; your existing cloud progress was not changed.');
        }
      } else {
        setImportError('We couldn’t import this progress yet. Your browser copy is still here; try again when you’re back online.');
      }
    }
  };
  const startFresh = () => {
    setLocalValue(LEGACY_IMPORT_CLAIM_KEY, userId);
    setLegacyCandidate(null);
    setDataState(emptyState());
    dirtyRef.current = false;
    setHydration('ready');
  };

  const keepCloudProgress = () => {
    if (!recovery) return;
    cacheAccountState(userId, recovery.cloud);
    dirtyRef.current = false;
    dataRef.current = recovery.cloud;
    setDataState(recovery.cloud);
    setRecovery(null);
    setRecoveryError('');
    setHydration('ready');
  };

  const restoreDeviceProgress = async () => {
    if (!recovery) return;
    setRecoveryError('');
    try {
      const response = await saveMutation.mutateAsync({ data: recovery.device });
      const restored = response.state ?? recovery.device;
      cacheAccountState(userId, restored);
      dirtyRef.current = false;
      dataRef.current = restored;
      setDataState(restored);
      setRecovery(null);
      setHydration('ready');
    } catch {
      setRecoveryError('We couldn’t restore this copy yet. Your saved device copy is still here; try again when you’re back online.');
    }
  };

  if (stateQuery.isLoading) return <AuthLoading message="Loading your progress" />;
  if (stateQuery.isError) return <AccountDataError onRetry={() => { void stateQuery.refetch(); }} />;
  if (hydration === 'recovery' && recovery) return <RecoveryChoice
    saving={saveMutation.isPending}
    error={recoveryError}
    onKeepCloud={keepCloudProgress}
    onRestoreDevice={() => { void restoreDeviceProgress(); }}
  />;
  if (hydration === 'import' && legacyCandidate) return <ImportChoice
    importing={importMutation.isPending}
    error={importError}
    onImport={() => { void importLegacy(); }}
    onStartFresh={startFresh}
  />;
  if (hydration !== 'ready' || !data || !context) return <AuthLoading message="Getting your space ready" />;

  const saveModal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!modal) return;
    const form = new FormData(event.currentTarget);
    const editing = Boolean(modal.item);
    if (modal.kind === 'goal') {
      const next: Goal = { id: modal.item?.id ?? id(), title: String(form.get('title') ?? '').trim(), dueDate: String(form.get('dueDate') || dayKey()), priority: String(form.get('priority') || 'steady') as Goal['priority'], ...((modal.item as Goal | undefined)?.completedAt ? { completedAt: (modal.item as Goal).completedAt } : {}) };
      setData(current => ({ ...current, goals: editing ? current.goals.map(item => item.id === next.id ? next : item) : [next, ...current.goals] }));
    } else if (modal.kind === 'habit') {
      const old = modal.item as Habit | undefined;
      const next: Habit = { id: old?.id ?? id(), name: String(form.get('name') ?? '').trim(), category: String(form.get('category') ?? 'Mind'), color: String(form.get('color') || GOLD), createdAt: old?.createdAt ?? new Date().toISOString(), completedDates: old?.completedDates ?? [], targetDays: Number(form.get('targetDays') || 5) };
      setData(current => ({ ...current, habits: editing ? current.habits.map(item => item.id === next.id ? next : item) : [next, ...current.habits] }));
    } else {
      const old = modal.item as VisionItem | undefined;
      const next: VisionItem = { id: old?.id ?? id(), title: String(form.get('title') ?? '').trim(), description: String(form.get('description') ?? '').trim(), category: String(form.get('category') || 'Everyday'), color: String(form.get('color') || '#f1f1ef') };
      setData(current => ({ ...current, visionItems: editing ? current.visionItems.map(item => item.id === next.id ? next : item) : [next, ...current.visionItems] }));
    }
    setModal(null);
    notify(editing ? 'Your change is saved.' : 'Added to Hustle.');
  };
  return <AppContext.Provider value={context}><AppShell />
    {modal && <ModalForm modal={modal} onClose={() => setModal(null)} onSubmit={saveModal} />}
    {toast && <div className="toast-note" role="status">{toast}</div>}
  </AppContext.Provider>;
}

function AuthLoading({ message = 'Loading Hustle' }: { message?: string }) {
  return <main className="auth-loading"><img src={`${basePath}/hustle-logo.png`} alt="" /><p>{message}</p></main>;
}

function AccountDataError({ onRetry }: { onRetry: () => void }) {
  usePageMeta('Progress unavailable', 'Hustle could not load this account’s saved progress.');
  return <main className="account-state-screen"><div className="account-state-card"><p className="eyebrow">YOUR SPACE</p><h1>We couldn’t load your progress.</h1><p>Nothing has been changed. Check your connection, then try again.</p><button className="btn" onClick={onRetry}>Try again</button><Link href="/" className="landing-secondary">Back to Hustle</Link></div></main>;
}

function ImportChoice({ importing, error, onImport, onStartFresh }: { importing: boolean; error: string; onImport: () => void; onStartFresh: () => void }) {
  usePageMeta('Import browser progress', 'Choose whether to import existing browser progress into your Hustle account.');
  return <main className="account-state-screen"><div className="account-state-card">
    <p className="eyebrow">A ONE-TIME CHOICE</p>
    <h1>Bring your progress with you?</h1>
    <p>We found Hustle progress saved in this browser. You can import it into this account or begin with an empty space. Existing cloud progress is never replaced.</p>
    {error && <p className="account-state-error" role="alert">{error}</p>}
    <div className="account-state-actions">
      <button className="btn" onClick={onImport} disabled={importing}>{importing ? 'Importing…' : 'Import this progress'}</button>
      <button className="btn btn-secondary" onClick={onStartFresh} disabled={importing}>Start fresh</button>
    </div>
    <p className="account-state-footnote">Your browser copy stays here until you choose what to do.</p>
  </div></main>;
}

function RecoveryChoice({ saving, error, onKeepCloud, onRestoreDevice }: { saving: boolean; error: string; onKeepCloud: () => void; onRestoreDevice: () => void }) {
  usePageMeta('Choose which progress to keep', 'Resolve an interrupted progress sync between this device and your Hustle account.');
  return <main className="account-state-screen"><div className="account-state-card">
    <p className="eyebrow">SYNC NEEDS A CHOICE</p>
    <h1>Two saved versions are here.</h1>
    <p>This device has edits that did not finish syncing, and your account has a cloud version. Choose which one should be kept.</p>
    <div className="recovery-warning"><strong>Replacing cloud progress affects all your devices.</strong><span>Choose this only if the copy saved on this device is the one you want to keep.</span></div>
    {error && <p className="account-state-error" role="alert">{error}</p>}
    <div className="account-state-actions">
      <button className="btn btn-secondary" onClick={onKeepCloud} disabled={saving}>Keep cloud progress</button>
      <button className="btn" onClick={onRestoreDevice} disabled={saving}>{saving ? 'Restoring…' : 'Replace cloud with device copy'}</button>
    </div>
  </div></main>;
}

function PublicNotFound() {
  usePageMeta('Page not found', 'This Hustle page could not be found.');
  return <main className="account-state-screen"><div className="account-state-card"><p className="eyebrow">A LITTLE DETOUR</p><h1>This page isn’t here.</h1><p>Head back to Hustle and find your next step.</p><Link href="/" className="btn">Back to Hustle</Link></div></main>;
}

function AppShell() {
  const [location] = useLocation();
  const { syncStatus, retrySync } = useApp();
  const { signOut } = useClerk();
  const pageMeta: Record<string, [string, string]> = {
    '/': ['Today', 'See today’s goals, habits, and gentle reminders in your private Hustle space.'],
    '/goals': ['Daily goals', 'Choose manageable daily goals and track the progress that matters to you.'],
    '/habits': ['Habit tracker', 'Build a kind, sustainable rhythm with private habit tracking.'],
    '/insights': ['Progress analytics', 'Notice your goals, habits, streaks, and focus progress over time.'],
    '/focus': ['Focus timer', 'Create a quiet pocket of focus with a flexible in-app timer.'],
    '/vision': ['Vision board', 'Keep future goals and possibilities in a personal vision board.'],
    '/coach': ['Guided check-in', 'Reflect on how you feel and save a private next step.'],
  };
  const [pageTitle, pageDescription] = pageMeta[location] ?? ['Your space', 'Your private self-development space in Hustle.'];
  usePageMeta(pageTitle, pageDescription);
  return <div className="app-shell">
    <aside className="sidebar">
      <Link href="/" className="brand" aria-label="Hustle home"><img className="brand-mark" src={`${import.meta.env.BASE_URL}hustle-logo.png`} alt="" /><span className="brand-word">Hustle</span></Link>
      <p className="side-label">Your space</p>
      <nav className="nav-list" aria-label="Main navigation">{navItems.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={`nav-link${location === href ? ' active' : ''}`} data-testid={`link-nav-${label.toLowerCase().replaceAll(' ', '-')}`}><Icon size={17} strokeWidth={1.8} /><span>{label}</span></Link>)}</nav>
      <div className="sidebar-bottom"><p className="side-note">“Small steps still take you somewhere.”</p></div>
    </aside>
    <main className="main-area">
      <header className="topbar">
        <span className="date-label">{dateLabel}</span>
        <div className="top-actions">
          <span className={`sync-status sync-${syncStatus}`} role="status">{syncStatus === 'error' ? 'Sync paused' : syncStatus === 'saving' ? 'Saving…' : 'Saved'}</span>
          {syncStatus === 'error' && <button className="sync-retry" onClick={retrySync}>Retry</button>}
          <button className="sign-out-button" onClick={() => { void signOut({ redirectUrl: `${basePath}/` }); }} aria-label="Sign out of Hustle" data-testid="button-sign-out"><LogOut size={15} /><span>Sign out</span></button>
        </div>
      </header>
      <Switch>
        <Route path="/" component={TodayPage} />
        <Route path="/goals" component={GoalsPage} />
        <Route path="/habits" component={HabitsPage} />
        <Route path="/insights" component={InsightsPage} />
        <Route path="/focus" component={FocusPage} />
        <Route path="/vision" component={VisionPage} />
        <Route path="/coach" component={CoachPage} />
        <Route component={NotFound} />
      </Switch>
    </main>
    <nav className="mobile-nav" aria-label="Mobile navigation">{navItems.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={`mobile-link${location === href ? ' active' : ''}`} data-testid={`mobile-nav-${label.toLowerCase().replaceAll(' ', '-')}`}><Icon size={17} /><span>{label === 'Daily goals' ? 'Goals' : label === 'Vision board' ? 'Vision' : label === 'Guided coach' ? 'Coach' : label}</span></Link>)}</nav>
  </div>;
}

function PageFrame({ eyebrow, title, subtitle, action, children }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode; children: ReactNode }) {
  return <div className="content"><div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1 className="page-title">{title}</h1><p className="page-subtitle">{subtitle}</p></div>{action}</div>{children}</div>;
}

function toggleGoal(goal: Goal, setData: AppContextType['setData']) {
  setData(current => ({ ...current, goals: current.goals.map(item => item.id === goal.id ? { ...item, completedAt: item.completedAt ? undefined : new Date().toISOString() } : item) }));
}
function removeItem(kind: 'goals' | 'habits' | 'visionItems', itemId: string, setData: AppContextType['setData'], notify: (message: string) => void) {
  if (!window.confirm('Remove this from Hustle?')) return;
  setData(current => ({ ...current, [kind]: current[kind].filter(item => item.id !== itemId) }));
  notify('Removed. You can always start fresh.');
}
function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Sparkles size={20} /></span><h3>{title}</h3><p>{description}</p>{action}</div>;
}

function TodayPage() {
  const { data, setData } = useApp();
  const today = dayKey();
  const goals = data.goals.filter(goal => goal.dueDate === today);
  const done = goals.filter(goal => goal.completedAt).length;
  const streak = longestCurrentStreak(data.habits);
  const open = goals.filter(goal => !goal.completedAt).slice(0, 3);
  return <PageFrame eyebrow="A fresh page" title="Today, your way." subtitle="There’s no perfect pace. Just a few small things that matter to you." >
    <section className="today-grid">
      <div className="welcome-card"><span className="welcome-sun" aria-hidden="true" /><p className="eyebrow">A note for today</p><h2 className="welcome-title">You’re allowed to grow at your own speed.</h2><p className="welcome-text">Show up for one small thing. That counts more than doing everything.</p><Link href="/vision" className="welcome-link">Remember what you’re growing toward <ArrowRight size={15} /></Link></div>
      <div className="panel daily-card"><div className="daily-top"><p className="section-kicker">Your daily goals</p><span className="daily-fraction">{done} / {goals.length}</span></div><h2 className="section-title">One step at a time.</h2><div className="progress-track" aria-label={`${goals.length ? Math.round(done / goals.length * 100) : 0}% complete`}><div className="progress-fill" style={{ width: `${goals.length ? done / goals.length * 100 : 0}%` }} /></div>
        {goals.length ? <div className="check-list">{goals.slice(0, 4).map(goal => <div className={`check-row${goal.completedAt ? ' done' : ''}`} key={goal.id}><button className="check-circle" aria-label={goal.completedAt ? `Mark ${goal.title} incomplete` : `Complete ${goal.title}`} data-testid={`button-toggle-goal-${goal.id}`} onClick={() => toggleGoal(goal, setData)}>{goal.completedAt && <Check size={12} />}</button><span>{goal.title}</span></div>)}</div> : <p className="muted" style={{ color: '#c6c6c6', fontSize: 12, marginTop: 16 }}>A blank day is a lovely place to begin.</p>}
        <Link href="/goals" className="welcome-link" style={{ color: GOLD, marginTop: 20 }}>See all goals <ArrowRight size={14} /></Link>
      </div>
    </section>
    <section className="below-grid">
      <div className="panel panel-pad"><div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><div><p className="section-kicker">A gentle nudge</p><h2 className="section-title">Your next little win</h2></div><span className="streak-mark"><Flame size={23} /></span></div>
        {open.length ? <div className="mini-list">{open.map(goal => <div className="mini-item" key={goal.id}><span className="mini-dot" /><div className="mini-copy"><strong>{goal.title}</strong><span>{goal.priority === 'important' ? 'A bigger step, whenever you’re ready' : 'No rush. Take it one piece at a time.'}</span></div><button className="icon-btn" onClick={() => toggleGoal(goal, setData)} aria-label={`Complete ${goal.title}`}><ChevronRight size={17} /></button></div>)}</div> : <EmptyState title="Look at you, showing up." description="Everything you planned for today is done. Take a breath or enjoy the extra space." />}
      </div>
      <div className="panel panel-pad"><p className="section-kicker">You’re building a rhythm</p><h2 className="section-title">Keep noticing.</h2><div className="metric-row"><div><div className="metric-number">{streak}</div><div className="metric-label">day streak at your best</div></div><span className="status-pill">No perfect streaks required</span></div><div style={{ marginTop: 17, paddingTop: 16, borderTop: '1px solid #e5e5e3' }}><Link href="/habits" className="welcome-link" style={{ margin: 0 }}>Check in with your habits <ArrowRight size={14} /></Link></div></div>
    </section>
  </PageFrame>;
}

function GoalsPage() {
  const { data, setData, openModal, notify } = useApp();
  const today = dayKey();
  const goals = [...data.goals].sort((a, b) => Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || a.dueDate.localeCompare(b.dueDate));
  const todayGoals = goals.filter(goal => goal.dueDate === today);
  return <PageFrame eyebrow="Make room for what matters" title="Daily goals" subtitle="A short list, a softer landing. Choose priorities that fit the day you actually have." action={<button className="btn" onClick={() => openModal('goal')} data-testid="button-add-goal"><Plus size={16} /> Add a goal</button>}>
    <div className="page-grid"><section className="panel">
      {goals.length ? goals.map(goal => <div className="list-row" key={goal.id} data-testid={`goal-row-${goal.id}`}><button className={`check-circle${goal.completedAt ? ' done' : ''}`} style={goal.completedAt ? { background: 'var(--pine)', color: 'white' } : { borderColor: '#b0b0b0' }} onClick={() => toggleGoal(goal, setData)} aria-label={goal.completedAt ? 'Mark incomplete' : 'Mark complete'}>{goal.completedAt ? <Check size={12} /> : null}</button><div className="list-main"><p className={`item-title${goal.completedAt ? ' muted' : ''}`} style={goal.completedAt ? { textDecoration: 'line-through' } : {}}>{goal.title}</p><p className="item-meta">{goal.dueDate === today ? 'Today' : prettyDate(goal.dueDate)}{goal.completedAt ? ' · done' : ''}</p></div><span className={`status-pill${goal.priority === 'important' ? ' priority-high' : ''}`}>{goal.priority}</span><button className="icon-btn" onClick={() => openModal('goal', goal)} aria-label="Edit goal"><Pencil size={15} /></button><button className="icon-btn" onClick={() => removeItem('goals', goal.id, setData, notify)} aria-label="Delete goal"><Trash2 size={15} /></button></div>) : <EmptyState title="Your list can start tiny." description="Pick one thing you’d feel good about doing today." action={<button className="btn btn-small" onClick={() => openModal('goal')}><Plus size={14} /> Add a goal</button>} />}
    </section><aside className="stack"><div className="panel panel-pad"><p className="section-kicker">A good reminder</p><h2 className="section-title">A goal is a direction, not a verdict.</h2><p className="page-subtitle" style={{ marginTop: 13 }}>Make your list kind enough that you can come back to it on a hard day.</p></div><div className="panel panel-pad"><p className="section-kicker">Today at a glance</p><div className="metric-row"><div className="metric-number">{todayGoals.filter(goal => goal.completedAt).length}<span style={{ fontSize: 18, color: '#999999' }}> / {todayGoals.length}</span></div><span className="metric-label">little wins</span></div><div className="progress-track" style={{ background: '#e6e6e4' }}><div className="progress-fill" style={{ background: 'var(--coral)', width: `${todayGoals.length ? todayGoals.filter(goal => goal.completedAt).length / todayGoals.length * 100 : 0}%` }} /></div></div></aside></div>
  </PageFrame>;
}

function habitCurrentStreak(habit: Habit) {
  const dates = new Set(habit.completedDates);
  let cursor = new Date(); let count = 0;
  if (!dates.has(dayKey(cursor))) cursor = addDays(cursor, -1);
  while (dates.has(dayKey(cursor))) { count++; cursor = addDays(cursor, -1); }
  return count;
}
function longestCurrentStreak(habits: Habit[]) { return habits.reduce((best, habit) => Math.max(best, habitCurrentStreak(habit)), 0); }
function HabitsPage() {
  const { data, setData, openModal, notify } = useApp();
  const today = dayKey();
  const toggle = (habit: Habit) => setData(current => ({ ...current, habits: current.habits.map(item => item.id === habit.id ? { ...item, completedDates: item.completedDates.includes(today) ? item.completedDates.filter(date => date !== today) : [...item.completedDates, today].sort() } : item) }));
  return <PageFrame eyebrow="Repeat, not perfect" title="Habits" subtitle="Tiny promises to yourself. Track what happened, not what should have happened." action={<button className="btn" onClick={() => openModal('habit')} data-testid="button-add-habit"><Plus size={16} /> Add a habit</button>}>
    {!data.habits.length ? <div className="panel"><EmptyState title="Start with something small." description="A habit could be stretching for a minute, or writing down one thought." action={<button className="btn btn-small" onClick={() => openModal('habit')}><Plus size={14} /> Create a habit</button>} /></div> : <>
      <div className="habit-grid">{data.habits.map(habit => {
        const days = Array.from({ length: 7 }, (_, index) => addDays(new Date(), index - 6));
        const count = habit.completedDates.filter(date => date >= dayKey(addDays(new Date(), -6))).length;
        const checked = habit.completedDates.includes(today);
        return <article className="panel habit-card" key={habit.id} data-testid={`habit-card-${habit.id}`}><div className="habit-card-head"><div><div className="habit-color" style={{ backgroundColor: habitTone(habit.color) }} /><h2 className="habit-name">{habit.name}</h2><p className="item-meta">{habit.category}</p></div><div><button className="icon-btn" aria-label={`Edit ${habit.name}`} onClick={() => openModal('habit', habit)}><Pencil size={14} /></button><button className="icon-btn" aria-label={`Delete ${habit.name}`} onClick={() => removeItem('habits', habit.id, setData, notify)}><Trash2 size={14} /></button></div></div><div className="habit-bottom"><div className="week-dots" aria-label="Last seven days">{days.map((date, i) => { const dateString = dayKey(date); const did = habit.completedDates.includes(dateString); return <span key={dateString} className={`week-dot${did ? ' done' : ''}`} style={{ '--dot-color': habitTone(habit.color) } as React.CSSProperties} title={`${shortDay(date)} ${did ? 'checked in' : ''}`}>{shortDay(date).slice(0, 1)}</span>; })}</div><button className={`btn btn-small${checked ? ' btn-secondary' : ''}`} onClick={() => toggle(habit)} data-testid={`button-checkin-${habit.id}`}>{checked ? <><Check size={13} /> Checked in</> : 'Check in'}</button></div><div className="habit-stats">{count} of 7 days this week <span style={{ margin: '0 5px' }}>·</span> current run {habitCurrentStreak(habit)} days <span style={{ margin: '0 5px' }}>·</span> aim for {habit.targetDays}</div></article>;
      })}</div>
      <div className="panel panel-pad" style={{ marginTop: 20 }}><p className="section-kicker">The kind of consistency that lasts</p><h2 className="section-title">Missed a day? You’re still in it.</h2><p className="page-subtitle">A streak is a way to notice your effort, not a score you need to protect. Come back when it feels right.</p></div>
    </>}
  </PageFrame>;
}

function InsightsPage() {
  const { data } = useApp();
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, index) => addDays(today, index - 6));
  const totals = days.map(date => {
    const key = dayKey(date);
    const goalsDone = data.goals.filter(goal => goal.completedAt && dayKey(new Date(goal.completedAt)) === key).length;
    const habitsDone = data.habits.reduce((count, habit) => count + Number(habit.completedDates.includes(key)), 0);
    const focusSecs = data.focusSessions.filter(session => dayKey(new Date(session.startedAt)) === key).reduce((sum, session) => sum + session.completedSeconds, 0);
    return { key, day: shortDay(date), wins: goalsDone + habitsDone, focus: focusSecs };
  });
  const totalWins = totals.reduce((sum, day) => sum + day.wins, 0);
  const focusMinutes = data.focusSessions.reduce((sum, session) => sum + Math.floor(session.completedSeconds / 60), 0);
  const activeDays = totals.filter(day => day.wins > 0 || day.focus > 0).length;
  return <PageFrame eyebrow="Notice the little things" title="Your progress, in color." subtitle="A reflection of what you’ve logged so far. No grades, no comparison—just your own patterns." >
    <div className="stack"><div className="stat-cards"><div className="stat-card"><span>Small wins this week</span><strong>{totalWins}</strong><span>habits and goals checked off</span></div><div className="stat-card"><span>Focus time, all time</span><strong>{focusMinutes}<small style={{ fontSize: 12 }}> min</small></strong><span>quiet time you chose</span></div><div className="stat-card"><span>Days you showed up</span><strong>{activeDays}<small style={{ fontSize: 12 }}> / 7</small></strong><span>this week, your way</span></div></div>
      <div className="panel chart-wrap"><p className="section-kicker">Last seven days</p><h2 className="section-title">Every little mark counts.</h2><div className="bar-chart" role="img" aria-label="Daily completed goals and habits over the last seven days">{totals.map((day, index) => <div className="bar-column" key={day.key}><span className="bar-value">{day.wins || ''}</span><span className={`bar${index === 6 ? ' today' : ''}`} style={{ height: `${Math.max(4, Math.min(day.wins * 22, 142))}px` }} /><span className="bar-day">{day.day}</span></div>)}</div><p className="muted" style={{ fontSize: 10, margin: '14px 0 0' }}>Bars count daily goal completions and habit check-ins. Quiet days still belong.</p></div>
      <div className="page-grid"><div className="panel panel-pad"><p className="section-kicker">What your week says</p><h2 className="section-title">{activeDays >= 4 ? 'You keep finding your way back.' : activeDays > 0 ? 'You made a little room for yourself.' : 'Your next moment is a fresh start.'}</h2><p className="page-subtitle">Based on {totalWins} logged {totalWins === 1 ? 'win' : 'wins'} in the last seven days. Insights are simply a mirror—take what feels useful and leave the rest.</p></div><div className="panel panel-pad"><p className="section-kicker">Your rhythm</p><div className="metric-row"><div><div className="metric-number">{longestCurrentStreak(data.habits)}</div><div className="metric-label">longest current habit streak</div></div><Flame size={26} color={GOLD} /></div><div className="metric-row"><div><div className="metric-number">{data.focusSessions.length}</div><div className="metric-label">focus sessions completed</div></div><Clock3 size={24} color="#111111" /></div></div></div>
      <div className="panel panel-pad"><p className="section-kicker">Recent focus sessions</p>{data.focusSessions.length ? [...data.focusSessions].sort((a,b)=>b.startedAt.localeCompare(a.startedAt)).slice(0,5).map(session => <div className="history-row" key={session.id}><span className="item-title">{prettyDate(dayKey(new Date(session.startedAt)))}</span><span className="item-meta">{Math.round(session.completedSeconds / 60)} of {session.plannedMinutes} min</span></div>) : <p className="muted" style={{ fontSize: 12 }}>Your first session will show up here.</p>}</div>
    </div>
  </PageFrame>;
}

function FocusPage() {
  const { data, setData, notify } = useApp();
  const [minutes, setMinutes] = useState(data.activeFocus?.plannedMinutes ?? 20);
  const [, setTick] = useState(0);
  useEffect(() => { const timer = window.setInterval(() => setTick(value => value + 1), 1000); return () => window.clearInterval(timer); }, []);
  const active = data.activeFocus;
  const elapsed = active ? active.elapsedBefore + (active.running ? Math.floor((Date.now() - active.startedAt) / 1000) : 0) : 0;
  const remaining = Math.max(0, (active?.plannedMinutes ?? minutes) * 60 - elapsed);
  useEffect(() => {
    if (!active || remaining > 0) return;
    const session: FocusSession = { id: id(), startedAt: new Date(active.startedAt).toISOString(), plannedMinutes: active.plannedMinutes, completedSeconds: active.plannedMinutes * 60 };
    setData(current => ({ ...current, focusSessions: [session, ...current.focusSessions], activeFocus: null }));
    notify('You made space for focus. Nice work.');
  }, [active, remaining, notify, setData]);
  const start = () => setData(current => ({ ...current, activeFocus: { startedAt: Date.now(), plannedMinutes: minutes, elapsedBefore: 0, running: true } }));
  const pauseResume = () => {
    if (!active) return;
    if (active.running) setData(current => ({ ...current, activeFocus: current.activeFocus ? { ...current.activeFocus, elapsedBefore: elapsed, running: false } : null }));
    else setData(current => ({ ...current, activeFocus: current.activeFocus ? { ...current.activeFocus, startedAt: Date.now(), running: true } : null }));
  };
  const finish = (save: boolean) => {
    if (!active) return;
    if (save && elapsed > 0) setData(current => ({ ...current, focusSessions: [{ id: id(), startedAt: new Date(active.startedAt).toISOString(), plannedMinutes: active.plannedMinutes, completedSeconds: Math.min(elapsed, active.plannedMinutes * 60) }, ...current.focusSessions], activeFocus: null }));
    else setData(current => ({ ...current, activeFocus: null }));
    notify(save && elapsed > 0 ? 'Session saved. That time was yours.' : 'Timer reset. No pressure.');
  };
  const time = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  return <PageFrame eyebrow="A little breathing room" title="Focus, gently." subtitle="Set aside a few minutes for one thing. This timer lives in Hustle; it does not block other apps or websites." >
    <div className="focus-wrap"><div className="panel focus-card"><p className="section-kicker">Your in-app focus timer</p><h2 className="section-title" style={{ position: 'relative', zIndex: 1 }}>{active ? 'One thing at a time.' : 'Choose a small pocket of time.'}</h2><div className="timer-ring"><div><div className="timer-time" aria-live="polite">{time}</div><div className="timer-caption">{active ? active.running ? 'your time, right now' : 'paused, whenever you’re ready' : 'minutes just for you'}</div></div></div>
      {!active ? <div className="timer-controls"><select aria-label="Focus duration" className="duration-select" value={minutes} onChange={event => setMinutes(Number(event.target.value))} data-testid="select-focus-duration">{[5, 10, 15, 20, 25, 30, 45].map(value => <option key={value} value={value}>{value} minutes</option>)}</select><button className="btn" onClick={start} data-testid="button-start-focus"><Play size={15} fill="currentColor" /> Start focusing</button></div> : <div className="timer-controls"><button className="btn" onClick={pauseResume} data-testid="button-pause-focus">{active.running ? <><Pause size={15} /> Pause</> : <><Play size={15} /> Resume</>}</button><button className="btn btn-secondary" onClick={() => finish(true)} data-testid="button-finish-focus"><CheckCircle2 size={15} /> Finish</button><button className="btn btn-secondary" onClick={() => finish(false)} aria-label="Reset timer"><RotateCcw size={15} /></button></div>}
      <p className="muted" style={{ position: 'relative', zIndex: 1, margin: '18px 0 0', fontSize: 10 }}>No streak to protect. Starting is already something.</p></div><div className="panel panel-pad" style={{ marginTop: 16 }}><p className="section-kicker">A gentle way in</p><p style={{ color: '#555555', font: '500 17px/1.5 var(--app-font-serif)', margin: 0 }}>“What’s one thing you’d like to give your attention to for a little while?”</p></div></div>
  </PageFrame>;
}

function VisionPage() {
  const { data, setData, openModal, notify } = useApp();
  return <PageFrame eyebrow="Keep a little light ahead" title="A picture of what’s possible." subtitle="Collect the feelings, places, and little futures you want to move toward. This is yours to change." action={<button className="btn" onClick={() => openModal('vision')} data-testid="button-add-vision"><Plus size={16} /> Add a note</button>}>
    {!data.visionItems.length ? <div className="panel"><EmptyState title="Make a little room for possibility." description="Add a note about the kind of future you want to grow into." action={<button className="btn btn-small" onClick={() => openModal('vision')}><Plus size={14} /> Add your first note</button>} /></div> : <><div className="vision-grid">{data.visionItems.map(item => <article className="vision-card" key={item.id} style={{ backgroundColor: visionTone(item.color) }} data-testid={`vision-card-${item.id}`}><div className="vision-actions"><button className="icon-btn" aria-label={`Edit ${item.title}`} onClick={() => openModal('vision', item)}><Pencil size={14} /></button><button className="icon-btn" aria-label={`Delete ${item.title}`} onClick={() => removeItem('visionItems', item.id, setData, notify)}><Trash2 size={14} /></button></div><span className="vision-category">{item.category}</span><h3>{item.title}</h3><p>{item.description}</p></article>)}</div><div className="panel panel-pad" style={{ marginTop: 20, display: 'flex', alignItems: 'center', gap: 15 }}><div className="empty-icon" style={{ margin: 0, flex: '0 0 auto' }}><Compass size={20} /></div><div><p className="section-kicker" style={{ marginBottom: 4 }}>A future note</p><p style={{ margin: 0, color: '#555555', font: '500 17px/1.4 var(--app-font-serif)' }}>You don’t have to know exactly how you’ll get there. Just keep a place for the possibility.</p></div></div></>}
  </PageFrame>;
}

const moods = ['Hopeful', 'Okay', 'Tired', 'Stressed', 'Proud'] as const;
function CoachPage() {
  const { data, setData } = useApp();
  const [mood, setMood] = useState<CoachReflection['mood'] | ''>('');
  const [message, setMessage] = useState('');
  const [nextStep, setNextStep] = useState('');
  const [prompted, setPrompted] = useState(false);
  const pending = data.goals.filter(goal => !goal.completedAt && goal.dueDate <= dayKey()).length;
  const completionCount = data.goals.filter(goal => Boolean(goal.completedAt)).length + data.habits.reduce((sum, habit) => sum + habit.completedDates.length, 0);
  const startCheckin = () => {
    if (!mood) return;
    const line = mood === 'Proud' ? 'It sounds like you’ve noticed your own effort. Let that be enough for today.' : mood === 'Tired' ? 'You don’t have to push through everything. What could be made smaller or left for another day?' : mood === 'Stressed' ? `${pending ? `There are ${pending} open goal${pending === 1 ? '' : 's'} on your list. ` : ''}Could one small next step help things feel a little less tangled?` : mood === 'Hopeful' ? 'Hold on to that feeling. What is one small thing you could do today that points in that direction?' : 'Thanks for checking in with yourself. What would make today feel a little more manageable?';
    setMessage(line);
    setPrompted(true);
  };
  const saveReflection = () => {
    if (!mood || !message.trim()) return;
    const reflection: CoachReflection = { id: id(), date: dayKey(), mood, message: message.trim(), nextStep: nextStep.trim() };
    setData(current => ({ ...current, reflections: [reflection, ...current.reflections] }));
    setMood(''); setMessage(''); setNextStep(''); setPrompted(false);
  };
  return <PageFrame eyebrow="A check-in, not a test" title="How are you, really?" subtitle="A guided reflection to help you pause, notice, and choose one next step. Your check-ins sync to your Hustle account." >
    <div className="page-grid"><section className="stack"><div className="panel panel-pad"><p className="section-kicker">Guided coach · private to you</p><h2 className="section-title">First, just name the weather.</h2><p className="page-subtitle">There’s no right answer. Pick the closest fit, or the one you want to make room for.</p><div className="mood-row" role="group" aria-label="Choose how you feel">{moods.map(item => <button key={item} className={`mood-btn${mood === item ? ' selected' : ''}`} onClick={() => { setMood(item); setPrompted(false); }} aria-pressed={mood === item} data-testid={`button-mood-${item.toLowerCase()}`}>{item}</button>)}</div>{mood && !prompted && <button className="btn btn-small" onClick={startCheckin}>Continue gently <ArrowRight size={14} /></button>}
      {prompted && <div style={{ marginTop: 21 }}><div className="reflection"><p>{message}</p><small>Based on your check-in and your saved goals · no outside service</small></div><div className="field" style={{ marginTop: 16 }}><label htmlFor="reflection-message">What’s on your mind?</label><textarea id="reflection-message" value={message} onChange={event => setMessage(event.target.value)} maxLength={500} data-testid="input-reflection-message" /></div><div className="field"><label htmlFor="next-step">One small next step (optional)</label><input id="next-step" value={nextStep} onChange={event => setNextStep(event.target.value)} maxLength={220} placeholder="Something kind and doable" data-testid="input-next-step" /></div><button className="btn" onClick={saveReflection} data-testid="button-save-reflection"><Check size={15} /> Save this check-in</button></div>}
    </div>
    <div className="panel panel-pad"><p className="section-kicker">A quiet reminder</p><h2 className="section-title">Your worth isn’t a productivity plan.</h2><p className="page-subtitle">This guided coach uses a few simple, prewritten prompts based on the mood you choose and your saved goals. It is not AI or professional care.</p></div>
    </section><aside className="panel panel-pad"><p className="section-kicker">Past check-ins</p><h2 className="section-title">A small record of you.</h2><div style={{ marginTop: 15 }}>{data.reflections.length ? data.reflections.slice(0, 8).map(reflection => <div className="history-row" key={reflection.id} style={{ display: 'block' }}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong className="item-title">{reflection.mood}</strong><span className="item-meta">{prettyDate(reflection.date)}</span></div><p className="item-meta" style={{ marginTop: 7 }}>{reflection.message}</p>{reflection.nextStep && <p className="item-meta" style={{ color: '#555555' }}>Next: {reflection.nextStep}</p>}</div>) : <p className="muted" style={{ fontSize: 12, lineHeight: 1.7 }}>Your saved check-ins will appear here, private to your account. {completionCount > 0 ? 'You’ve already been showing up in other small ways, too.' : 'No need to have anything figured out first.'}</p>}</div></aside></div>
  </PageFrame>;
}

function ModalForm({ modal, onClose, onSubmit }: { modal: Exclude<ModalState, null>; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const editing = Boolean(modal.item);
  const item = modal.item as Goal & Habit & VisionItem | undefined;
  const title = modal.kind === 'goal' ? editing ? 'Edit your goal' : 'A small goal' : modal.kind === 'habit' ? editing ? 'Edit this habit' : 'A habit to grow' : editing ? 'Edit your vision note' : 'A future note';
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-head"><div><p className="eyebrow">{editing ? 'Make it yours' : 'Start where you are'}</p><h2 id="modal-title">{title}</h2></div><button className="icon-btn" aria-label="Close form" onClick={onClose}><X size={18} /></button></div>
    <form onSubmit={onSubmit}>{modal.kind === 'goal' ? <>
      <div className="field"><label htmlFor="goal-title">What would you like to do?</label><input id="goal-title" name="title" defaultValue={item?.title} placeholder="Make it one small thing" required maxLength={100} autoFocus data-testid="input-goal-title" /></div>
      <div className="field"><label htmlFor="goal-date">When does it belong?</label><input id="goal-date" name="dueDate" type="date" defaultValue={item?.dueDate ?? dayKey()} required data-testid="input-goal-date" /></div>
      <div className="field"><label htmlFor="goal-priority">How big does it feel?</label><select id="goal-priority" name="priority" defaultValue={item?.priority ?? 'steady'}><option value="gentle">Gentle</option><option value="steady">Steady</option><option value="important">Important</option></select></div>
    </> : modal.kind === 'habit' ? <>
      <div className="field"><label htmlFor="habit-name">What would you like to repeat?</label><input id="habit-name" name="name" defaultValue={item?.name} placeholder="A five-minute stretch" required maxLength={70} autoFocus data-testid="input-habit-name" /></div>
      <div className="field"><label htmlFor="habit-category">A little category</label><select id="habit-category" name="category" defaultValue={item?.category ?? 'Mind'}>{['Mind', 'Body', 'Learning', 'People', 'Everyday'].map(category => <option key={category}>{category}</option>)}</select></div>
      <div className="field"><label htmlFor="habit-target">A kind weekly aim</label><select id="habit-target" name="targetDays" defaultValue={item?.targetDays ?? 5}>{[2,3,4,5,6,7].map(count => <option value={count} key={count}>{count} days a week</option>)}</select></div>
      <div className="field"><label htmlFor="habit-color">Color</label><select id="habit-color" name="color" defaultValue={habitTone(item?.color ?? GOLD)}>{[[GOLD,'Gold'],['#111111','Black'],['#999999','Gray'],['#dedede','Silver']].map(([color,label]) => <option value={color} key={color}>{label}</option>)}</select></div>
    </> : <>
      <div className="field"><label htmlFor="vision-title">Give this future a name</label><input id="vision-title" name="title" defaultValue={item?.title} placeholder="A feeling, place, or possibility" required maxLength={70} autoFocus data-testid="input-vision-title" /></div>
      <div className="field"><label htmlFor="vision-description">What does it look or feel like?</label><textarea id="vision-description" name="description" defaultValue={item?.description} placeholder="Add a few words to remember it by" required maxLength={220} data-testid="input-vision-description" /></div>
      <div className="field"><label htmlFor="vision-category">A little category</label><select id="vision-category" name="category" defaultValue={item?.category ?? 'Everyday'}>{['Everyday', 'School', 'People', 'Creativity', 'Wellbeing', 'Adventure'].map(category => <option key={category}>{category}</option>)}</select></div>
      <div className="field"><label htmlFor="vision-color">Card color</label><select id="vision-color" name="color" defaultValue={visionTone(item?.color ?? '#f1f1ef')}>{[[GOLD,'Gold'],['#f1f1ef','White'],['#dedede','Silver']].map(([color,label]) => <option value={color} key={color}>{label}</option>)}</select></div>
    </>}
      <div className="form-actions"><button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button><button type="submit" className="btn" data-testid="button-save-item">{editing ? 'Save changes' : 'Add to Hustle'}</button></div>
    </form></section></div>;
}

function NotFound() { return <PageFrame eyebrow="A little detour" title="That page isn’t here." subtitle="Nothing is lost. Pick a place to begin again." action={<Link className="btn" href="/">Back to today <ArrowRight size={15} /></Link>}><div className="panel panel-pad" /></PageFrame>; }

const queryClient = new QueryClient();
export default App;
