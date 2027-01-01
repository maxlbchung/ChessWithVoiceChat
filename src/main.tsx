import React from 'react';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { startLeavePage } from './lib/leavePage';
import { blockIosPinchZoom } from './lib/pageSetup';
import { del as idbDel } from 'idb-keyval';
import './fonts/fonts.css';
import './styles.css';

// The pre-2.45 theme cached ~1 MB of baked textures here; nothing reads them now.
idbDel('vcc.washes.v1').catch(() => {});

blockIosPinchZoom();
startLeavePage();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
