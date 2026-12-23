# money

Mobile-first React/Vite dashboard and Node.js API for BTC Up/Down 5-minute Polymarket markets. The backend is paper-trading only; it does not sign, submit, or manage live orders.

## Frontend

From the project root:

```sh
npm install
npm run dev
```

The dashboard uses local mock data when `VITE_API_BASE_URL` is empty. To use the backend, copy `.env.example` to `.env` and set:

```dotenv
VITE_API_BASE_URL=http://localhost:5000
```

Run `npm run lint` for TypeScript validation and `npm run build` for a production build.

The frontend is installable as a PWA when deployed over HTTPS. On mobile, use the browser's install prompt or the Profile tab's instructions to add it to the home screen. The service worker caches the app shell and static assets only; live API responses are never cached.

## Backend

Requires Node.js 20.19 or newer and a MongoDB Atlas connection string. Copy `server/.env.example` to `server/.env`, set `MONGODB_URI`, then run:

```sh
cd server
npm install
npm run dev
```

Use `npm start` for production. Configure `CORS_ORIGIN` as a comma-separated allowlist of frontend origins. Render deployments should set the same environment variables in the service dashboard and use `npm start`.

Run `npm test` from `server/` for the analyzer and in-memory buffer tests.

The API reads public Binance BTCUSDT klines/order-book data and discovers active BTC 5-minute markets and quotes from Polymarket Gamma/CLOB. Analysis keeps only the latest 30 one-minute and 30 five-minute candles in memory. It never writes raw candles or order books to MongoDB.

### API contract

| Method | Path | Purpose |
| --- | --- | --- |
| GET / HEAD | `/api/health/live` | Lightweight process liveness response |
| GET | `/api/trades/open` | Open paper trades |
| GET | `/api/signals/live` | Latest indicators, confirmation gates, and odds |
| GET | `/api/orders/summary` | Today's scoreboard, PnL, and fund snapshot |
| GET | `/api/orders/history?side=profit&range=today` | Closed trades (`side`: profit/loss; `range`: today/week/month/year) |
| GET | `/api/profile/state` | Strategy settings, service health, and bot metrics |
| PATCH | `/api/settings` | Update validated display/strategy settings |
| POST | `/api/bot/toggle` | Pause/resume the paper engine |
| POST | `/api/bot/mode` | Paper mode only; live mode is rejected |
| POST | `/api/snapshots/run` | Save today's available paper fund |
| POST | `/api/health/test-all` | Re-ping configured public services and MongoDB |
| DELETE | `/api/logs/skips` | Clear skip records |
| GET | `/api/orders/history.csv` | Download closed-trade CSV |

JSON errors use `{ "error": "..." }`. The frontend displays that message for failed API requests. CSV export in the current UI is generated client-side from year-filtered history responses.

### MongoDB retention and scheduled work

- `Order` records are pruned to the newest 5,000 trades; open orders are retained.
- `DailySnapshot` upserts one record per IST date and retains at most 400 dates.
- `SkipLog` has a 7-day TTL index and an additional 10,000-document retention limit.
- `BotConfig` is a singleton with the paper balance and strategy settings.
- A `node-cron` job stores the daily fund at 10:00 PM `Asia/Kolkata`.

These are application-level collection caps rather than MongoDB capped collections: open orders must be updated in place as their prices change, and TTL cleanup must delete skip records. The engine pauses after three consecutive paper losses for a one-hour cooldown. A paper balance and stake default to USD 100 and USD 5, configurable through `STARTING_BALANCE_USD` and `PAPER_STAKE_USD`.

## Security and deployment notes

Keep `MONGODB_URI` in server environment variables, never in the Vite-exposed frontend environment. The backend currently provides public-data analysis and paper trading only. Live Polymarket order execution, wallet secrets, and signing are deliberately not implemented.
# poly
