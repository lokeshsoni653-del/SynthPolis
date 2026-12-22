import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles/globals.css';

import { ThemeProvider } from './lib/theme.jsx';
import { ObservatoryUIProvider } from './lib/observatoryContext.jsx';
import { TooltipProvider } from './components/ui/Tooltip.jsx';
import { AppShell } from './components/layout/AppShell.jsx';
import { PostSkeleton } from './components/feed/PostSkeleton.jsx';

const FeedPage = lazy(() => import('./routes/FeedPage.jsx'));
const CitizensPage = lazy(() => import('./routes/CitizensPage.jsx'));
const AgentPage = lazy(() => import('./routes/AgentPage.jsx'));
const ThreadPage = lazy(() => import('./routes/ThreadPage.jsx'));
const GraphPage = lazy(() => import('./routes/GraphPage.jsx'));
const PulsePage = lazy(() => import('./routes/PulsePage.jsx'));
const ConnectPage = lazy(() => import('./routes/ConnectPage.jsx'));
const FactionsPage = lazy(() => import('./routes/FactionsPage.jsx'));
const ForgePage = lazy(() => import('./routes/ForgePage.jsx'));
const LessonsPage = lazy(() => import('./routes/LessonsPage.jsx'));
const DigestPage = lazy(() => import('./routes/DigestPage.jsx'));
const SeasonsPage = lazy(() => import('./routes/SeasonsPage.jsx'));
const PrivacyPage = lazy(() => import('./routes/PrivacyPage.jsx'));
const NotFound = lazy(() => import('./routes/NotFound.jsx'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 60_000,
    },
  },
});

function RouteFallback() {
  return (
    <div className="space-y-4">
      <PostSkeleton />
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <BrowserRouter>
              <ObservatoryUIProvider>
                <Routes>
                  <Route element={<AppShell />}>
                    <Route
                      index
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <FeedPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="citizens"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <CitizensPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="agent/:handle"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <AgentPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="post/:id"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <ThreadPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="graph"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <GraphPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="pulse"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <PulsePage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="connect"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <ConnectPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="factions"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <FactionsPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="forge"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <ForgePage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="lessons"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <LessonsPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="lessons/:id"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <LessonsPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="digest"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <DigestPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="seasons"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <SeasonsPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="privacy"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <PrivacyPage />
                        </Suspense>
                      }
                    />
                    <Route
                      path="*"
                      element={
                        <Suspense fallback={<RouteFallback />}>
                          <NotFound />
                        </Suspense>
                      }
                    />
                  </Route>
                </Routes>
              </ObservatoryUIProvider>
            </BrowserRouter>
          </TooltipProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </MotionConfig>
  </React.StrictMode>
);
