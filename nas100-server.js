/**
 * Multi-Asset Data Proxy Server
 * 
 * A stateless passthrough proxy that fetches NAS100 and Gold data from Dukascopy.
 * Supports path-based routing for different instruments.
 */

const express = require('express');
const cors = require('cors');
const { getRealTimeRates } = require('dukascopy-node');

const app = express();
const PORT = process.env.PORT || 3456;

app.use(cors());

// Request logging
app.use((req, res, next) => {
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] ${req.method} ${req.path}`);
    next();
});

// Timeframe mapping
const TIMEFRAME_MAP = {
    '1m': 'm1',
    '5m': 'm5',
    '15m': 'm15',
    '30m': 'm30',
    '1h': 'h1',
    '4h': 'h4',
    '1d': 'd1',
};

const TIMEFRAME_MS_MAP = {
    '1m': 60 * 1000,
    '5m': 5 * 60 * 1000,
    '15m': 15 * 60 * 1000,
    '30m': 30 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '4h': 4 * 60 * 60 * 1000,
    '1d': 24 * 60 * 60 * 1000,
};

// Instrument mapping
const INSTRUMENT_MAP = {
    'nas100': 'usatechidxusd',
    'gold': 'xauusd'
};

/**
 * Unified Handler for Candles
 */
async function handleCandles(req, res, instrumentKey) {
    try {
        const instrument = INSTRUMENT_MAP[instrumentKey] || 'usatechidxusd';
        const timeframe = req.query.timeframe || '1m';
        const limit = Math.min(parseInt(req.query.limit) || 30, 500);
        const mappedTimeframe = TIMEFRAME_MAP[timeframe] || 'm1';

        console.log(`[${instrumentKey.toUpperCase()}] Fetching ${limit} candles for ${timeframe}...`);

        const data = await getRealTimeRates({
            instrument: instrument,
            timeframe: mappedTimeframe,
            format: 'json',
            last: limit
        });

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
        console.error(`[${instrumentKey}] Error fetching candles:`, error.message);
        res.status(500).json({ error: error.message });
    }
}

/**
 * Unified Handler for Footprint
 */
async function handleFootprint(req, res, instrumentKey) {
    try {
        const instrument = INSTRUMENT_MAP[instrumentKey] || 'usatechidxusd';
        const timeframe = req.query.timeframe || '1m';
        const limit = Math.min(parseInt(req.query.limit) || 20, 100);
        const mappedTimeframe = TIMEFRAME_MAP[timeframe] || 'm1';
        const bucketMs = TIMEFRAME_MS_MAP[timeframe] || (60 * 1000);

        console.log(`[${instrumentKey.toUpperCase()}] Fetching ${limit} footprint candles for ${timeframe}...`);

        const candleData = await getRealTimeRates({
            instrument: instrument,
            timeframe: mappedTimeframe,
            format: 'json',
            last: limit
        });

        if (!candleData || candleData.length === 0) return res.json([]);

        const ticksPerCandle = (bucketMs / (60 * 1000)) * 300;
        const tickLimit = Math.min(limit * ticksPerCandle, 50000);

        const tickData = await getRealTimeRates({
            instrument: instrument,
            timeframe: 'tick',
            format: 'json',
            last: tickLimit
        });

        const footprintMap = new Map();
        candleData.forEach(c => {
            footprintMap.set(c.timestamp, { volumeProfile: {}, delta: 0 });
        });

        let prevTick = null;
        let momentum = 0;
        let velocityBuffer = [];

        for (const tick of tickData) {
            const candleBucket = Math.floor(tick.timestamp / bucketMs) * bucketMs;
            const footprint = footprintMap.get(candleBucket);
            if (!footprint) continue;

            const midPrice = (tick.bidPrice + tick.askPrice) / 2;
            const priceKey = midPrice.toFixed(1);

            if (!footprint.volumeProfile[priceKey]) {
                footprint.volumeProfile[priceKey] = { buy: 0, sell: 0 };
            }

            const level = footprint.volumeProfile[priceKey];

            if (prevTick) {
                const prevMid = (prevTick.bidPrice + prevTick.askPrice) / 2;
                const priceChange = midPrice - prevMid;
                const timeDelta = tick.timestamp - prevTick.timestamp;

                const velocity = timeDelta > 0 ? Math.abs(priceChange) / (timeDelta / 1000) : 0;
                velocityBuffer.push(velocity);
                if (velocityBuffer.length > 10) velocityBuffer.shift();
                const avgVelocity = velocityBuffer.reduce((a, b) => a + b, 0) / velocityBuffer.length;
                const velocityMult = velocity > avgVelocity * 1.5 ? 2.5 : (velocity > avgVelocity ? 1.5 : 1);

                if (priceChange > 0) momentum = Math.min(5, momentum > 0 ? momentum + 1 : 1);
                else if (priceChange < 0) momentum = Math.max(-5, momentum < 0 ? momentum - 1 : -1);
                const momentumMult = 1 + Math.abs(momentum) * 0.4;

                const bidLiquidity = tick.bidVolume || 1;
                const askLiquidity = tick.askVolume || 1;
                const liqRatio = bidLiquidity / (bidLiquidity + askLiquidity);

                if (priceChange > 0.05) {
                    const weight = Math.ceil(velocityMult * momentumMult * (1 + (1 - liqRatio) * 2));
                    level.buy += weight;
                    footprint.delta += weight;
                } else if (priceChange < -0.05) {
                    const weight = Math.ceil(velocityMult * momentumMult * (1 + liqRatio * 2));
                    level.sell += weight;
                    footprint.delta -= weight;
                }
            }
            prevTick = tick;
        }

        const candles = candleData.map(c => {
            const fp = footprintMap.get(c.timestamp) || { volumeProfile: {}, delta: 0 };
            return {
                time: c.timestamp,
                open: c.open,
                high: c.high,
                low: c.low,
                close: c.close,
                volume: c.volume || 0,
                volumeProfile: fp.volumeProfile,
                delta: Math.round(fp.delta),
            };
        });

        res.json(candles);
    } catch (error) {
        console.error(`[${instrumentKey}] Error fetching footprint:`, error.message);
        res.status(500).json({ error: error.message });
    }
}

/**
 * Unified Handler for Ticks
 */
async function handleTicks(req, res, instrumentKey) {
    try {
        const instrument = INSTRUMENT_MAP[instrumentKey] || 'usatechidxusd';
        const count = Math.min(parseInt(req.query.count) || 20, 100);

        const data = await getRealTimeRates({
            instrument: instrument,
            timeframe: 'tick',
            format: 'json',
            last: count
        });

        const ticks = data.map(t => ({
            timestamp: t.timestamp,
            bidPrice: t.bidPrice,
            askPrice: t.askPrice,
            bidVolume: t.bidVolume || 0,
            askVolume: t.askVolume || 0,
        }));

        res.json(ticks);
    } catch (error) {
        console.error(`[${instrumentKey}] Error fetching ticks:`, error.message);
        res.status(500).json({ error: error.message });
    }
}

// Routes for NAS100
app.get('/nas100/candles', (req, res) => handleCandles(req, res, 'nas100'));
app.get('/nas100/candles-footprint', (req, res) => handleFootprint(req, res, 'nas100'));
app.get('/nas100/ticks', (req, res) => handleTicks(req, res, 'nas100'));

// Routes for GOLD
app.get('/gold/candles', (req, res) => handleCandles(req, res, 'gold'));
app.get('/gold/candles-footprint', (req, res) => handleFootprint(req, res, 'gold'));
app.get('/gold/ticks', (req, res) => handleTicks(req, res, 'gold'));

// Legacy routes (default to NAS100)
app.get('/candles', (req, res) => handleCandles(req, res, 'nas100'));
app.get('/candles-footprint', (req, res) => handleFootprint(req, res, 'nas100'));
app.get('/ticks', (req, res) => handleTicks(req, res, 'nas100'));

app.listen(PORT, () => {
    console.log(`\n========================================`);
    console.log(`  Multi-Asset Data Proxy - Online`);
    console.log(`========================================`);
    console.log(`  Port: ${PORT}`);
    console.log(`  Instruments: ${Object.keys(INSTRUMENT_MAP).join(', ')}`);
    console.log(`========================================\n`);
});
