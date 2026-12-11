import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LazyMotion, MotionConfig, domMax } from 'motion/react';
import App from './App';
import { AppStoreProvider } from './context/AppStore';
import { UiProvider } from './context/UiContext';
import { LogoMark } from './components/layout/Logo';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import '@fontsource-variable/inter';
import './styles/index.css';

function LoadingScreen() {
  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-canvas text-slate-900">
      <div className="animate-pulse"><LogoMark size={56} /></div>
      <p className="mt-5 text-lg font-semibold tracking-[0.2em]">PRIVEX</p>
      <p className="mt-1.5 text-xs uppercase tracking-[0.18em] text-slate-500">Intelligent Database Access Governance</p>
      <div className="mt-6 h-[3px] w-36 overflow-hidden rounded-full bg-white/10">
        <div className="h-full w-1/2 animate-loadbar rounded-full bg-brand-400" />
      </div>
    </div>
  );
}

function Root() {
  // Branded loading screen on the first load of a browser session only.
  const [booting, setBooting] = useState(() => {
    try { return sessionStorage.getItem('privex.booted') !== '1'; } catch { return false; }
  });
  useEffect(() => {
    if (!booting) return;
    const t = setTimeout(() => {
      setBooting(false);
      try { sessionStorage.setItem('privex.booted', '1'); } catch { /* ignore */ }
    }, 700);
    return () => clearTimeout(t);
  }, [booting]);
  return (
    // reducedMotion="user": every motion animation honours prefers-reduced-motion.
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domMax} strict>
      <UiProvider>
        <AppStoreProvider>
          {booting && <LoadingScreen />}
          <ErrorBoundary>
            <App />
          </ErrorBoundary>
        </AppStoreProvider>
      </UiProvider>
      </LazyMotion>
    </MotionConfig>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
