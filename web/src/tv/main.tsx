import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installBackButton } from '../backButton';
import { installOldBrowserFixes } from '../oldBrowsers';
import { appPlaylistsReady } from '../sharedPlaylists';
import { App } from './App';
import { installPointer } from './services/pointer';
import './index.css';

installOldBrowserFixes();
installBackButton();
installPointer();

void appPlaylistsReady();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
