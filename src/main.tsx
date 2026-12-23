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

// Authentication belongs to one live browser/PWA page session.
// Reloading the same tab keeps sessionStorage, but a fresh launch must sign in.
const APP_SESSION_MARKER = 'roniya_app_session_active';
const APP_BACKGROUND_AT_KEY = 'roniya_app_background_at';
const FORCE_REAUTH_KEY = 'roniya_force_reauth';
const APP_INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000;
const AUTH_STORAGE_KEYS = ['currentUser', 'user', 'auth_user', 'token', 'accessToken', 'refreshToken'];

const clearStoredAuthentication = () => {
  for (const key of AUTH_STORAGE_KEYS) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
  // Clear any non-HttpOnly auth cookies as well. HttpOnly cookies are revoked
  // by the normal /auth/logout call when App consumes FORCE_REAUTH_KEY.
  for (const name of ['accessToken', 'token', 'authToken', 'refreshToken']) {
    document.cookie = `${encodeURIComponent(name)}=; Max-Age=0; path=/; SameSite=Lax`;
  }
};

if (!isPublicLandingPage) {
  try {
    const isFreshAppSession = sessionStorage.getItem(APP_SESSION_MARKER) !== '1';

    if (isFreshAppSession) {
      clearStoredAuthentication();
      sessionStorage.removeItem(APP_BACKGROUND_AT_KEY);
      if (isStandaloneLaunch) sessionStorage.setItem(FORCE_REAUTH_KEY, '1');
      sessionStorage.setItem(APP_SESSION_MARKER, '1');
    } else if (isStandaloneLaunch) {
      const backgroundAt = Number(sessionStorage.getItem(APP_BACKGROUND_AT_KEY) || 0);
      if (backgroundAt > 0 && Date.now() - backgroundAt >= APP_INACTIVITY_TIMEOUT_MS) {
        clearStoredAuthentication();
        sessionStorage.setItem(FORCE_REAUTH_KEY, '1');
      }
      sessionStorage.removeItem(APP_BACKGROUND_AT_KEY);
    }

    // Only installed experiences use the five-minute inactivity rule.
    // A quick return from the background keeps the current login session.
    if (isStandaloneLaunch) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          sessionStorage.setItem(APP_BACKGROUND_AT_KEY, String(Date.now()));
          return;
        }

        const backgroundAt = Number(sessionStorage.getItem(APP_BACKGROUND_AT_KEY) || 0);
        sessionStorage.removeItem(APP_BACKGROUND_AT_KEY);
        if (backgroundAt > 0 && Date.now() - backgroundAt >= APP_INACTIVITY_TIMEOUT_MS) {
          sessionStorage.setItem(FORCE_REAUTH_KEY, '1');
          window.dispatchEvent(new CustomEvent('auth:unauthorized'));
        }
      });
    }
  } catch {
    try {
      clearStoredAuthentication();
      if (isStandaloneLaunch) sessionStorage.setItem(FORCE_REAUTH_KEY, '1');
    } catch { /* Storage may be disabled by the browser. */ }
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
