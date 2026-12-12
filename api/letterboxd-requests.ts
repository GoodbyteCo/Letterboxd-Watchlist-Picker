import {NoResultReason} from './result.ts'

export class SearchError extends Error {
	constructor(readonly reason: NoResultReason, readonly retryAfter?: number) {
		super(NoResultReason[reason])
	}
}

const headers = {
	'User-Agent': 'WatchlistPicker (+https://watchlistpicker.com)',
	'Accept': 'text/html',
}

// One bucket per warm server instance, shared by every search and poster lookup.
// A cold two-list search can read both first pages and two random pages at once.
const capacity = 4
const refillMs = 250
const maxWaiting = 8
let tokens = capacity
let lastRefill = 0
let active = 0
let pausedUntil = 0
let timer: ReturnType<typeof setTimeout> | undefined
const waiting = new Set<(error?: SearchError) => void>()

function drain() {
	clearTimeout(timer)
	const now = Date.now()
	if (now < pausedUntil) {
		const retryAfter = Math.ceil((pausedUntil - now) / 1000)
		for (const finish of waiting) {
			finish(new SearchError(NoResultReason.RATE_LIMITED, retryAfter))
		}
		return
	}

	tokens = Math.min(capacity, tokens + Math.max(0, now - lastRefill) / refillMs)
	lastRefill = now
	for (const finish of waiting) {
		if (active >= capacity) {
			return
		}
		if (tokens < 1) {
			timer = setTimeout(drain, Math.ceil((1 - tokens) * refillMs))
			return
		}
		tokens--
		active++
		finish()
	}
}

function acquire(signal: AbortSignal) {
	signal.throwIfAborted()
	if (waiting.size >= maxWaiting) {
		throw new SearchError(NoResultReason.BUSY)
	}

	// Set preserves arrival order and lets a deadline remove its own waiter.
	return new Promise<void>((resolve, reject) => {
		function abort() {
			waiting.delete(finish)
			reject(signal.reason)
		}
		function finish(error?: SearchError) {
			waiting.delete(finish)
			signal.removeEventListener('abort', abort)
			if (error) {
				reject(error)
			}
			else {
				resolve()
			}
		}
		signal.addEventListener('abort', abort, {once: true})
		waiting.add(finish)
		drain()
	})
}

function pause(retryAfter: string | null) {
	const now = Date.now()
	const until = retryAfter && /^\d+$/.test(retryAfter)
		? now + Number(retryAfter) * 1000
		: Date.parse(retryAfter ?? '')
	// Don't retry the failed request. Other in-flight responses can extend the pause.
	pausedUntil = Math.max(pausedUntil, Number.isSafeInteger(until) && until > now ? until : now + 60_000)
	return Math.ceil((pausedUntil - now) / 1000)
}

export async function readHtml(url: URL | string, signal: AbortSignal, redirect: RequestRedirect = 'follow') {
	await acquire(signal)
	try {
		signal.throwIfAborted()
		// A different response may have started a pause after we got a slot.
		const remaining = pausedUntil - Date.now()
		if (remaining > 0) {
			throw new SearchError(NoResultReason.RATE_LIMITED, Math.ceil(remaining / 1000))
		}
		const response = await fetch(url, {signal, headers, redirect})
		if (response.ok) {
			// Hold the slot until the body finishes streaming.
			return await response.text()
		}

		const retryAfter = response.headers.get('retry-after')
		void response.body?.cancel().catch(() => {})
		// Record only diagnostic headers. Never log cookies or the response body.
		console.error('Letterboxd request failed', {
			status: response.status,
			server: response.headers.get('server'),
			mitigation: response.headers.get('cf-mitigated'),
			ray: response.headers.get('cf-ray'),
			retryAfter,
		})
		if (response.status === 429 || (response.status === 503 && retryAfter)) {
			throw new SearchError(NoResultReason.RATE_LIMITED, pause(retryAfter))
		}
		switch (response.status) {
			case 403: throw new SearchError(NoResultReason.ACCESS_DENIED)
			case 404: throw new SearchError(NoResultReason.UNKNOWN)
			default: throw new SearchError(NoResultReason.UNAVAILABLE)
		}
	}
	finally {
		active--
		drain()
	}
}
