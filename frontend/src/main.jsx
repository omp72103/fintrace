import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { Providers } from './app/context.jsx';
import './styles/base.css';
import './styles/app.css';
import './styles/landing.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <Providers><App /></Providers>
    </BrowserRouter>
  </React.StrictMode>,
);
