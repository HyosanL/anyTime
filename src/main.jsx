import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import StoreInfo, { isInfo } from './StoreInfo';
import './index.css';
import { Capacitor } from '@capacitor/core';
import { startSurface } from './lib/appSurface';
import { initTheme } from './lib/theme';
import { initSheetDrag } from './lib/sheetDrag';

// Keep auth, App Check and push out of public support and deletion pages.
const App = lazy(() => import('./App'));
initTheme();
initSheetDrag();
if (Capacitor.isNativePlatform() && !isInfo) startSurface();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      {isInfo ? <StoreInfo /> : (
        <Suspense fallback={<div className="page-center">불러오는 중…</div>}>
          <App />
        </Suspense>
      )}
    </BrowserRouter>
  </StrictMode>
);
