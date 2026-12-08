import React from 'react';
import ReactDOM from 'react-dom/client';
import './shared/tokens.css';
import { App } from './app-shell/App';

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
