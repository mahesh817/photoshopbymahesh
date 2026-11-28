import { lazy, Suspense } from "react";
import { Route, Router as WouterRouter, Switch } from "wouter";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { AppShell } from "./components/luma/AppShell";

const LibraryPage = lazy(() => import("./pages/LibraryPage"));
const DevelopPage = lazy(() => import("./pages/DevelopPage"));
const TastePage = lazy(() => import("./pages/TastePage"));
const GoldenPage = lazy(() => import("./pages/GoldenPage"));
const NotFound = lazy(() => import("./pages/NotFound"));

function PageFallback() {
  return (
    <div className="flex h-full items-center justify-center" role="status" aria-label="Loading">
      <div className="h-0.5 w-24 overflow-hidden rounded bg-secondary">
        <div className="h-full w-1/3 animate-pulse rounded bg-primary" />
      </div>
    </div>
  );
}

function Routes() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Switch>
        <Route path="/" component={LibraryPage} />
        <Route path="/develop/:id" component={DevelopPage} />
        <Route path="/taste" component={TastePage} />
        <Route path="/dev/golden" component={GoldenPage} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function App() {
  const base = import.meta.env.BASE_URL === "/"
    ? undefined
    : import.meta.env.BASE_URL.replace(/\/$/, "");

  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark" switchable>
        <TooltipProvider delayDuration={400}>
          <Toaster position="bottom-right" />
          <WouterRouter base={base}>
            <AppShell>
              <Routes />
            </AppShell>
          </WouterRouter>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
