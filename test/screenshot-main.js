'use strict';
// Dev-only visual check: xvfb-run electron test/screenshot-main.js --no-sandbox
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        width: 1360, height: 900, show: true,
        webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false },
    });
    await win.loadFile(path.join(__dirname, '..', 'index.html'));
    await wait(2500);
    let img = await win.webContents.capturePage();
    fs.writeFileSync('/tmp/tidebreath-home.png', img.toPNG());
    console.log('home screenshot saved');

    await win.webContents.executeJavaScript("document.getElementById('btnDemo').click()");
    // Breathe with the Space key through calibration (6s) + countdown (3s) + play.
    for (let cycle = 0; cycle < 4; cycle += 1) {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
        await wait(3200);
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
        await wait(4200);
        if (cycle === 2) {
            img = await win.webContents.capturePage();
            fs.writeFileSync('/tmp/tidebreath-play.png', img.toPNG());
            console.log('play screenshot saved');
            const state = await win.webContents.executeJavaScript(
                "({score: document.getElementById('hudScore').textContent," +
                " time: document.getElementById('hudTime').textContent," +
                " phase: document.getElementById('sigPhase').textContent," +
                " rate: document.getElementById('sigRate').textContent," +
                " status: document.getElementById('signalStatus').textContent})"
            );
            console.log('HUD state:', JSON.stringify(state));
        }
    }
    img = await win.webContents.capturePage();
    fs.writeFileSync('/tmp/tidebreath-play2.png', img.toPNG());
    console.log('second play screenshot saved');
    app.quit();
});
