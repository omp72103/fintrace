import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Shell from './app/Shell.jsx';
import Overview from './app/pages/Overview.jsx';
import Detection from './app/pages/Detection.jsx';
import Drift from './app/pages/Drift.jsx';
import Feedback from './app/pages/Feedback.jsx';
import Method from './app/pages/Method.jsx';
import Scan from './app/pages/Scan.jsx';

const Landing = lazy(() => import('./landing/Landing.jsx'));
const Investigation = lazy(() => import('./app/pages/Investigation.jsx'));

export default function App() {
  return (
    <Suspense fallback={<div style={{ padding: 40 }} className="skeleton" />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/app" element={<Shell />}>
          <Route index element={<Overview />} />
          <Route path="scan" element={<Scan />} />
          <Route path="detection" element={<Detection />} />
          <Route path="investigate/:alertId?" element={<Investigation />} />
          <Route path="drift" element={<Drift />} />
          <Route path="feedback" element={<Feedback />} />
          <Route path="method" element={<Method />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
