import React from 'react';
import ReactDOM from 'react-dom/client';
import { PartyShell } from './PartyShell';
import { blockIosPinchZoom } from '../lib/pageSetup';
import '../fonts/fonts.css';
import '../styles.css';

// Entry for the standalone Party page (party/index.html, served at /party/).
// Deliberately separate from the game app at /app/: no router, no game
// pages, no matchmaking — just the party rooms. Shares the identity, settings
// and design system with the app (same origin, same styles.css).

blockIosPinchZoom();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PartyShell />
  </React.StrictMode>,
);
