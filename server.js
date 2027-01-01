#!/usr/bin/env node
// Outpost — 零依赖、单文件的轻量自托管监控与状态页
// 只依赖 Node.js 内置模块，不需要 npm install，不需要数据库。

import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------- 配置（全部可用环境变量覆盖） ----------
const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const AUTH_TOKEN = process.env.AUTH_TOKEN || '';          // 为空 = 不鉴权（仅建议内网）
const DEFAULT_INTERVAL = parseInt(process.env.CHECK_INTERVAL || '60', 10); // 秒
const HISTORY_LIMIT = parseInt(process.env.HISTORY_LIMIT || '200', 10);    // 每台监控保留条数
const UPTIME_WINDOW = parseInt(process.env.UPTIME_WINDOW || '86400', 10);  // 可用率统计窗口（秒）
const WEBHOOK_URL = process.env.WEBHOOK_URL || '';        // 状态变化时 POST 通知（可选）

const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- 存储（单 JSON 文件，零依赖） ----------
let state = { monitors: [], history: {} };

function load() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    state = {
      monitors: Array.isArray(parsed.monitors) ? parsed.monitors : [],
      history: parsed.history && typeof parsed.history === 'object' ? parsed.history : {},
    };
  } catch {
    state = { monitors: [], history: {} };
  }
}

function save() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
}

function record(id, result) {
  const arr = state.history[id] || (state.history[id] = []);
  arr.push(result);
  if (arr.length > HISTORY_LIMIT) arr.splice(0, arr.length - HISTORY_LIMIT);
}

// ---------- 探测逻辑 ----------
function parseHostPort(target) {
  // 接受 "host:port" 或 "tcp://host:port"
  let t = String(target || '').trim();
  if (t.startsWith('tcp://')) t = t.slice(6);
  const i = t.lastIndexOf(':');
  if (i === -1) return { host: t, port: 80 };
  const host = t.slice(0, i);
  const port = parseInt(t.slice(i + 1), 10);
  if (!host || Number.isNaN(port)) return { host: t, port: 80 };
  return { host, port };
}

async function checkHttp(m) {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = (m.timeout || 10) * 1000;
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(m.url, {
      method: (m.method || 'GET').toUpperCase(),
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const ms = Date.now() - started;
    const ok = !m.expectedStatus || Number(m.expectedStatus) === res.status;
    return { up: ok, code: res.status, ms };
  } catch (e) {
    clearTimeout(timer);
    return { up: false, code: 0, ms: Date.now() - started, error: String(e.message || e) };
  }
}

function checkTcp(m) {
  return new Promise((resolve) => {
    const started = Date.now();
    const { host, port } = parseHostPort(m.url || m.host);
    const socket = net.connect({ host, port, timeout: (m.timeout || 10) * 1000 });
    const done = (up, error) =>
      resolve({ up, code: up ? 200 : 0, ms: Date.now() - started, error });
    socket.on('connect', () => { socket.destroy(); done(true); });
    socket.on('timeout', () => { socket.destroy(); done(false, 'timeout'); });
    socket.on('error', (e) => done(false, String(e.message)));
  });
}

async function runCheck(m) {
  const result = m.type === 'tcp' ? await checkTcp(m) : await checkHttp(m);
  result.ts = Date.now();
  const prev = m.status;
  m.status = result.up ? 'up' : 'down';
  m.lastCheck = result.ts;
  m.lastResult = result;
  record(m.id, result);
  save();
  if (WEBHOOK_URL && prev && prev !== m.status) notify(m, result);
}

function uptimePct(id) {
  const arr = state.history[id] || [];
  const cutoff = Date.now() - UPTIME_WINDOW * 1000;
  const recent = arr.filter((e) => e.ts >= cutoff);
  if (!recent.length) return 100;
  const ups = recent.filter((e) => e.up).length;
  return Math.round((ups / recent.length) * 1000) / 10;
}

async function notify(m, result) {
  try {
    await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ monitor: m, result }),
    });
  } catch {
    /* 通知失败不影响主流程 */
  }
}

