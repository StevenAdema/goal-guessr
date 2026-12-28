import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HostApp } from './HostApp';
import { PlayerApp } from './PlayerApp';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>{window.location.pathname === '/host' ? <HostApp /> : <PlayerApp />}</StrictMode>,
);
