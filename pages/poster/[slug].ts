import type {APIRoute} from 'astro'
import {publishedPoster} from '../../api/letterboxd.ts'

// Redirect straight to Letterboxd's CDN. Cache successful lookups only, so
// temporary failures don't turn into persistent missing posters.
export const GET: APIRoute = async ({params}) => {
	const image = await publishedPoster(params.slug ?? '').catch(() => undefined)
	return new Response(null, {
		status: 302,
		headers: {
			Location: image ?? '/noimagefound.jpg',
			'Cache-Control': image ? 'public, max-age=3600, s-maxage=86400' : 'no-store',
		},
	})
}
