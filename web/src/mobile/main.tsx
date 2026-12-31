import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installBackButton } from '../backButton';
import '../tv/index.css';
import { appPlaylistsReady } from '../sharedPlaylists';
import { App } from './App';
import './mobile.css';
import { goBack } from './ui';

installBackButton(goBack);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.defaultPrevented && !(e.target instanceof Element && e.target.closest('[role="dialog"], [aria-label="Settings panel"]'))) goBack();
});

void appPlaylistsReady();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