// ---------- 定时调度 ----------
const timers = new Map();
function schedule(m) {
  clearInterval(timers.get(m.id));
  const ms = (m.interval || DEFAULT_INTERVAL) * 1000;
  runCheck(m); // 启动即测一次
  timers.set(m.id, setInterval(() => runCheck(m), ms));
}

function startAll() {
  for (const m of state.monitors) schedule(m);
}

// ---------- HTTP 服务 ----------
function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (c) => {
      buf += c;
      if (buf.length > 1e6) reject(new Error('body too large'));
    });
    req.on('end', () => {
      if (!buf) return resolve({});
      try { resolve(JSON.parse(buf)); } catch { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

function authorized(req) {
  if (!AUTH_TOKEN) return true;
  const h = req.headers.authorization || '';
  if (h === `Bearer ${AUTH_TOKEN}`) return true;
  const u = new URL(req.url, 'http://x');
  return u.searchParams.get('token') === AUTH_TOKEN;
}

function publicMonitors() {
  return state.monitors.map((m) => ({
    id: m.id,
    name: m.name,
    type: m.type,
    url: m.url || m.host,
    status: m.status || 'unknown',
    uptime: uptimePct(m.id),
    lastCheck: m.lastCheck || null,
    lastResult: m.lastResult || null,
  }));
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;

  try {
    // 公开状态页
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      const file = path.join(PUBLIC_DIR, 'index.html');
      if (fs.existsSync(file)) {
        const html = fs.readFileSync(file);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': html.length });
        return res.end(html);
      }
      return res.end('Outpost is running. Status page not found.');
    }

    if (req.method === 'GET' && p === '/healthz') {
      return json(res, 200, { ok: true, uptime: Math.round(process.uptime()) });
    }

    // 公开：聚合状态
    if (req.method === 'GET' && p === '/api/status') {
      return json(res, 200, {
        total: state.monitors.length,
        up: state.monitors.filter((m) => m.status === 'up').length,
        down: state.monitors.filter((m) => m.status === 'down').length,
        monitors: publicMonitors(),
      });
    }

    // 公开：监控列表（详情在 /api/status）
    if (req.method === 'GET' && p === '/api/monitors') {
      return json(res, 200, publicMonitors());
    }

    // 管理：新增监控
    if (req.method === 'POST' && p === '/api/monitors') {
      if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const type = body.type === 'tcp' ? 'tcp' : 'http';
      const target = String(body.url || body.host || '').trim();
      if (!name || !target) return json(res, 400, { error: 'name and url/host are required' });
      const m = {
        id: body.id || cryptoRandomId(),
        name,
        type,
        url: target,
        interval: Math.max(10, Number(body.interval) || DEFAULT_INTERVAL),
        timeout: Math.max(1, Number(body.timeout) || 10),
        method: body.method || 'GET',
        expectedStatus: body.expectedStatus ? Number(body.expectedStatus) : null,
        status: 'unknown',
      };
      state.monitors.push(m);
      save();
      schedule(m);
      return json(res, 201, publicMonitors().find((x) => x.id === m.id));
    }

    // 管理：删除监控
    if (req.method === 'DELETE' && p.startsWith('/api/monitors/')) {
      if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });
      const id = p.slice('/api/monitors/'.length);
      const i = state.monitors.findIndex((m) => m.id === id);
      if (i === -1) return json(res, 404, { error: 'not found' });
      state.monitors.splice(i, 1);
      delete state.history[id];
      clearInterval(timers.get(id));
      timers.delete(id);
      save();
      return json(res, 200, { ok: true });
    }

    return json(res, 404, { error: 'not found' });
  } catch (e) {
    return json(res, 500, { error: String(e.message || e) });
  }
});

function cryptoRandomId() {
  return globalThis.crypto.randomUUID();
}

load();
startAll();
server.listen(PORT, HOST, () => {
  console.log(`[outpost] listening on http://${HOST}:${PORT}`);
  console.log(`[outpost] monitoring ${state.monitors.length} target(s), data: ${DATA_FILE}`);
  if (!AUTH_TOKEN) console.log('[outpost] 未设置 AUTH_TOKEN，写接口无鉴权（仅建议内网使用）');
});
