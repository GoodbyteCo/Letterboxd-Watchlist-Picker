import type {Query} from './query'
import {NoResultReason, type Result} from './result.ts'
import {MovieType} from './movie-types.ts'
import {filmDetails} from './film-details.ts'
import * as cheerio from 'cheerio/slim'

export async function fetchFilm(query: Query): Promise<Result> {
	const base = 'https://watchlistpicker.com/api'
	const userParam = `?users=${query.lists.join('&users=')}`
	const intersectParam = (query.intersect) ? '&intersect=true' : ''
	const ignoreParam = (query.ignore.length > 0)
		? `&ignore=${query.ignore.join(',')}`
		: ''

	const apiUrl = `${base}${userParam}${intersectParam}${ignoreParam}`
	return fetch(apiUrl)
		.then(res => res.json())
		.then(result => ({
			status: 'success',
			title: result['film_name'],
			url: result['slug'],
			img: result['image_url'],
		}))
}

const origin = 'https://letterboxd.com'
const headers = {
	'User-Agent': 'WatchlistPicker (+https://watchlistpicker.com)',
	'Accept': 'text/html',
}

interface Film {
	title: string
	slug: string
	id?: string
}

// Bound work per search, even for a large list or a rare length filter.
const maxPages = 96
const maxDetails = 32
const concurrency = 4

class SearchError extends Error {
	constructor(readonly reason: NoResultReason) {
		super(NoResultReason[reason])
	}
}

export async function findFilm(query: Query): Promise<Result> {
	const {lists, ignore = [], intersect = false} = query
	if (!Array.isArray(lists) || !lists.length || !Array.isArray(ignore)) {
		return buildError(NoResultReason.UNKNOWN)
	}
	const urls = new Set<string>()
	for (const list of lists) {
		const url = typeof list === 'string' && listUrl(list)
		if (!url) {
			return buildError(NoResultReason.UNKNOWN)
		}
		urls.add(url.href)
	}
	if (urls.size > maxPages) {
		return buildError(NoResultReason.SEARCH_LIMIT)
	}

	const skipShorts = ignore.includes(MovieType.shorts)
	const skipFeatures = ignore.includes(MovieType.feature)
	const releasedOnly = ignore.includes(MovieType.unreleased)
	if (skipShorts && skipFeatures) {
		return buildError(NoResultReason.CONFLICTING_FILTERS)
	}

	const deadline = AbortSignal.timeout(16_000)
	const controller = new AbortController()
	const signal = AbortSignal.any([deadline, controller.signal])
	const today = new Date()
	const year = today.getUTCFullYear()
	let checked = 0
	let foundCandidate = false

	async function matches(film: Film) {
		const filmYear = Number(film.title.match(/\((\d{4})\)$/)?.[1])
		if (releasedOnly && (!filmYear || filmYear > year)) {
			return
		}
		const checkDate = releasedOnly && filmYear === year
		if (!checkDate && !skipShorts && !skipFeatures) {
			return toResult(film)
		}

		checked++
		if (checked > maxDetails) {
			throw new SearchError(NoResultReason.SEARCH_LIMIT)
		}
		const page = await fetchPage(new URL(`/film/${film.slug}/`, origin), signal)
		const {minutes, released, poster} = filmDetails(page, film.slug, today)
		if (checkDate && !released) {
			return
		}
		if (skipShorts && !(minutes >= 60)) {
			return
		}
		if (skipFeatures && !(minutes > 0 && minutes < 60)) {
			return
		}
		return toResult(film, poster)
	}

	try {
		for await (const candidates of candidatePages([...urls], intersect, signal)) {
			foundCandidate = true
			// Shorts can be sparse. Check a few in parallel, preserving the random
			// order rather than picking whichever response is fastest.
			const width = skipFeatures ? concurrency : 1
			while (candidates.length) {
				const batch = []
				while (candidates.length && batch.length < width) {
					const index = Math.floor(Math.random() * candidates.length)
					batch.push(candidates.splice(index, 1)[0])
				}
				const results = await Promise.allSettled(batch.map(matches))
				for (const result of results) {
					if (result.status === 'fulfilled' && result.value) {
						return result.value
					}
				}
				// A failed lookup doesn't invalidate another confirmed match in the batch.
				const failure = results.find(result => result.status === 'rejected')
				if (failure) {
					throw failure.reason
				}
			}
		}
		if (foundCandidate) {
			return buildError(NoResultReason.ALL_IGNORED)
		}
		return buildError(intersect && urls.size > 1 ? NoResultReason.NO_INTERSECTION : NoResultReason.UNKNOWN)
	}
	catch (error) {
		if (error instanceof SearchError) {
			return buildError(error.reason)
		}
		return buildError(deadline.aborted ? NoResultReason.TIMED_OUT : NoResultReason.UNAVAILABLE)
	}
	finally {
		controller.abort()
	}
}

interface Source {
	url: string
	seen: Set<string>
	first?: Film[]
	start: number
	pages: number
}

