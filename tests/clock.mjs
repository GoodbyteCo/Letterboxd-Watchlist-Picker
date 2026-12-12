// Give each test a fresh request budget and let any previous cooldown expire.
// Advance the clock explicitly for searches that span multiple batches.
let start = Date.now()
export function freshBudget(t) {
	start += 120_000
	t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: start})
}
