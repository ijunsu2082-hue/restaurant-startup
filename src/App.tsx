import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { LandingPage } from './landing/LandingPage';

const DemoPage = lazy(() => import('./demo/DemoPage'));

export function App() {
  return (
    <Routes>
      <Route
        path="/demo"
        element={
          <Suspense fallback={<div className="route-loading">Opening the floor…</div>}>
            <DemoPage />
          </Suspense>
        }
      />
      <Route path="*" element={<LandingPage />} />
    </Routes>
  );
}
