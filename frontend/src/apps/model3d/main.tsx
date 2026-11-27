import '@google/model-viewer';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Model3DApp from './Model3DApp';
import '../../index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Model3DApp />
  </StrictMode>
);
