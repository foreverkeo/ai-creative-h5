import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import MusicApp from './MusicApp';
import '../../index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MusicApp />
  </StrictMode>
);