type ReadPage = (url: string) => Promise<cheerio.CheerioAPI>

// Keep only page counts and weights on a warm server. Always fetch the films
// from Letterboxd, even when someone repeats the same search immediately.
const pagination = new Map<string, {weight: number, expires: number}>()
const maxHints = 256
const hintLifetime = 60_000

async function startSource(source: Source, read: ReadPage) {
	const {url} = source
	const hint = pagination.get(url)
	const start = hint && hint.expires > Date.now() ? pickPage(hint.weight) : undefined
	if (hint && start && start > 1) {
		// A list may have shrunk or grown. Fall back to page one when the
		// hinted page no longer exists or reports different pagination.
		const selected = await read(`${url}page/${start}/`).catch(error => {
			if (!(error instanceof SearchError && error.reason === NoResultReason.UNKNOWN)) {
				throw error
			}
		})
		if (selected && pageCount(selected) === Math.ceil(hint.weight)) {
			source.start = start
			source.pages = Math.ceil(hint.weight)
			return extractFilms(selected)
		}
	}

	const first = await read(url)
	source.first = extractFilms(first)
	source.pages = pageCount(first)
	pagination.delete(url)
	if (source.pages === 1) {
		return source.first
	}

	const weight = pageWeight(first, source.pages)
	if (weight) {
		if (pagination.size >= maxHints) {
			pagination.delete(pagination.keys().next().value!)
		}
		pagination.set(url, {weight, expires: Date.now() + hintLifetime})
	}
	source.start = start === 1 ? 1 : pickPage(weight ?? source.pages)
	if (source.start === 1) {
		return source.first
	}
	return extractFilms(await read(`${url}page/${source.start}/`))
}

async function readSource(source: Source, round: number, read: ReadPage) {
	if (round === 0) {
		return startSource(source, read)
	}
	const page = (source.start - 1 + round) % source.pages + 1
	if (page === 1 && source.first) {
		return source.first
	}
	return extractFilms(await read(page === 1 ? source.url : `${source.url}page/${page}/`))
}

async function readRound(sources: Source[], round: number, read: ReadPage) {
	const pages = []
	for (let i = 0; i < sources.length; i += concurrency) {
		const batch = sources.slice(i, i + concurrency)
		const results = await Promise.allSettled(batch.map(source => readSource(source, round, read)))
		for (const [index, result] of results.entries()) {
			if (result.status === 'rejected') {
				throw result.reason
			}
			pages.push({source: batch[index], films: result.value})
		}
	}
	return pages
}

/**
 * Yields batches of films from the union or intersection of the lists.
 * Each list starts at a random page and wraps around, counting each film once.
 *
 * The async generator pauses at each `yield` while `findFilm` applies its filters.
 * If the whole batch fails, `for await...of` resumes the search with the page
 * positions and film counts intact. Once `findFilm` returns a match, the loop
 * closes the generator so we can skip fetching the remaining pages.
 */
async function* candidatePages(urls: string[], intersect: boolean, signal: AbortSignal) {
	let pagesRead = 0
	let tried = 0
	const counts = new Map<string, number>()
	const required = intersect ? urls.length : 1
	const sources: Source[] = urls.map(url => ({url, seen: new Set(), start: 1, pages: 1}))

	async function read(url: string) {
		pagesRead++
		if (pagesRead > maxPages) {
			throw new SearchError(NoResultReason.SEARCH_LIMIT)
		}
		return fetchPage(new URL(url), signal)
	}

	let round = 0
	while (true) {
		const active = sources.filter(source => round < source.pages)
		if (!active.length) {
			return
		}

		// Start conservatively. After three misses, use spare slots for later
		// rounds. Evaluate them in order so extra pages can't change a pick.
		const width = required > 1 && round >= 3 ? Math.max(1, Math.floor(concurrency / active.length)) : 1
		const rounds = Array.from({length: width}, (_, offset) => {
			const step = round + offset
			return readRound(active.filter(source => step < source.pages), step, read)
		})
		for (const result of await Promise.allSettled(rounds)) {
			if (result.status === 'rejected') {
				throw result.reason
			}
			if (!result.value.length) {
				return
			}
			const candidates: Film[] = []
			for (const {source, films} of result.value) {
				for (const film of films) {
					if (source.seen.has(film.slug)) {
						continue
					}
					source.seen.add(film.slug)
					const count = (counts.get(film.slug) ?? 0) + 1
					counts.set(film.slug, count)
					if (count === required) {
						candidates.push(film)
					}
				}
			}
			round++
			tried += candidates.length
			if (candidates.length) {
				yield candidates
			}
			// Once every film in a complete source has been tried, other pages
			// cannot contribute another match. This includes empty watchlists.
			if (intersect && sources.some(source => source.pages <= round && source.seen.size === tried)) {
				return
			}
		}
	}
}

