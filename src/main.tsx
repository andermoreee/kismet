import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App';
import { AuthProvider } from './state/auth';
import { ToastProvider } from './state/toast';

createRoot(document.getElementById('root')!).render(
  <StrictMode><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></StrictMode>,
);
