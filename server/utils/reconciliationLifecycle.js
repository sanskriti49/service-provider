function createReconciliationRunner({
	reconcile,
	intervalMs = 30000,
	onError = () => console.error(JSON.stringify({ event: "booking_reconciliation_failed" })),
}) {
	let stopped = false;
	let timer = null;
	let activeRun = null;

	function runNow() {
		if (stopped || activeRun) return activeRun;
		const run = (async () => {
			try {
				return await reconcile({ shouldStop: () => stopped });
			} catch (err) {
				onError(err);
				return { failed: true };
			}
		})().finally(() => {
			if (activeRun === run) activeRun = null;
		});
		activeRun = run;
		return run;
	}

	function start() {
		if (stopped || timer) return;
		timer = setInterval(() => {
			runNow();
		}, intervalMs);
		timer.unref();
	}

	async function stopAndDrain(timeoutMs = 5000) {
		stopped = true;
		if (timer) {
			clearInterval(timer);
			timer = null;
		}
		if (!activeRun) return { drained: true };
		let timeoutHandle;
		const timeout = new Promise((resolve) => {
			timeoutHandle = setTimeout(() => resolve({ drained: false }), timeoutMs);
		});
		const result = await Promise.race([
			activeRun.then(() => ({ drained: true })),
			timeout,
		]);
		clearTimeout(timeoutHandle);
		return result;
	}

	return {
		start,
		runNow,
		stopAndDrain,
		isStopped: () => stopped,
		isRunning: () => Boolean(activeRun),
	};
}

module.exports = { createReconciliationRunner };
