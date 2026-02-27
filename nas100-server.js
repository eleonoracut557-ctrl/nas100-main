/**
 * Multi-Data Proxy Server - Production Ready
 * 
 * A stateless passthrough proxy that fetches financial data from Dukascopy.
 * Supports: NAS100 (default), GOLD (XAU/USD), SILVER (XAG/USD).
 * 
 * NO DATA IS STORED OR CACHED - each request fetches fresh data.
 */

const express = require('express');
const cors = require('cors');
const { getRealTimeRates } = require('dukascopy-node');

const app = express();
const PORT = process.env.PORT || 3456;

// ── Memory & stability safeguards ──────────────────────────────────────────
const MAX_TICK_LIMIT = 15000;
const MAX_FOOTPRINT_CANDLES = 50;
const MAX_CANDLE_LIMIT = 300;
const REQUEST_TIMEOUT_MS = 30000;

let activeRequests = 0;
const MAX_CONCURRENT = 4;

function logMemory(label) {
    const mem = process.memoryUsage();
    console.log(`[MEM:${label}] RSS=${(mem.rss / 1024 / 1024).toFixed(1)}MB | Heap=${(mem.heapUsed / 1024 / 1024).toFixed(1)}/${(mem.heapTotal / 1024 / 1024).toFixed(1)}MB`);
}

// ── Instrument Mapping ─────────────────────────────────────────────────────
const INSTRUMENT_MAP = {
    'nas100': 'usatechidxusd',
    'nas': 'usatechidxusd',
    'gold': 'xauusd',
    'xau': 'xauusd',
    'silver': 'xagusd',
    'xag': 'xagusd'
};

const PRECISION_MAP = {
    'usatechidxusd': 1,
    'xauusd': 1,
    'xagusd': 3
};

const DEFAULT_INSTRUMENT = 'usatechidxusd';

function getInstrument(req) {
    // Check path parameter first, then query parameter
    const requested = (req.params.asset || req.query.instrument || 'nas100').toLowerCase();
    return INSTRUMENT_MAP[requested] || DEFAULT_INSTRUMENT;
}

// ── Standard Setup ─────────────────────────────────────────────────────────
const DEFAULT_ORIGINS = ['https://liquidvol.com', 'https://www.liquidvol.com'];
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
    ? [...DEFAULT_ORIGINS, ...process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())]
    : null;

app.use(cors({
    origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (ALLOWED_ORIGINS) {
            if (ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes('*')) {
                return callback(null, true);
            }
            return callback(new Error('Not allowed by CORS'));
        }
        return callback(null, true);
    },
    credentials: true
}));

app.use((req, res, next) => {
    const timestamp = new Date().toISOString();
    const inst = req.params.asset || req.query.instrument || 'default';
    console.log(`[${timestamp}] ${req.method} ${req.path} - Requested: ${inst} - Origin: ${req.headers.origin || 'none'}`);
    next();
});

// ── Concurrency gate middleware ────────────────────────────────────────────
app.use((req, res, next) => {
    // Check if it's a data endpoint
    const isDataEndpoint = req.path.includes('/candles') || req.path.includes('/ticks');

    if (isDataEndpoint) {
        if (activeRequests >= MAX_CONCURRENT) {
            return res.status(503).json({ error: 'Server busy – try again in a few seconds' });
        }
        activeRequests++;
        res.on('finish', () => { activeRequests--; });
    }
    next();
});

// Timeframe mapping
const TIMEFRAME_MAP = {
    '1m': 'm1', '5m': 'm5', '15m': 'm15', '30m': 'm30', '1h': 'h1', '4h': 'h4', '1d': 'd1',
};

const TIMEFRAME_MS_MAP = {
    '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '4h': 14400000, '1d': 86400000,
};

