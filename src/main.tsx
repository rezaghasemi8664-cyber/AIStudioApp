// src/main.tsx - Entry Point اصلی اپلیکیشن رونیا
import './index.css';
import './fintech-ui.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import PublicLandingPage from './components/PublicLandingPage';
import { NotificationProvider } from './components/NotificationSystem';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error(
    'Root element with id "root" not found in the DOM. ' +
    'Make sure index.html contains <div id="root"></div>'
  );
}

const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
const searchParams = new URLSearchParams(window.location.search);
const paymentStatus = searchParams.get('payment');
const isPaymentReturn = ['success', 'failed', 'cancelled', 'pending'].includes(paymentStatus || '');

// Installed web apps (including browser "Add to Home Screen" launches)
// should open the application directly instead of showing the public landing page.
// iOS Safari exposes the standalone state through navigator.standalone.
const isStandaloneLaunch =
  window.matchMedia?.('(display-mode: standalone)').matches === true ||
  (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

// The root path normally renders the public landing page in a regular browser.
// Payment gateway callbacks and installed-app launches must render App so that
// the login screen (or an existing authenticated session) can be restored.
const isPublicLandingPage =
  (normalizedPath === '/' || normalizedPath === '/about') &&
  !isPaymentReturn &&
  !isStandaloneLaunch;

// Preserve saved authentication when an installed app starts. This allows
// App to restore an existing session, or show Login when no session exists.
// Regular browser navigation keeps the existing session-clearing behavior.
if (!isPublicLandingPage && !isPaymentReturn && !isStandaloneLaunch) {
  try {
    localStorage.removeItem('currentUser');
    localStorage.removeItem('user');
    localStorage.removeItem('auth_user');
    localStorage.removeItem('token');
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
  } catch {
    // در محیط‌هایی که localStorage در دسترس نیست، App بدون نشست اجرا می‌شود.
  }
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    {isPublicLandingPage ? (
      <>
        <style>{`.roniya-public-page .public-brand img { display: none !important; } .roniya-public-page .public-brand { gap: 0 !important; }`}</style>
        <PublicLandingPage />
      </>
    ) : (
      <NotificationProvider>
        <App />
      </NotificationProvider>
    )}
  </React.StrictMode>
);
