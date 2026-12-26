// Runs in a worker because browsers throttle page timers in background tabs.
setInterval(() => postMessage(0), 250);
