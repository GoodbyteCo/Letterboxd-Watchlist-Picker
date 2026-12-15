import {parseFilmPage} from '@goodbyteco/letterboxd'

export function filmDetails(html: string, slug: string, today: Date) {
	const {movies, footerMinutes, releaseDates} = parseFilmPage(html)
	const url = `https://letterboxd.com/film/${slug}/`
	let poster: string | undefined
	let minutes = 0
	for (const movie of movies) {
		if (movie.url !== url) {
			continue
		}
		minutes = movie.minutes
		if (movie.poster) {
			poster = movie.poster.href
		}
	}

	// Count the first documented release anywhere, including festival premieres.
	const released = releaseDates.some(date =>
		/^\d{1,2} [A-Za-z]+ \d{4}$/.test(date) && Date.parse(date + ' UTC') <= today.getTime()
	)
	return {poster, minutes: minutes || footerMinutes, released}
}
