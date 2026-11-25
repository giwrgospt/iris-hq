const { app, BrowserWindow } = require('electron');

// Set user data path to writable location
const path = require('path');
app.setPath('userData', path.join(__dirname, '.satoru', 'desktop'));

console.log('Electron loaded');
console.log('UserData:', app.getPath('userData'));

let win = null;

app.on('ready', () => {
  console.log('App ready!');
  win = new BrowserWindow({
    width: 800,
    height: 600,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  
  win.loadURL('http://localhost:5173/').then(() => {
    console.log('Window loaded');
  }).catch(e => {
    console.error('Load error:', e);
  });
  
  win.on('closed', () => {
    console.log('Window closed');
    win = null;
    app.quit();
  });
});

app.on('window-all-closed', () => {
  console.log('All windows closed');
  if (process.platform !== 'darwin') app.quit();
});
