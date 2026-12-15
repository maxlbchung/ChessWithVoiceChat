import React from 'react';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { blockIosPinchZoom } from './lib/pageSetup';
import './fonts/fonts.css';
import './styles.css';

blockIosPinchZoom();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
