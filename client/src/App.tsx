import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './lib/auth';
import { FullPageSpinner } from './components/ui';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { ForcedChangePasswordPage } from './pages/ChangePasswordPage';
import { HomePage } from './pages/HomePage';
import { AccountsPage } from './pages/AccountsPage';
import { ProfilePage } from './pages/ProfilePage';
import { StorePage } from './pages/StorePage';
import { NotesPage } from './pages/NotesPage';
import { ActivityPage } from './pages/ActivityPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { MorePage } from './pages/MorePage';
import { HotelPage } from './pages/HotelPage';
// Heavier pages load only when opened, so staff phones download less.
const RenamyPage = lazy(() => import('./pages/RenamyPage').then((m) => ({ default: m.RenamyPage })));
const ClockLinkPage = lazy(() => import('./pages/RenamyPage').then((m) => ({ default: m.ClockLinkPage })));
const ImprestPage = lazy(() => import('./pages/ImprestPage').then((m) => ({ default: m.ImprestPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));

// After anything is saved, check for new notifications shortly (they are sent just after the save).
const mutationCache = new MutationCache({
  onSuccess: () => { setTimeout(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }), 800); },
});
const queryClient = new QueryClient({
  mutationCache,
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 30_000 } },
});

function SignedIn({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (!me) return <Navigate to="/login" replace />;
  if (me.user.mustChangePassword) return <ForcedChangePasswordPage />;
  return children;
}

function SignedOut({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  return me ? <Navigate to="/" replace /> : children;
}

/** Hides pages the user has no permission for. The server enforces the same rules. */
function Allow({ permission, children }: { permission: string; children: ReactNode }) {
  const { can } = useAuth();
  return can(permission) ? <Suspense fallback={<FullPageSpinner />}>{children}</Suspense> : <Navigate to="/" replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<SignedOut><LoginPage /></SignedOut>} />
            <Route path="/signup" element={<SignedOut><SignupPage /></SignedOut>} />
            <Route element={<SignedIn><Layout /></SignedIn>}>
              <Route index element={<HomePage />} />
              <Route path="store" element={<Allow permission="store.read"><StorePage /></Allow>} />
              <Route path="hotel" element={<Allow permission="hotel.read"><HotelPage /></Allow>} />
              <Route path="renamy" element={<Allow permission="renamy.read"><RenamyPage /></Allow>} />
              <Route path="clock" element={<Allow permission="renamy.read"><ClockLinkPage /></Allow>} />
              <Route path="imprest" element={<Allow permission="imprest.read"><ImprestPage /></Allow>} />
              <Route path="accounts" element={<Allow permission="users.read"><AccountsPage /></Allow>} />
              <Route path="analytics" element={<Allow permission="analytics.read"><AnalyticsPage /></Allow>} />
              <Route path="notes" element={<Allow permission="notes.use"><NotesPage /></Allow>} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="activity" element={<Allow permission="audit.read"><ActivityPage /></Allow>} />
              <Route path="more" element={<MorePage />} />
              <Route path="profile" element={<ProfilePage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
