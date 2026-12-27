import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installBackButton } from '../backButton';
import { installOldBrowserFixes } from '../oldBrowsers';
import { takePlaylistsForApp } from '../sharedPlaylists';
import { App } from './App';
import './index.css';

installOldBrowserFixes();
installBackButton();

void takePlaylistsForApp()
  .catch((err: unknown) => console.warn('[Playlists]', err))
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
