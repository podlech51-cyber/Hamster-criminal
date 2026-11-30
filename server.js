import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, createHmac } from 'node:crypto';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 10000);
const SUPABASE = 'https://epuspknylfyjszqdybja.supabase.co/functions/v1';
const APP_ORIGIN = (process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const APP_URL = (APP_ORIGIN || 'https://example.invalid') + '/?v=20261130-render-1';

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}
function webhookSecret() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  return token ? createHmac('sha256', token).update('hamster-criminal-webhook-v1').digest('hex') : '';
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}
async function readBody(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Payload too large'), { status: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}
async function telegram(method, payload) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is missing');
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.description || ('Telegram API ' + method + ' failed'));
  return data.result;
}
async function proxyGame(req, res) {
  if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed' });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return json(res, 503, { ok: false, error: 'Game service is not configured' });
  try {
    const payload = await readBody(req);
    const upstream = await fetch(SUPABASE + '/game', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'x-telegram-bot-token': token },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000)
    });
    const body = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0'
    });
    res.end(body);
  } catch (error) {
    console.error('Supabase game proxy:', error.message);
    json(res, error.status || 503, { ok: false, error: error.status ? error.message : 'Game service temporarily unavailable' });
  }
}
async function proxyMarket(req, res, url) {
  if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'Method not allowed' });
  try {
    const upstream = await fetch(SUPABASE + '/market' + url.search, {
      headers: { 'Accept': 'application/json', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(12000)
    });
    const body = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0'
    });
    res.end(body);
  } catch (error) {
    console.error('Supabase market proxy:', error.message);
    json(res, 503, { ok: false, error: 'Market temporarily unavailable' });
  }
}
async function setupTelegram(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed' });
  if (!safeEqual(webhookSecret(), url.searchParams.get('key') || req.headers['x-setup-key'])) {
    return json(res, 403, { ok: false, error: 'Forbidden' });
  }
  try {
    const secret = webhookSecret();
    if (!secret) throw new Error('TELEGRAM_BOT_TOKEN is missing');
    if (!APP_ORIGIN) throw new Error('APP_ORIGIN is missing');
    const bot = await telegram('getMe', {});
    const webhookUrl = APP_ORIGIN + '/api/telegram/webhook';
    await telegram('setWebhook', { url: webhookUrl, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: false });
    const info = await telegram('getWebhookInfo', {});
    if (info.url !== webhookUrl) throw new Error('Telegram webhook URL verification failed');
    const menu = await telegram('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Играть', web_app: { url: APP_URL } } });
    const commands = await telegram('setMyCommands', { commands: [{ command: 'start', description: 'Открыть игру' }, { command: 'help', description: 'Помощь' }] });
    return json(res, 200, { ok: true, bot: bot.username, webhook: true, webhookUrl: info.url, pendingUpdates: info.pending_update_count, menuButton: menu, commands, miniAppUrl: APP_URL });
  } catch (error) {
    console.error('Telegram setup error:', error.message);
    return json(res, 500, { ok: false, error: error.message || 'Telegram setup failed' });
  }
}
async function telegramWebhook(req, res) {
  if (req.method === 'GET') return json(res, 200, { ok: true, endpoint: 'telegram-webhook', appUrl: APP_URL });
  if (req.method !== 'POST') return json(res, 405, { ok: false });
  if (!safeEqual(webhookSecret(), req.headers['x-telegram-bot-api-secret-token'])) {
    return json(res, 401, { ok: false });
  }
  try {
    const update = await readBody(req);
    const message = update.message;
    if (!message?.chat?.id) return json(res, 200, { ok: true });
    const text = typeof message.text === 'string' ? message.text : '';
    const chatId = message.chat.id;
    const isPrivate = message.chat.type === 'private';
    const playButton = { inline_keyboard: [[{ text: '🎮 Играть', web_app: { url: APP_URL } }]] };
    if (/^\/start(?:@\w+)?(?:\s|$)/i.test(text)) {
      if (isPrivate) {
        await telegram('setChatMenuButton', { chat_id: chatId, menu_button: { type: 'web_app', text: 'Играть', web_app: { url: APP_URL } } });
        await telegram('sendMessage', { chat_id: chatId, text: '🐹 Добро пожаловать в «Хамстер Криминал»!\nНажми кнопку ниже, чтобы открыть игру.', reply_markup: playButton });
      } else {
        await telegram('sendMessage', { chat_id: chatId, text: 'Открой бота в личном чате и нажми /start.' });
      }
    } else if (/^\/help(?:@\w+)?(?:\s|$)/i.test(text)) {
      await telegram('sendMessage', { chat_id: chatId, text: 'Нажми кнопку «Играть», чтобы открыть игру. Прогресс сохраняется на сервере.' });
    } else if (isPrivate) {
      await telegram('sendMessage', { chat_id: chatId, text: 'Чтобы начать играть, нажми кнопку «Играть» ниже.', reply_markup: playButton });
    }
    return json(res, 200, { ok: true });
  } catch (error) {
    console.error('Telegram webhook error:', error.message);
    return json(res, 500, { ok: false });
  }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.webm': 'video/webm' };
async function staticFile(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return json(res, 400, { ok: false }); }
  let file = path.resolve(ROOT, '.' + decoded);
  if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, 'index.html')) return json(res, 403, { ok: false });
  try {
    let info = await stat(file);
    if (info.isDirectory()) { file = path.join(file, 'index.html'); info = await stat(file); }
    if (!info.isFile()) throw new Error('Not a file');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': path.basename(file) === 'index.html' ? 'no-store' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  } catch {
    if (!path.extname(decoded) || decoded === '/') return staticFile(req, res, '/index.html');
    json(res, 404, { ok: false, error: 'Not found' });
  }
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  try {
    if (url.pathname === '/healthz') return json(res, 200, { ok: true, service: 'hamster-criminal', host: APP_ORIGIN || null });
    if (url.pathname === '/api/game') return await proxyGame(req, res);
    if (url.pathname === '/api/market') return await proxyMarket(req, res, url);
    if (url.pathname === '/api/telegram/setup') return await setupTelegram(req, res, url);
    if (url.pathname === '/api/telegram/webhook') return await telegramWebhook(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { ok: false, error: 'Method not allowed' });
    return await staticFile(req, res, url.pathname);
  } catch (error) {
    console.error('Request error:', error);
    if (!res.headersSent) json(res, 500, { ok: false, error: 'Internal server error' });
    else res.destroy();
  }
});
server.listen(PORT, '0.0.0.0', async () => {
  console.log('Hamster Criminal listening on ' + PORT);
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    console.warn('Telegram bot token is not configured yet; add TELEGRAM_BOT_TOKEN in Render Environment.');
    return;
  }
  try {
    if (!APP_ORIGIN) throw new Error('Render external URL is not available yet');
    const webhookUrl = APP_ORIGIN + '/api/telegram/webhook';
    await telegram('setWebhook', { url: webhookUrl, secret_token: webhookSecret(), allowed_updates: ['message'], drop_pending_updates: false });
    await telegram('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Играть', web_app: { url: APP_URL } } });
    await telegram('setMyCommands', { commands: [{ command: 'start', description: 'Открыть игру' }, { command: 'help', description: 'Помощь' }] });
    console.log('Telegram bot connected; webhook and Mini App menu configured:', webhookUrl);
  } catch (error) {
    console.error('Telegram auto-setup failed:', error.message);
  }
});
