
export type Result = MovieResult | NoResult

interface MovieResult {
	status: 'success'
	title: string
	url: string
	img: string
	posterLookup?: string
	minutes?: number
}

interface NoResult {
	status: NoResultReason
	retryAfter?: number
	title: undefined
	url: undefined
	img: undefined
}

export enum NoResultReason {
	NO_INTERSECTION,
	ALL_IGNORED,
	TIMED_OUT,
	UNKNOWN,
	UNAVAILABLE,
	ACCESS_DENIED,
	RATE_LIMITED,
	SEARCH_LIMIT,
	CONFLICTING_FILTERS,
	BUSY,
}

export function isNoResult(result: Result): result is NoResult {
	return (result.status != 'success')
}
