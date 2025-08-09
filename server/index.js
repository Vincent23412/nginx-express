const os = require('os');
const express = require('express');
const morgan = require('morgan');

const app = express();

// 信任 proxy
app.set('trust proxy', true);

app.use(morgan('dev'));

app.use(express.static('static'));

app.get('/', (req, res) => {
  res.json({
    hostname: os.hostname(),
    ip: req.ip,
    realIp: req.headers['x-real-ip'],
    forwardedFor: req.headers['x-forwarded-for']
  });
});

app.listen(3000, () => {
  console.log('HTTP server running on port 3000');
});
