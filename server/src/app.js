import compression from 'compression';
import cors from 'cors';
import express from 'express';
import { config } from './config.js';
import { apiRouter } from './routes/api.js';

export const app = express();

app.disable('x-powered-by');
app.use(compression({ threshold: 0 }));
app.use(cors({
  origin(origin, callback) {
    if (!origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
  methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
}));
app.use(express.json({ limit: '16kb' }));

app.use('/api', apiRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

app.use((error, _req, res, _next) => {
  const status =
    Number.isInteger(error.statusCode || error.status) ? (error.statusCode || error.status) :
      error.name === 'ValidationError' || error.name === 'CastError' ? 400 :
        error.type === 'entity.parse.failed' ? 400 : 500;
  if (status >= 500) console.error('[api] Request failed:', error);
  res.status(status).json({
    error: status >= 500 ? 'The request could not be completed. Please try again.' : error.message,
  });
});