function fetchWithTimeout(fetchFn, timeoutMs = REQUEST_TIMEOUT_MS) {
    return Promise.race([
        fetchFn(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Request timed out')), timeoutMs))
    ]);
}

/**
 * Common handler for candles
 */
const handleCandles = async (req, res) => {
    try {
        const instrument = getInstrument(req);
        const timeframe = req.query.timeframe || '1m';
        const limit = Math.min(parseInt(req.query.limit) || 30, MAX_CANDLE_LIMIT);
        const mappedTimeframe = TIMEFRAME_MAP[timeframe] || 'm1';

        console.log(`[PROXY] Fetching ${limit} candles for ${instrument} (${timeframe})...`);

        const data = await fetchWithTimeout(() =>
            getRealTimeRates({
                instrument: instrument,
                timeframe: mappedTimeframe,
                format: 'json',
                last: limit
            })
        );

        const candles = data.map(c => ({
            time: c.timestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume || 0,
        }));

        res.json(candles);
    } catch (error) {
        console.error('[PROXY] Error:', error.message);
        res.status(500).json({ error: error.message });
    }
};

/**
 * Common handler for footprint
 */
const handleFootprint = async (req, res) => {
    try {
        const instrument = getInstrument(req);
        const timeframe = req.query.timeframe || '1m';
        const limit = Math.min(parseInt(req.query.limit) || 20, MAX_FOOTPRINT_CANDLES);
        const mappedTimeframe = TIMEFRAME_MAP[timeframe] || 'm1';
        const bucketMs = TIMEFRAME_MS_MAP[timeframe] || 60000;
        const precision = PRECISION_MAP[instrument] || 1;

        console.log(`[PROXY] Fetching footprint for ${instrument} (${limit} candles)...`);

        const candleData = await fetchWithTimeout(() =>
            getRealTimeRates({
                instrument: instrument,
                timeframe: mappedTimeframe,
                format: 'json',
                last: limit
            })
        );

        if (!candleData || candleData.length === 0) return res.json([]);

        const ticksPerCandle = (bucketMs / 60000) * 300;
        const tickLimit = Math.min(limit * ticksPerCandle, MAX_TICK_LIMIT);

        const tickData = await fetchWithTimeout(() =>
            getRealTimeRates({
                instrument: instrument,
                timeframe: 'tick',
                format: 'json',
                last: tickLimit
            })
        );

        const footprintMap = new Map();
        candleData.forEach(c => {
            footprintMap.set(c.timestamp, { volumeProfile: {}, delta: 0 });
        });

        let prevTick = null;

        for (const tick of tickData) {
            const candleBucket = Math.floor(tick.timestamp / bucketMs) * bucketMs;
            const footprint = footprintMap.get(candleBucket);
            if (!footprint) continue;

            const midPrice = (tick.bidPrice + tick.askPrice) / 2;
            const priceKey = midPrice.toFixed(precision);

            if (!footprint.volumeProfile[priceKey]) {
                footprint.volumeProfile[priceKey] = { buy: 0, sell: 0 };
            }

            const level = footprint.volumeProfile[priceKey];
            const bidLiq = tick.bidVolume || 1;
            const askLiq = tick.askVolume || 1;
            const totalLiq = bidLiq + askLiq;
            const liqRatio = bidLiq / totalLiq;

            if (prevTick) {
                const prevMid = (prevTick.bidPrice + prevTick.askPrice) / 2;
                const priceChange = midPrice - prevMid;

                if (priceChange > 0.0001) {
                    level.buy += Math.ceil((1 - liqRatio) * 5);
                    footprint.delta += 1;
                } else if (priceChange < -0.0001) {
                    level.sell += Math.ceil(liqRatio * 5);
                    footprint.delta -= 1;
                }
            }
            prevTick = tick;
        }

        const response = candleData.map(c => {
            const fp = footprintMap.get(c.timestamp) || { volumeProfile: {}, delta: 0 };
            return {
                time: c.timestamp,
                open: c.open,
                high: c.high,
                low: c.low,
                close: c.close,
                volume: c.volume || 0,
                volumeProfile: fp.volumeProfile,
                delta: Math.round(fp.delta)
            };
        });

        res.json(response);
    } catch (error) {
        console.error('[PROXY-FP] Error:', error.message);
        res.status(500).json({ error: error.message });
    }
};

/**
 * Common handler for ticks
 */
const handleTicks = async (req, res) => {
    try {
        const instrument = getInstrument(req);
        const count = Math.min(parseInt(req.query.count) || 20, 100);

        const data = await fetchWithTimeout(() =>
            getRealTimeRates({
                instrument: instrument,
                timeframe: 'tick',
                format: 'json',
                last: count
            })
        );

        res.json(data.map(t => ({
            timestamp: t.timestamp,
            bidPrice: t.bidPrice,
            askPrice: t.askPrice,
            bidVolume: t.bidVolume || 0,
            askVolume: t.askVolume || 0,
        })));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Endpoints (Slash-based routing)
app.get('/candles', handleCandles);
app.get('/:asset/candles', handleCandles);

app.get('/candles-footprint', handleFootprint);
app.get('/:asset/candles-footprint', handleFootprint);

app.get('/ticks', handleTicks);
app.get('/:asset/ticks', handleTicks);

app.get('/health', (req, res) => {
    const mem = process.memoryUsage();
    res.json({
        status: 'ok',
        uptime: Math.round(process.uptime()),
        memory: `${(mem.rss / 1024 / 1024).toFixed(1)}MB`,
        activeRequests,
        supported: Object.keys(INSTRUMENT_MAP)
    });
});

app.listen(PORT, () => {
    console.log(`\n========================================`);
    console.log(`  Combined Data Proxy - Port ${PORT}`);
    console.log(`========================================`);
    console.log(`  Supported: NAS100, GOLD (xau), SILVER (xag)`);
    console.log(`  Path Routing Example: /gold/candles`);
    console.log(`========================================\n`);
});
