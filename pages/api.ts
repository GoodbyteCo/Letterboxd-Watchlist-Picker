import type {APIRoute} from 'astro'
import {findFilm} from '../lib/letterboxd.ts'
import {MovieType} from '../lib/movie-types.ts'
import {NoResultReason} from '../lib/result.ts'

const headers = {
	'Access-Control-Allow-Origin': '*',
	'Cache-Control': 'no-store',
}

function error(status: number, message: string, retryAfter?: number) {
	const response = new Response(message + '\n', {status, headers})
	if (retryAfter) {
		response.headers.set('Retry-After', String(retryAfter))
	}
	return response
}

// Preserve the public /api contract while sharing the website's budget and
// early stopping. The presence of "intersect" enables it, even without a value.
export const GET: APIRoute = async ({url}) => {
	const lists = url.searchParams.getAll('users')
	if (!lists.length) {
		return error(400, 'no users')
	}
	const ignore = url.searchParams.get('ignore')?.split(',') ?? []
	const result = await findFilm({
		lists,
		intersect: url.searchParams.has('intersect'),
		ignore: Object.values(MovieType).filter(type => ignore.includes(type)),
		no_javascript: false,
	})

	switch (result.status) {
		case 'success': {
			const year = result.title.match(/ \((\d{4})\)$/)
			return Response.json({
				slug: result.url,
				// API clients have no browser-side fallback for guessed poster URLs.
				image_url: new URL(result.posterLookup ?? result.img, url.origin).href,
				release_year: year?.[1] ?? '0',
				film_name: year ? result.title.slice(0, -year[0].length) : result.title,
				film_length: result.minutes === undefined ? '' : String(Math.floor(result.minutes)),
			}, {headers})
		}
		case NoResultReason.RATE_LIMITED:
			return error(429, 'Rate limited', result.retryAfter)
		case NoResultReason.BUSY:
			return error(503, 'Picker busy', 2)
		case NoResultReason.TIMED_OUT:
			return error(504, 'Search timed out')
		case NoResultReason.UNAVAILABLE:
		case NoResultReason.SEARCH_LIMIT:
			return error(503, 'Search unavailable')
		case NoResultReason.ACCESS_DENIED:
			return error(403, 'Access denied')
		case NoResultReason.NO_INTERSECTION:
			return error(406, 'Intersect error')
		default:
			return error(404, 'Union error')
	}
}

export const POST = GET
export const OPTIONS: APIRoute = () => new Response(null, {status: 204, headers})
