const { app, BrowserWindow } = require('electron');
console.log('Electron loaded');
console.log('App version:', app.getVersion());

app.whenReady().then(() => {
  console.log('App ready!');
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    show: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  
  win.loadURL('http://localhost:5173/');
  console.log('Window created and loading URL');
  
  win.on('closed', () => {
    console.log('Window closed');
    app.quit();
  });
}).catch(e => {
  console.error('Error:', e);
  process.exit(1);
});

app.on('window-all-closed', () => {
  console.log('All windows closed');
  app.quit();
});

console.log('Script finished, waiting for events...');
