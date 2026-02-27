# Multi-Asset Data Proxy Server

This server allows you to fetch data for **NAS100 (NASDAQ)**, **GOLD (XAU/USD)**, and **SILVER (XAG/USD)** from a single deployment.

## 🚀 How to use URLs

You can access different assets using a simple folder structure in the URL:

| Asset | Candles URL | Footprint URL |
| :--- | :--- | :--- |
| **NASDAQ** | `/nas100/candles` | `/nas100/candles-footprint` |
| **GOLD** | `/gold/candles` | `/gold/candles-footprint` |
| **SILVER** | `/silver/candles` | `/silver/candles-footprint` |

*(Note: The old `/candles` URLs still work and default to NAS100)*

## 🛠️ Stability Features (Preventing Crashes)

This version is optimized for hosting on **Railway** or **Render**:
1. **Memory Capping**: Uses `--max-old-space-size=256` to prevent Out-Of-Memory (134) errors.
2. **Tick Limits**: Limits tick fetching to 15,000 per request.
3. **Concurrency Gate**: Only allows 4 heavy requests at a time (others get a "Busy" message).
4. **Timeouts**: Requests to Dukascopy that take longer than 30s are cancelled.

## 📦 Deployment

1. **GitHub**: Push to your repository.
2. **Deploy**: Connect the repo to Railway/Render.
3. **Start Command**: `node --max-old-space-size=256 nas100-server.js`
4. **Environment**: Ensure `PORT` is set (usually 3456 or 8080).