async function fetchPage(url: URL, signal: AbortSignal): Promise<cheerio.CheerioAPI> {
	const response = await fetch(url, {signal, headers})
	if (response.ok) {
		return cheerio.load(await response.text())
	}

	// Record only diagnostic headers. Never log cookies or the response body.
	console.error('Letterboxd request failed', {
		status: response.status,
		server: response.headers.get('server'),
		mitigation: response.headers.get('cf-mitigated'),
		ray: response.headers.get('cf-ray'),
		retryAfter: response.headers.get('retry-after'),
	})
	switch (response.status) {
		case 403: throw new SearchError(NoResultReason.ACCESS_DENIED)
		case 404: throw new SearchError(NoResultReason.UNKNOWN)
		case 429: throw new SearchError(NoResultReason.RATE_LIMITED)
		default: throw new SearchError(NoResultReason.UNAVAILABLE)
	}
}

// Use ordinary list pages. Letterboxd excludes sorted /by/ paths in robots.txt.
// Weight the last page by its actual size when the total is available.
function pageCount($: cheerio.CheerioAPI): number {
	const last = Number($('.paginate-page').last().text().trim())
	return Number.isSafeInteger(last) && last > 1 ? last : 1
}

function pageWeight($: cheerio.CheerioAPI, last: number): number | undefined {
	const size = $(containersSelector).find('li').length
	const description = $('meta[name="description"]').attr('content')
	const total = Number($('.js-watchlist-content').attr('data-num-entries')
		?? description?.match(/^A list of ([\d,]+) films/)?.[1].replaceAll(',', ''))
	if (size && Math.ceil(total / size) === last) {
		return total / size
	}
}

function pickPage(weight: number): number {
	return Math.floor(Math.random() * weight) + 1
}

function listUrl(list: string): URL | undefined {
	const parts = list.toLowerCase().replace(/\/$/, '').split('/')
	if (!parts.every(part => /^[\w-]+$/.test(part))) {
		return
	}

	const [user, slug] = parts
	if (parts.length === 1) {
		parts.push('watchlist')
	}
	else if (parts.length === 2) {
		if (user !== 'actor' && user !== 'director' && slug !== 'watchlist') {
			parts.splice(1, 0, 'list')
		}
	}
	else if (parts.length !== 3 || slug !== 'list') {
		return
	}

	return new URL(`/${parts.join('/')}/`, origin)
}

const containersSelector = '.poster-grid, ul.poster-list, ol.poster-list'

function extractFilms($: cheerio.CheerioAPI): Film[] {
	// The share dialog also contains a .poster-list preview. Only read list entries.
	const containers = $(containersSelector)
	const entries = containers.find('li')
	const films = []
	for (const element of entries.find('[data-item-slug], [data-item-link]').toArray()) {
		const data = element.attribs
		const title = data['data-item-full-display-name']?.trim() || data['data-item-name']?.trim()
		const slug = data['data-item-link']?.match(/^\/film\/([\w-]+)\/?$/)?.[1] ?? data['data-item-slug']
		if (!title || !slug || !/^[\w-]+$/.test(slug)) {
			continue
		}

		films.push({title, slug, id: posterId(data)})
	}

	if (!films.length && (!containers.length || entries.length)) {
		throw new SearchError(NoResultReason.UNAVAILABLE)
	}
	return films
}

function toResult({title, slug, id}: Film, poster?: string): Result {
	const lookup = `/poster/${slug}`
	return {
		status: 'success',
		title,
		url: `${origin}/film/${slug}/`,
		posterLookup: poster ?? lookup,
		img: poster ?? (id
			? `https://a.ltrbxd.com/resized/film-poster/${id.split('').join('/')}/${id}-${slug}-0-460-0-690-crop.jpg`
			: lookup),
	}
}

export async function publishedPoster(slug: string): Promise<string | undefined> {
	if (!/^[\w-]+$/.test(slug)) {
		return
	}
	const url = `${origin}/film/${slug}/`
	const response = await fetch(url, {headers, signal: AbortSignal.timeout(4000), redirect: 'error'})
	if (!response.ok) {
		return
	}
	return filmDetails(cheerio.load(await response.text()), slug, new Date()).poster
}

// LazyPoster now identifies films with a JSON uid such as "film:32626".
// A missing or malformed poster must never invalidate the film itself.
function posterId(data: Record<string, string>): string | undefined {
	if (/^\d+$/.test(data['data-film-id'])) {
		return data['data-film-id']
	}

	for (const key of ['data-postered-identifier', 'data-resolvable-poster-path']) {
		if (!data[key]) {
			continue
		}
		try {
			const value = JSON.parse(data[key])
			const uid = value?.uid ?? value?.postered?.uid
			const match = typeof uid === 'string' && /^film:(\d+)$/.exec(uid)
			if (match) {
				return match[1]
			}
		}
		catch {
			// Try the other representation if available.
		}
	}
}

function buildError(reason: NoResultReason): Result {
	return {
		status: reason,
		title: undefined,
		url: undefined,
		img: undefined,
	}
}
