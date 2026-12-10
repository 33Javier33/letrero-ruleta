const { app, BrowserWindow, Menu, screen, shell, session } = require('electron');
const express = require('express');
const path = require('path');
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');

const PORT = 12399;
const ORIGIN = 'http://127.0.0.1:' + PORT;
const ALLOWED_HOSTS = ['127.0.0.1:' + PORT, 'localhost:' + PORT];
const VERSION_URL = 'https://raw.githubusercontent.com/33Javier33/letrero-ruleta/main/version.json';
const BASE_RAW_URL = 'https://raw.githubusercontent.com/33Javier33/letrero-ruleta/main/';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
// Solo nombres simples: "archivo.ext" o "carpeta/archivo.ext" (sin "..", "\" ni rutas absolutas)
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9]+)*(\/[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9]+)*)?$/;

const CSP = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self' data: blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
].join('; ');

let mainWindow = null;
let servingUpdates = false;   // se recalcula al iniciar y al aplicar una actualización
let updating = false;
const CHECK_EVERY_MS = 5 * 60 * 1000;

// ── Directorios ───────────────────────────────────────────────────────────────
function getBundledWebDir() {
    return app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..');
}
function getUserWebDir() { return path.join(app.getPath('userData'), 'web'); }

function readInt(file, pick) {
    try {
        var raw = fs.readFileSync(file, 'utf8');
        var v = parseInt(pick ? pick(raw) : raw.trim(), 10);
        return isNaN(v) ? 0 : v;
    } catch (e) { return 0; }
}
function bundledVersion() {
    return readInt(path.join(getBundledWebDir(), 'version.json'), function(r) { return JSON.parse(r).version; });
}
function userVersion() { return readInt(path.join(getUserWebDir(), 'version.txt')); }

// Ruta segura dentro de root, o null si intenta salir de ella
function safeJoin(root, rel) {
    if (rel.indexOf('\0') !== -1 || rel.indexOf('\\') !== -1) return null;
    var full = path.resolve(root, rel);
    var base = path.resolve(root) + path.sep;
    return full.startsWith(base) ? full : null;
}

// ── Servidor local (solo 127.0.0.1) ──────────────────────────────────────────
function startServer(callback) {
    const srv = express();
    srv.disable('x-powered-by');
    const bundledWebDir = getBundledWebDir();
    const userWebDir = getUserWebDir();
    // Los archivos descargados solo se usan si son más nuevos que los del instalador
    servingUpdates = userVersion() > bundledVersion();

    srv.use(function(req, res, next) {
        if (ALLOWED_HOSTS.indexOf(req.headers.host) === -1) {
            return res.status(403).type('text/plain').send('Forbidden');
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return res.status(405).type('text/plain').send('Method Not Allowed');
        }
        res.set({
            'Content-Security-Policy': CSP,
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'no-referrer',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Resource-Policy': 'same-origin',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
        });
        next();
    });

    srv.use(function(req, res, next) {
        if (!servingUpdates) return next();
        var rel;
        try { rel = decodeURIComponent(req.path).replace(/^\/+/, ''); } catch (e) { return res.status(400).end(); }
        if (rel === '' || rel.endsWith('/')) rel += 'index.html';
        var file = safeJoin(userWebDir, rel);
        if (!file) return res.status(404).end();
        fs.stat(file, function(err, st) {
            if (!err && st.isFile()) return res.sendFile(file, { dotfiles: 'deny' });
            next();
        });
    });

    srv.use(express.static(bundledWebDir, { dotfiles: 'deny', index: ['index.html'] }));
    srv.use(function(req, res) { res.status(404).type('text/plain').send('Not found'); });

    const server = srv.listen(PORT, '127.0.0.1', callback);
    server.on('error', function(err) {
        console.error('No se pudo iniciar el servidor local:', err.message);
        app.quit();
    });
}

// ── Actualización del contenido web (sin reinstalar) ──────────────────────────
function httpsGetBuffer(url, maxBytes, cb) {
    var req = https.get(url, { timeout: 20000 }, function(res) {
        if (res.statusCode !== 200) { res.resume(); return cb(new Error('HTTP ' + res.statusCode)); }
        var chunks = [], size = 0;
        res.on('data', function(c) {
            size += c.length;
            if (size > maxBytes) { req.destroy(); return cb(new Error('demasiado grande')); }
            chunks.push(c);
        });
        res.on('end', function() { if (size <= maxBytes) cb(null, Buffer.concat(chunks)); });
    });
    req.on('timeout', function() { req.destroy(new Error('timeout')); });
    req.on('error', function(e) { cb(e); });
}

function checkForUpdates() {
    if (updating) return;
    httpsGetBuffer(VERSION_URL, MAX_MANIFEST_BYTES, function(err, buf) {
        if (err) return; // sin internet: seguir con la versión actual
        var manifest;
        try { manifest = JSON.parse(buf.toString('utf8')); } catch (e) { return; }
        var remoteVer = parseInt(manifest.version, 10);
        var hashes = manifest.sha256;
        if (isNaN(remoteVer) || !hashes || typeof hashes !== 'object') return;
        if (remoteVer <= Math.max(bundledVersion(), userVersion())) return;

        var files = Object.keys(hashes);
        var valid = files.length > 0 && files.length <= 50 && files.every(function(f) {
            return SAFE_NAME.test(f) && /^[a-f0-9]{64}$/.test(String(hashes[f]));
        });
        if (!valid) return;
        updating = true;
        downloadUpdate(remoteVer, files, hashes);
    });
}

