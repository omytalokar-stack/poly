# money

Mobile-first React/Vite dashboard and Node.js API for multi-coin, multi-timeframe Polymarket crypto Up/Down markets. The backend defaults to paper trading; live CLOB order execution is opt-in through server configuration.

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

Requires Node.js 24 or newer and a MongoDB Atlas connection string. Copy `server/.env.example` to `server/.env`, set `MONGODB_URI`, then run:

```sh
cd server
npm install
npm run dev
```

Use `npm start` for production. Configure `CORS_ORIGIN` as a comma-separated allowlist of frontend origins. Render deployments should set the same environment variables in the service dashboard and use `npm start`.

Run `npm test` from `server/` for the analyzer and in-memory buffer tests.

The API discovers active BTC, ETH, SOL, XRP, DOGE, BNB, ZEC, and HYPE Up/Down markets at 5-minute, 15-minute, and 1-hour intervals, then scans those with available Binance or Bybit spot data. Analysis keeps at most the latest 30 candles per symbol and interval (1m, 5m, 15m, and 1h) in memory; raw candles and order books are never written to MongoDB. Both execution modes use the same signal gates and risk checks.

Trading mode defaults to `paper` and is persisted in the backend's `BotConfig`. To opt into live Polymarket CLOB execution, configure `POLYMARKET_PRIVATE_KEY`, `POLYMARKET_FUNDER_ADDRESS`, `POLYMARKET_API_KEY`, `POLYMARKET_API_SECRET`, and `POLYMARKET_API_PASSPHRASE` in the server environment; `POLYMARKET_CHAIN_ID` defaults to `137`. These credentials are not needed in paper mode. The Profile page's Paper/Live toggle confirms before enabling live orders, and the backend verifies credentials and a minimum live USDC balance before persisting the switch. `TRADING_MODE` remains a paper-default startup setting; if live mode is persisted, startup also requires the live credentials.

### API contract

| Method | Path | Purpose |
| --- | --- | --- |
| GET / HEAD | `/api/health/live` | Lightweight process liveness response |
| GET | `/api/trades/open` | Open trades for the active mode |
| GET | `/api/signals/live` | Latest indicators, confirmation gates, and odds |
| GET | `/api/orders/summary` | Today's scoreboard, PnL, and fund snapshot |
| GET | `/api/orders/history?side=profit&range=today` | Closed trades (`side`: profit/loss; `range`: today/week/month/year) |
| GET | `/api/profile/state` | Strategy settings, service health, and bot metrics |
| PATCH | `/api/settings` | Update validated display/strategy settings |
| POST | `/api/bot/toggle` | Pause/resume the active execution mode |
| POST | `/api/bot/mode` | Preflight and persist `paper` or `live` mode |
| POST | `/api/snapshots/run` | Save today's available fund |
| POST | `/api/health/test-all` | Re-ping configured public services and MongoDB |
| DELETE | `/api/logs/skips` | Clear skip records |
| GET | `/api/orders/history.csv` | Download closed-trade CSV |

JSON errors use `{ "error": "..." }`. The frontend displays that message for failed API requests. CSV export in the current UI is generated client-side from year-filtered history responses.

### MongoDB retention and scheduled work

- `Order` records are pruned to the newest 5,000 trades; open orders are retained.
- `DailySnapshot` upserts one record per IST date and retains at most 400 dates.
- `SkipLog` has a 7-day TTL index and an additional 10,000-document retention limit.
- `BotConfig` is a singleton with paper balance, strategy settings, and mode-specific live risk state.
- A `node-cron` job stores the daily fund at 10:00 PM `Asia/Kolkata`.

These are application-level collection caps rather than MongoDB capped collections: open orders must be updated in place as their prices change, and TTL cleanup must delete skip records. Both modes use a 2-loss, 45-minute streak cooldown, 2% balance-based sizing clamped to $1–$10, a 5% daily loss cap, a 6% daily profit lock, a three-position limit, and a 15-minute per-coin loss cooldown. Paper balance defaults to USD 100 and is configurable through `STARTING_BALANCE_USD`; risk defaults can be adjusted with `RISK_PCT_PER_TRADE`, `MIN_STAKE_USD`, `MAX_STAKE_USD`, `MAX_ENTRY_ODDS`, `DAILY_LOSS_LIMIT_PCT`, `DAILY_PROFIT_LOCK_PCT`, `STREAK_COOLDOWN_MS`, `MAX_OPEN_POSITIONS`, and `COIN_COOLDOWN_MS`.

## Security and deployment notes

Keep `MONGODB_URI` and all Polymarket credentials in server environment variables, never in the Vite-exposed frontend environment. Configure any required trading approvals directly with Polymarket before enabling live mode; the backend does not create approvals. The live adapter is limited to reading collateral/positions/open orders, placing capped buy orders (including an all-in spend cap), and canceling an order; it implements no withdrawal, transfer, arbitrary-spender approval, or send-funds operation. Keep the dashboard in Paper Mode unless live execution is explicitly intended.
# poly
