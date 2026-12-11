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

// TODO: support ignore options and intersection.
export async function findFilm(query: Query): Promise<Result> {
	if (!query.lists.length) return buildError(NoResultReason.UNKNOWN)

	const list = query.lists[Math.floor(Math.random() * query.lists.length)]
	const url = shuffleUrl(list)
	if (!url) return buildError(NoResultReason.UNKNOWN)

	const signal = AbortSignal.timeout(10_000)
	try {
		const response = await fetch(url, {signal})
		if (!response.ok) {
			console.error(`Error fetching ${url}: ${response.status}`)
			switch (response.status) {
				case 403: return buildError(NoResultReason.ACCESS_DENIED)
				case 404: return buildError(NoResultReason.UNKNOWN)
				case 429: return buildError(NoResultReason.RATE_LIMITED)
				default: return buildError(NoResultReason.UNAVAILABLE)
			}
		}
		return extractFilmData(cheerio.load(await response.text()))
	}
	catch (error) {
		console.error(`Error reading ${url}`, error)
		return buildError(signal.aborted ? NoResultReason.TIMED_OUT : NoResultReason.UNAVAILABLE)
	}
}

function shuffleUrl(list: string): URL | undefined {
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

	return new URL(`/${parts.join('/')}/by/shuffle/`, origin)
}

function extractFilmData($: cheerio.CheerioAPI): Result {
	// The share dialog also contains a .poster-list preview. Only read list entries.
	const containers = $('.poster-grid, ul.poster-list, ol.poster-list')
	const entries = containers.find('li')
	const films = []
	for (const element of entries.find('[data-item-slug], [data-item-link]').toArray()) {
		const data = element.attribs
		const title = data['data-item-full-display-name']?.trim() || data['data-item-name']?.trim()
		const slug = data['data-item-link']?.match(/^\/film\/([\w-]+)\/?$/)?.[1] ?? data['data-item-slug']
		if (!title || !slug || !/^[\w-]+$/.test(slug)) continue

		films.push({title, slug, data})
	}

	// Filmographies can be in a fixed order even when requesting a shuffle.
	if (films.length) {
		const {title, slug, data} = films[Math.floor(Math.random() * films.length)]
		const id = posterId(data)
		return {
			status: 'success',
			title,
			url: `${origin}/film/${slug}/`,
			img: id
				? `https://a.ltrbxd.com/resized/film-poster/${id.split('').join('/')}/${id}-${slug}-0-460-0-690-crop.jpg`
				: '/noimagefound.jpg',
		}
	}

	if (containers.length && !entries.length) {
		return buildError(NoResultReason.UNKNOWN)
	}
	console.error('No recognizable Letterboxd film entries')
	return buildError(NoResultReason.UNAVAILABLE)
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
