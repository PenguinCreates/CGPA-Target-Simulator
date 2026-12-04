/**
 * Standalone production server for Expo static builds.
 *
 * Serves the output of build.js (static-build/) with two special routes:
 * - GET / or /manifest with expo-platform header → platform manifest JSON
 * - GET / without expo-platform → landing page HTML
 * Everything else falls through to static file serving from ./static-build/.
 *
 * Zero external dependencies — uses only Node.js built-ins (http, fs, path).
 */

import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const STATIC_ROOT = path.resolve(__dirname, '..', 'static-build');
const TEMPLATE_PATH = path.resolve(__dirname, 'templates', 'landing-page.html');
const basePath = (process.env.BASE_PATH || '/').replace(/\/+$/, '');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json',
};

function collectStaticFiles(root, current = root, files = new Map()) {
  if (!fs.existsSync(root)) return files;
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absolutePath = path.join(current, entry.name);
    if (entry.isDirectory()) {
      collectStaticFiles(root, absolutePath, files);
    } else if (entry.isFile()) {
      const key = path.relative(root, absolutePath).split(path.sep).join('/');
      files.set(key, {
        content: fs.readFileSync(absolutePath),
        extension: path.extname(absolutePath).toLowerCase(),
      });
    }
  }
  return files;
}

const STATIC_FILES = collectStaticFiles(STATIC_ROOT);

function getAppName() {
  try {
    const appJsonPath = path.resolve(__dirname, '..', 'app.json');
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf-8'));
    return typeof appJson.expo?.name === 'string'
      ? appJson.expo.name
      : 'App Landing Page';
  } catch {
    return 'App Landing Page';
  }
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function toScriptString(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
}

function requestOrigin(req) {
  const forwardedHost = req.headers['x-forwarded-host'];
  const rawHost = (typeof forwardedHost === 'string' ? forwardedHost : req.headers.host || '')
    .split(',')[0]
    .trim();
  const forwardedProto = req.headers['x-forwarded-proto'];
  const rawProto = (typeof forwardedProto === 'string' ? forwardedProto : 'https')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const protocol = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';

  try {
    const origin = new URL(`${protocol}://${rawHost}`);
    if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
      return 'https://localhost';
    }
    return origin.origin;
  } catch {
    return 'https://localhost';
  }
}

function serveManifest(platform, res) {
  const manifestKey = platform === 'ios'
    ? 'ios/manifest.json'
    : platform === 'android'
      ? 'android/manifest.json'
      : '';
  const manifestAsset = STATIC_FILES.get(manifestKey);

  if (!manifestAsset) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({ error: `Manifest not found for platform: ${platform}` }),
    );
    return;
  }

  res.writeHead(200, {
    'content-type': 'application/json',
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
  });
  res.end(manifestAsset.content);
}

function serveLandingPage(req, res, landingPageTemplate, appName) {
  const origin = requestOrigin(req);
  const host = new URL(origin).host;
  const expsUrl = `exps://${host}${basePath}`;

  const html = landingPageTemplate
    .replace(/EXPS_URL_ATTRIBUTE_PLACEHOLDER/g, escapeHtml(expsUrl))
    .replace(/EXPS_URL_JSON_PLACEHOLDER/g, toScriptString(expsUrl))
    .replace(/APP_NAME_PLACEHOLDER/g, escapeHtml(appName));

  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}

function serveStaticFile(urlPath, res) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  if (decodedPath.includes('\0')) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  const segments = decodedPath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (segments.includes('..')) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const key = segments.filter((segment) => segment !== '.').join('/');
  const asset = STATIC_FILES.get(key);
  if (!asset) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const contentType = MIME_TYPES[asset.extension] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': contentType });
  res.end(asset.content);
}

const landingPageTemplate = fs.readFileSync(TEMPLATE_PATH, 'utf-8');
const appName = getAppName();

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  const url = new URL(req.url || '/', 'http://localhost');
  let pathname = url.pathname;

  if (basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`))) {
    pathname = pathname.slice(basePath.length) || '/';
  }

  if (pathname === '/' || pathname === '/manifest') {
    const platform = req.headers['expo-platform'];
    if (platform === 'ios' || platform === 'android') {
      return serveManifest(platform, res);
    }

    if (pathname === '/') {
      return serveLandingPage(req, res, landingPageTemplate, appName);
    }
  }

  serveStaticFile(pathname, res);
});

const port = parseInt(process.env.PORT || '3000', 10);
server.listen(port, '0.0.0.0', () => {
  console.log(`Serving static Expo build on port ${port}`);
});
