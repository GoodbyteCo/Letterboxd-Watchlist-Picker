import type {Query} from './query'
import {NoResultReason, type Result} from './result.ts'
import * as cheerio from 'cheerio'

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

// TODO: support ignore options and intersection.
export async function findFilm(query: Query): Promise<Result> {
	if (!query.lists.length) return buildError(NoResultReason.UNKNOWN)

	const list = query.lists[Math.floor(Math.random() * query.lists.length)]
	const url = listUrl(list)
	if (!url) return buildError(NoResultReason.UNKNOWN)

	const signal = AbortSignal.timeout(10_000)
	try {
		const first = await fetchPage(url, signal)
		if (typeof first !== 'function') return buildError(first)

		const page = pickPage(first)
		if (page === 1) return extractFilmData(first)

		const selected = await fetchPage(new URL(`page/${page}/`, url), signal)
		return (typeof selected === 'function')
				? extractFilmData(selected)
				: buildError(selected)
	}
	catch (error) {
		console.error(`Error reading ${url}`, error)
		return buildError(signal.aborted ? NoResultReason.TIMED_OUT : NoResultReason.UNAVAILABLE)
	}
}

async function fetchPage(url: URL, signal: AbortSignal): Promise<cheerio.CheerioAPI | NoResultReason> {
	const response = await fetch(url, {signal, headers})
	if (response.ok) return cheerio.load(await response.text())

	// Record only diagnostic headers. Never log cookies or the response body.
	console.error('Letterboxd request failed', {
		status: response.status,
		server: response.headers.get('server'),
		mitigation: response.headers.get('cf-mitigated'),
		ray: response.headers.get('cf-ray'),
		retryAfter: response.headers.get('retry-after'),
	})
	switch (response.status) {
		case 403: return NoResultReason.ACCESS_DENIED
		case 404: return NoResultReason.UNKNOWN
		case 429: return NoResultReason.RATE_LIMITED
		default: return NoResultReason.UNAVAILABLE
	}
}

// Use ordinary list pages. Letterboxd excludes sorted /by/ paths in robots.txt.
// Weight the last page by its actual size when the total is available.
function pickPage($: cheerio.CheerioAPI): number {
	const last = Number($('.paginate-page a').last().text().trim())
	if (!Number.isSafeInteger(last) || last < 2) return 1

	const size = $(containersSelector).find('li').length
	const description = $('meta[name="description"]').attr('content')
	const total = Number($('.js-watchlist-content').attr('data-num-entries')
		?? description?.match(/^A list of ([\d,]+) films/)?.[1].replaceAll(',', ''))
	if (size && Math.ceil(total / size) === last) {
		return Math.floor(Math.random() * total / size) + 1
	}
	return Math.floor(Math.random() * last) + 1
}

function listUrl(list: string): URL | undefined {
	const parts = list.replace(/\/$/, '').split('/')
	if (!parts.every(part => /^[\w-]+$/.test(part))) return

	const [user, slug] = parts
	if (parts.length === 1) parts.push('watchlist')
	else if (parts.length === 2) {
		if (user !== 'actor' && user !== 'director' && slug !== 'watchlist') {
			parts.splice(1, 0, 'list')
		}
	}
	else if (parts.length !== 3 || slug !== 'list') return

	return new URL(`/${parts.join('/')}/`, origin)
}

const containersSelector = '.poster-grid, ul.poster-list, ol.poster-list'

function extractFilmData($: cheerio.CheerioAPI): Result {
	// The share dialog also contains a .poster-list preview. Only read list entries.
	const containers = $(containersSelector)
	const entries = containers.find('li')
	const films = []
	for (const element of entries.find('[data-item-slug], [data-item-link]').toArray()) {
		const data = element.attribs
		const title = data['data-item-full-display-name']?.trim() || data['data-item-name']?.trim()
		const slug = data['data-item-link']?.match(/^\/film\/([\w-]+)\/?$/)?.[1] ?? data['data-item-slug']
		if (!title || !slug || !/^[\w-]+$/.test(slug)) continue

		films.push({title, slug, data})
	}

	if (films.length) {
		const {title, slug, data} = films[Math.floor(Math.random() * films.length)]
		const id = posterId(data)
		const posterLookup = `/poster/${slug}`
		return {
			status: 'success',
			title,
			url: `${origin}/film/${slug}/`,
			posterLookup,
			img: id
				? `https://a.ltrbxd.com/resized/film-poster/${id.split('').join('/')}/${id}-${slug}-0-460-0-690-crop.jpg`
				: posterLookup,
		}
	}

	if (containers.length && !entries.length) {
		return buildError(NoResultReason.UNKNOWN)
	}
	console.error('No recognizable Letterboxd film entries')
	return buildError(NoResultReason.UNAVAILABLE)
}

// A film's slug can change independently of its poster filename. The film
// page's Movie JSON-LD has the published poster, while og:image is a backdrop.
export async function publishedPoster(slug: string): Promise<string | undefined> {
	if (!/^[\w-]+$/.test(slug)) return

	const url = `${origin}/film/${slug}/`
	const response = await fetch(url, {headers, signal: AbortSignal.timeout(4000), redirect: 'error'})
	if (!response.ok) return

	const $ = cheerio.load(await response.text())
	for (const script of $('script[type="application/ld+json"]').toArray()) {
		try {
			const json = $(script).text().trim()
				.replace(/^\/\*\s*<!\[CDATA\[\s*\*\//, '')
				.replace(/\/\*\s*\]\]>\s*\*\/$/, '')
			const movie = JSON.parse(json)
			if (movie['@type'] !== 'Movie' || movie.url !== url || typeof movie.image !== 'string') continue

			const image = new URL(movie.image)
			if (image.origin === 'https://a.ltrbxd.com' && image.pathname.startsWith('/resized/')
				&& !image.username && !image.password) return image.href
		}
		catch {
			// Unrelated or malformed structured data may precede the movie.
		}
	}
}

// LazyPoster now identifies films with a JSON uid such as "film:32626".
// A missing or malformed poster must never invalidate the film itself.
function posterId(data: Record<string, string>): string | undefined {
	if (/^\d+$/.test(data['data-film-id'])) return data['data-film-id']

	for (const key of ['data-postered-identifier', 'data-resolvable-poster-path']) {
		if (!data[key]) continue
		try {
			const value = JSON.parse(data[key])
			const uid = value?.uid ?? value?.postered?.uid
			const match = typeof uid === 'string' && /^film:(\d+)$/.exec(uid)
			if (match) return match[1]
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
