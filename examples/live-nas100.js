const { getRealTimeRates } = require('../dist');

async function showLiveNas100() {
  console.log('--- Superior NAS100 (USA 100) Tick Data Feed ---');
  console.log('Capturing EVERY Buy and Sell tick using buffered polling');
  console.log('Press Ctrl+C to stop.\n');

  let processedTickTimestamps = new Set();
  let lastTickData = null;
  let cumulativeBuyDelta = 0;
  let cumulativeSellDelta = 0;

  // Keep the set size manageable
  const MAX_HISTORY = 1000;

  while (true) {
    const startTs = Date.now();
    try {
      // Fetch a buffer of 20 ticks to ensure no data is missed between polls
      const data = await getRealTimeRates({
        instrument: 'usatechidxusd',
        timeframe: 'tick',
        format: 'json',
        last: 20
      });

      if (data && data.length > 0) {
        // Ducascopy returns ticks oldest to newest with 'N' direction logic in the library
        for (const tick of data) {
          // Unique key for a tick: timestamp + prices + volumes
          const tickKey = `${tick.timestamp}_${tick.bidPrice}_${tick.askPrice}_${tick.bidVolume}_${tick.askVolume}`;

          if (!processedTickTimestamps.has(tickKey)) {
            processedTickTimestamps.add(tickKey);

            // Limit history size to prevent memory leaks
            if (processedTickTimestamps.size > MAX_HISTORY) {
              const firstKey = processedTickTimestamps.values().next().value;
              processedTickTimestamps.delete(firstKey);
            }

            const time = new Date(tick.timestamp).toLocaleTimeString();

            if (lastTickData) {
              // DETECT CHANGES (BUY = ASK side, SELL = BID side)
              const askChanged = tick.askPrice !== lastTickData.askPrice || tick.askVolume !== lastTickData.askVolume;
              const bidChanged = tick.bidPrice !== lastTickData.bidPrice || tick.bidVolume !== lastTickData.bidVolume;

              if (askChanged) {
                const dir = tick.askPrice > lastTickData.askPrice ? '↑' : (tick.askPrice < lastTickData.askPrice ? '↓' : '=');
                if (tick.askPrice > lastTickData.askPrice) cumulativeBuyDelta++;

                console.log(
                  `[${time}] BUY TICK     | Price: ${tick.askPrice.toFixed(2)} ${dir} | ` +
                  `Vol: ${String(tick.askVolume || 0).padStart(4)} | ` +
                  `BuyCum: ${cumulativeBuyDelta}`
                );
              }

              if (bidChanged) {
                const dir = tick.bidPrice > lastTickData.bidPrice ? '↑' : (tick.bidPrice < lastTickData.bidPrice ? '↓' : '=');
                if (tick.bidPrice < lastTickData.bidPrice) cumulativeSellDelta++;

                console.log(
                  `[${time}] SELL TICK    | Price: ${tick.bidPrice.toFixed(2)} ${dir} | ` +
                  `Vol: ${String(tick.bidVolume || 0).padStart(4)} | ` +
                  `SellCum: ${cumulativeSellDelta}`
                );
              }
            } else {
              // Initial tick in the sequence
              console.log(`[${time}] INITIAL TICK | Bid: ${tick.bidPrice.toFixed(2)} | Ask: ${tick.askPrice.toFixed(2)}`);
            }

            lastTickData = tick;
          }
        }
      }
    } catch (error) {
      console.error('Error fetching data:', error.message);
    }

    const totalLoopDuration = Date.now() - startTs;
    const waitTime = Math.max(0, 10 - totalLoopDuration); // Frequency for polling
    await new Promise(resolve => setTimeout(resolve, waitTime));
  }
}

showLiveNas100();
