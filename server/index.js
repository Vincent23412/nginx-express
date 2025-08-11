const os = require('os');
const express = require('express');
const morgan = require('morgan');
const client = require('prom-client');

const app = express();

/* ---------- Prometheus metrics setup ---------- */

// Registry + 預設指標（CPU/記憶體/事件迴圈等）
const register = new client.Registry();
register.setDefaultLabels({ instance: os.hostname(), service: 'express-app' });
client.collectDefaultMetrics({ register });

// HTTP 請求計數
const httpRequestCounter = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status']
});
register.registerMetric(httpRequestCounter);

// HTTP 延遲直方圖（可算 p95/p99）
const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 3, 5]
});
register.registerMetric(httpRequestDuration);

// 連線數（Gauge）
const openConnections = new client.Gauge({
  name: 'nodejs_open_tcp_connections',
  help: 'Number of open TCP connections'
});
register.registerMetric(openConnections);

// 計時/計數中介層（在路由前）
// /metrics 自己不記入統計，避免干擾
app.use((req, res, next) => {
  if (req.path === '/metrics') return next();

  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const duration = Number(process.hrtime.bigint() - start) / 1e9;

    httpRequestCounter.inc({
      method: req.method,
      route: req.route ? req.route.path : req.path,
      status: res.statusCode
    });

    httpRequestDuration.observe(
      {
        method: req.method,
        route: req.route ? req.route.path : req.path,
        status: res.statusCode
      },
      duration
    );
  });
  next();
});

// /metrics endpoint
app.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

/* ---------- App setup ---------- */

// 信任 proxy（給 X-Forwarded-For 等）
app.set('trust proxy', true);

// 日誌（/metrics 可略過）
app.use(morgan('dev', { skip: (req) => req.path === '/metrics' }));

// 靜態檔案
app.use(express.static('static'));

// 健康檢查
app.get('/healthz', (req, res) => res.send('ok'));

// Demo 首頁
app.get('/', (req, res) => {
  res.json({
    hostname: os.hostname(),
    ip: req.ip,
    realIp: req.headers['x-real-ip'],
    forwardedFor: req.headers['x-forwarded-for'] || null
  });
});

// 啟動 & 追蹤連線數
const server = app.listen(3000, () => console.log('Server on :3000'));
let conns = 0;
server.on('connection', (sock) => {
  conns++;
  openConnections.set(conns); // 同步到 Gauge
  console.log('new TCP conn, total =', conns);
  sock.on('close', () => {
    conns--;
    openConnections.set(conns);
  });
});

//（可選）優雅關閉，確保最後一次 push 指標
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down...');
  server.close(async () => {
    try {
      await register.metrics();
    } finally {
      process.exit(0);
    }
  });
});
