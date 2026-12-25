'use strict';
// Tidebreath main process: one window, camera permission, and the
// SmartSpectra IPC bridge that lets the renderer SDK reach the native engine.
const { app, BrowserWindow, session } = require('electron');
const path = require('path');

let bindSmartSpectraIpc = null;
let preloadPath = null;
try {
    ({ bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main'));
    preloadPath = require.resolve('@smartspectra/node-sdk/preload');
} catch (error) {
    // SDK not installed yet (fresh clone before npm install). The renderer
    // detects this and offers Demo mode with setup instructions.
    console.warn('SmartSpectra SDK unavailable:', error && error.message);
}

function createWindow() {
    const win = new BrowserWindow({
        width: 1360,
        height: 880,
        minWidth: 980,
        minHeight: 680,
        backgroundColor: '#04182b',
        title: 'Tidebreath',
        webPreferences: {
            preload: preloadPath || undefined,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
        },
    });
    win.removeMenu();
    if (bindSmartSpectraIpc) bindSmartSpectraIpc(win);
    win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
    // Camera is requested by the renderer only after the consent checkbox
    // and an explicit Start click. Allow that one permission, deny the rest.
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(permission === 'media');
    });
    createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
