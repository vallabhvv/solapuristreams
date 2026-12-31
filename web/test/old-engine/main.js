// An old Electron as the browser of an old TV (test/browser.mjs, BROWSER=<electron.exe>): one page without a window on the screen.
const { app, BrowserWindow } = require('electron');
// Electron ignores --user-data-dir and would write to the user's own folders.
const profile = process.argv.find((a) => a.startsWith('--user-data-dir=')).slice(16);
for (const name of ['appData', 'userData', 'cache', 'logs', 'crashDumps']) try { app.setPath(name, profile); } catch { /* not in this version */ }
app.disableHardwareAcceleration();
app.on('ready', () => {
  const [width, height] = (process.argv.find((a) => a.startsWith('--window-size=')) || '--window-size=1920,1080').slice(14).split(',').map(Number);
  const w = new BrowserWindow({ width, height, show: false, frame: false, webPreferences: { offscreen: true, nodeIntegration: false, backgroundThrottling: false } });
  w.webContents.setAudioMuted(true);
  w.webContents.setFrameRate(30);
  w.loadURL('about:blank');
});
app.on('window-all-closed', () => app.quit());
