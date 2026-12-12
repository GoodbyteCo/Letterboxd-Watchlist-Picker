import type {CheerioAPI} from 'cheerio'

// Letterboxd publishes ISO 8601 durations such as PT1H40M, PT1H and PT8M.
function runtime(value: unknown): number {
	const match = typeof value === 'string' && value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/)
	if (!match) {
		return 0
	}
	return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0) + Number(match[3] ?? 0) / 60
}

// The Movie record has the poster and runtime. og:image is often a backdrop.
export function filmDetails($: CheerioAPI, slug: string, today: Date) {
	let poster: string | undefined
	let minutes = 0
	for (const script of $('script[type="application/ld+json"]').toArray()) {
		try {
			const json = $(script).text().trim()
				.replace(/^\/\*\s*<!\[CDATA\[\s*\*\//, '')
				.replace(/\/\*\s*\]\]>\s*\*\/$/, '')
			const movie = JSON.parse(json)
			if (movie['@type'] !== 'Movie' || movie.url !== `https://letterboxd.com/film/${slug}/`) {
				continue
			}
			minutes = runtime(movie.duration)
			if (typeof movie.image !== 'string') {
				continue
			}

			const image = new URL(movie.image)
			if (image.origin === 'https://a.ltrbxd.com' && image.pathname.startsWith('/resized/')
				&& !image.username && !image.password) {
				poster = image.href
			}
		}
		catch {
			// Unrelated or malformed structured data may precede the movie.
		}
	}
	if (!minutes) {
		minutes = Number($('.text-footer').text().match(/(\d+)\s+mins?\b/i)?.[1] ?? 0)
	}

	// Count the first documented release anywhere, including festival premieres.
	const released = $('.release-table .date').toArray().some(element => {
		const date = $(element).text().trim()
		return /^\d{1,2} [A-Za-z]+ \d{4}$/.test(date) && Date.parse(date + ' UTC') <= today.getTime()
	})
	return {poster, minutes, released}
}
