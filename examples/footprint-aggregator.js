const { getRealTimeRates } = require('../dist');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../data');
const STORAGE_FILE = path.join(DATA_DIR, 'footprints.jsonl');

/**
 * FOOTPRINT AGGREGATOR (LIVE DASHBOARD)
 * Groups ticks into price buckets per time interval (e.g., 1 minute).
 * Updates the console in real-time to show the candle forming.
 */

async function runFootprint() {
    const INTERVAL_MS = 60 * 1000; // 1 Minute Footprint
    const INSTRUMENT = 'usatechidxusd';
    const MAX_HISTORY = 2000;

    // Ensure data directory exists
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

    let processedTicks = new Set();
    let currentFootprint = {};
    let closedFootprints = [];
    let currentIntervalStart = Math.floor(Date.now() / INTERVAL_MS) * INTERVAL_MS;
    let lastTickData = null;

    while (true) {
        const startTs = Date.now();
        try {
            const data = await getRealTimeRates({
                instrument: INSTRUMENT,
                timeframe: 'tick',
                format: 'json',
                last: 40 // Larger buffer for safety
            });

            const now = Date.now();
            const intervalStart = Math.floor(now / INTERVAL_MS) * INTERVAL_MS;

            // Handle candle close
            if (intervalStart > currentIntervalStart) {
                saveToDisk(currentIntervalStart, currentFootprint);
                closedFootprints.push({ timestamp: currentIntervalStart, data: currentFootprint });
                if (closedFootprints.length > 5) closedFootprints.shift();

                currentFootprint = {};
                currentIntervalStart = intervalStart;
            }

            if (data && data.length > 0) {
                for (const tick of data) {
                    const tickKey = `${tick.timestamp}_${tick.bidPrice}_${tick.askPrice}_${tick.bidVolume}_${tick.askVolume}`;

                    if (!processedTicks.has(tickKey)) {
                        processedTicks.add(tickKey);

                        if (processedTicks.size > MAX_HISTORY) {
                            const keys = processedTicks.values();
                            processedTicks.delete(keys.next().value);
                        }

                        if (lastTickData) {
                            // Aggregate Buy Hits (Ask) and Sell Hits (Bid)
                            if (tick.askPrice !== lastTickData.askPrice || tick.askVolume !== lastTickData.askVolume) {
                                const roundedPrice = Math.round(tick.askPrice * 10) / 10;
                                ensurePriceBucket(currentFootprint, roundedPrice);
                                currentFootprint[roundedPrice].buyHits++;
                            }

                            if (tick.bidPrice !== lastTickData.bidPrice || tick.bidVolume !== lastTickData.bidVolume) {
                                const roundedPrice = Math.round(tick.bidPrice * 10) / 10;
                                ensurePriceBucket(currentFootprint, roundedPrice);
                                currentFootprint[roundedPrice].sellHits++;
                            }
                        }
                        lastTickData = tick;
                    }
                }
            }

            // Live Update the console
            renderDashboard(currentIntervalStart, currentFootprint, closedFootprints);

        } catch (error) {
            console.error('Error:', error.message);
        }

        const wait = Math.max(0, 100 - (Date.now() - startTs));
        await new Promise(r => setTimeout(r, wait));
    }
}

function saveToDisk(timestamp, data) {
    const entry = {
        timestamp,
        time: new Date(timestamp).toISOString(),
        footprint: data
    };
    fs.appendFileSync(STORAGE_FILE, JSON.stringify(entry) + '\n');
}

function ensurePriceBucket(footprint, price) {
    if (!footprint[price]) {
        footprint[price] = { buyHits: 0, sellHits: 0 };
    }
}

function renderDashboard(intervalStart, currentFootprint, closedFootprints) {
    // Clear console for "live" effect
    process.stdout.write('\x1Bc');

    const time = new Date(intervalStart).toLocaleTimeString();
    const elapsed = Math.floor((Date.now() - intervalStart) / 1000);

    console.log(`--- NAS100 REAL-TIME FOOTPRINT (STORAGE ACTIVE) ---`);
    console.log(`Current Candle: [${time}] (${elapsed}s elapsed)`);
    console.log('Price      |  Sells  x  Buys   | Delta');
    console.log('-----------|-------------------|-------');

    const prices = Object.keys(currentFootprint).sort((a, b) => b - a);

    if (prices.length === 0) {
        console.log('\n... waiting for ticks ...\n');
    } else {
        prices.forEach(p => {
            const { buyHits, sellHits } = currentFootprint[p];
            const delta = buyHits - sellHits;
            const deltaStr = delta > 0 ? `+${delta}` : (delta < 0 ? `${delta}` : '0');

            console.log(
                `${parseFloat(p).toFixed(2).padEnd(10)} | ` +
                `${String(sellHits).padStart(7)}  x  ${String(buyHits).padEnd(7)} | ` +
                `${deltaStr.padStart(5)}`
            );
        });
    }

    if (closedFootprints.length > 0) {
        const last = closedFootprints[closedFootprints.length - 1];
        console.log(`\nPREVIOUS CANDLE [${new Date(last.timestamp).toLocaleTimeString()}] COMPLETED.`);
    }
}

runFootprint();