function downloadUpdate(version, files, hashes) {
    var userData = app.getPath('userData');
    var staging = path.join(userData, 'web-staging');
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });

    var i = 0;
    (function next() {
        if (i === files.length) return activate(staging, version);
        var name = files[i++];
        httpsGetBuffer(BASE_RAW_URL + name, MAX_FILE_BYTES, function(err, buf) {
            if (err) return abort(staging);
            var digest = crypto.createHash('sha256').update(buf).digest('hex');
            if (digest !== hashes[name]) return abort(staging);
            var dest = safeJoin(staging, name);
            if (!dest) return abort(staging);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, buf);
            next();
        });
    })();
}

function abort(staging) {
    fs.rmSync(staging, { recursive: true, force: true });
    updating = false;
}

// Cambio atómico: o se usa la versión completa nueva o se sigue con la anterior
function activate(staging, version) {
    var live = getUserWebDir();
    var old = live + '-old';
    try {
        fs.writeFileSync(path.join(staging, 'version.txt'), String(version));
        fs.rmSync(old, { recursive: true, force: true });
        if (fs.existsSync(live)) fs.renameSync(live, old);
        fs.renameSync(staging, live);
        fs.rmSync(old, { recursive: true, force: true });
        servingUpdates = true;
        updating = false;
        console.log('Actualización v' + version + ' verificada y aplicada.');
        applyNow();
    } catch (e) {
        if (!fs.existsSync(live) && fs.existsSync(old)) fs.renameSync(old, live);
        abort(staging);
    }
}

// Recarga operador y pantalla de la mesa: la pantalla completa es de la ventana y se mantiene
function applyNow() {
    BrowserWindow.getAllWindows().forEach(function(w) {
        if (!w.isDestroyed()) w.webContents.reloadIgnoringCache();
    });
}

// ── Seguridad de ventanas ─────────────────────────────────────────────────────
var WEB_PREFS = { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true };

function isLocal(url) {
    try { return new URL(url).origin === ORIGIN; } catch (e) { return false; }
}
function openExternalSafe(url) {
    try { if (new URL(url).protocol === 'https:') shell.openExternal(url); } catch (e) {}
}

app.on('web-contents-created', function(e, contents) {
    // Nunca navegar fuera de la app dentro de una ventana del programa
    contents.on('will-navigate', function(ev, url) {
        if (!isLocal(url)) { ev.preventDefault(); openExternalSafe(url); }
    });
    contents.on('will-redirect', function(ev, url) {
        if (!isLocal(url)) ev.preventDefault();
    });
    contents.on('will-attach-webview', function(ev) { ev.preventDefault(); });
    contents.setWindowOpenHandler(function(details) {
        if (!isLocal(details.url)) { openExternalSafe(details.url); return { action: 'deny' }; }
        if (!mainWindow || new URL(details.url).pathname.indexOf('/operador') === 0) return { action: 'deny' };
        // "Abrir Pantalla de la Mesa": segundo monitor si existe, pantalla completa
        var b = displayBoundsFor(mainWindow);
        return {
            action: 'allow',
            overrideBrowserWindowOptions: {
                x: b.x, y: b.y, width: b.width, height: b.height,
                fullscreen: true,
                frame: false,
                autoHideMenuBar: true,
                backgroundColor: '#000022',
                title: 'Letrero Ruleta — Pantalla Mesa',
                webPreferences: WEB_PREFS
            }
        };
    });
});

function addFullscreenKeys(win) {
    win.webContents.on('before-input-event', function(event, input) {
        if (input.type !== 'keyDown') return;
        if (input.key === 'F11') win.setFullScreen(!win.isFullScreen());
        if (input.key === 'Escape' && win.isFullScreen()) win.setFullScreen(false);
    });
}

function displayBoundsFor(opWin) {
    var displays = screen.getAllDisplays();
    var opDisplay = screen.getDisplayMatching(opWin.getBounds());
    var target = displays.find(function(d) { return d.id !== opDisplay.id; }) || opDisplay;
    return target.bounds;
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 850,
        backgroundColor: '#111111',
        title: 'Letrero Ruleta — Operador',
        webPreferences: WEB_PREFS
    });
    mainWindow.maximize();
    addFullscreenKeys(mainWindow);
    mainWindow.webContents.on('did-create-window', function(win) {
        win.setMenu(null);
        addFullscreenKeys(win);
    });

    mainWindow.loadURL(ORIGIN + '/operador/');
    mainWindow.webContents.once('did-finish-load', function() {
        setTimeout(checkForUpdates, 5000);
        setInterval(checkForUpdates, CHECK_EVERY_MS);
    });
    mainWindow.on('closed', function() { mainWindow = null; });
}

// ── Ciclo de vida ─────────────────────────────────────────────────────────────
if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on('second-instance', function() {
        if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
    });

    app.whenReady().then(function() {
        Menu.setApplicationMenu(null);
        // Sin cámara, micrófono, ubicación, notificaciones, etc. Solo pantalla completa.
        var allowed = ['fullscreen', 'window-management'];
        session.defaultSession.setPermissionRequestHandler(function(wc, perm, cb) { cb(allowed.indexOf(perm) !== -1); });
        session.defaultSession.setPermissionCheckHandler(function(wc, perm) { return allowed.indexOf(perm) !== -1; });
        startServer(createWindow);
    });

    app.on('window-all-closed', function() { app.quit(); });
}
