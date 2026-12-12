import assert from 'node:assert/strict'
import test from 'node:test'
import {findFilm} from '../api/letterboxd.ts'
import {parseRequest} from '../api/query.ts'
import {NoResultReason} from '../api/result.ts'

function grid(slugs, pages = 1) {
	const entries = slugs.map(slug => `<li><div data-item-name="Same name (1999)"
		data-item-link="/film/${slug}/"></div></li>`).join('')
	return `<ul class="poster-list">${entries}</ul>
		<li class="paginate-page"><a>${pages}</a></li>`
}

function details(slug, duration, date = '') {
	return `<script type="application/ld+json">/* <![CDATA[ */
		${JSON.stringify({'@type': 'Movie', url: `https://letterboxd.com/film/${slug}/`, duration})}
		/* ]]> */</script><div class="release-table"><h5 class="date">${date}</h5></div>`
}

function mockPages(t, pages, random = 0) {
	t.mock.method(Math, 'random', () => random)
	const paths = []
	t.mock.method(globalThis, 'fetch', async url => {
		paths.push(url.pathname)
		const page = pages[url.pathname]
		if (page === undefined) throw new Error(`Unexpected URL: ${url}`)
		return typeof page === 'number' ? new Response('', {status: page}) : new Response(page)
	})
	return paths
}

const search = (lists, intersect = false, ignore = []) =>
	findFilm({lists, intersect, ignore, no_javascript: false})

test('intersection matches film links across three lists and later pages, not titles or repeated entries', async t => {
	const paths = mockPages(t, {
		'/a/watchlist/': grid(['only-a', 'only-a'], 2),
		'/a/watchlist/page/2/': grid(['only-a', 'shared']),
		'/b/list/picks/': grid(['shared', 'almost']),
		'/c/watchlist/': grid(['almost'], 2),
		'/c/watchlist/page/2/': grid(['shared']),
	})
	const result = await search(['a', 'b/picks', 'c'], true)
	assert.equal(result.url, 'https://letterboxd.com/film/shared/')
	assert.equal(paths.length, 5)
})

test('starting on a later page still finds an overlap on page one without reloading it', async t => {
	const paths = mockPages(t, {
		'/a/watchlist/': grid(['shared'], 2),
		'/a/watchlist/page/2/': grid(['other']),
		'/b/watchlist/': grid(['shared']),
	}, 0.99)
	assert.equal((await search(['a', 'b'], true)).url, 'https://letterboxd.com/film/shared/')
	assert.equal(paths.length, 3)
})

test('a match stops the search before unrelated pages are loaded', async t => {
	const paths = mockPages(t, {
		'/a/watchlist/': grid(['match'], 10),
		'/b/watchlist/': grid(['match'], 10),
	})
	assert.equal((await search(['a', 'b'], true)).status, 'success')
	assert.equal(paths.length, 2)
})

test('an empty watchlist ends an intersection even with a large second list', async t => {
	const paths = mockPages(t, {
		'/a/watchlist/': grid([]),
		'/b/watchlist/': grid(['film'], 100),
	})
	assert.equal((await search(['a', 'b'], true)).status, NoResultReason.NO_INTERSECTION)
	assert.equal(paths.length, 2)
})

test('intersection distinguishes a complete search with no overlap from a blocked page', async t => {
	t.mock.method(console, 'error', () => {})
	const pages = {'/a/watchlist/': grid(['same', 'same']), '/b/watchlist/': grid(['different'], 2),
		'/b/watchlist/page/2/': grid(['more'])}
	mockPages(t, pages)
	assert.equal((await search(['a', 'b'], true)).status, NoResultReason.NO_INTERSECTION)
	pages['/b/watchlist/page/2/'] = 403
	assert.equal((await search(['a', 'b'], true)).status, NoResultReason.ACCESS_DENIED)
})

test('union pools distinct films once across repeated ids, duplicate URLs and an empty list', async t => {
	const paths = mockPages(t, {
		'/a/watchlist/': grid(['first', 'shared']),
		'/b/list/picks/': grid(['shared', 'last']),
		'/c/watchlist/': grid([]),
	}, 0.7)
	const result = await search(['a', 'A/watchlist', 'b/list/picks/', 'B/Picks', 'c'])
	assert.equal(result.url, 'https://letterboxd.com/film/last/')
	assert.equal(paths.length, 3)
})

test('a single intersection source still honors exclusions and checks the next page', async t => {
	mockPages(t, {
		'/a/watchlist/': grid(['short'], 2),
		'/a/watchlist/page/2/': grid(['feature']),
		'/film/short/': details('short', 'PT59M59S'),
		'/film/feature/': details('feature', 'PT1H'),
	})
	const result = await search(['a'], true, ['shorts'])
	assert.equal(result.url, 'https://letterboxd.com/film/feature/')
})

test('runtime filters only request details for shared films, skipping unknown lengths', async t => {
	const paths = mockPages(t, {
		'/a/watchlist/': grid(['only-a', 'feature', 'unknown', 'short']),
		'/b/watchlist/': grid(['feature', 'unknown', 'short']),
		'/film/feature/': details('feature', 'PT60M'),
		'/film/unknown/': details('unknown', undefined),
		'/film/short/': '<p class="text-footer">9&nbsp;mins More at</p>',
	})
	const result = await search(['a', 'b'], true, ['feature'])
	assert.equal(result.url, 'https://letterboxd.com/film/short/')
	assert.ok(!paths.includes('/film/only-a/'))
})

test('an unavailable film page does not discard a verified short in the same batch', async t => {
	t.mock.method(console, 'error', () => {})
	mockPages(t, {
		'/director/someone/': grid(['missing', 'short']),
		'/film/missing/': 503,
		'/film/short/': details('short', 'PT5M'),
	})
	const result = await search(['Director/Someone'], false, ['feature'])
	assert.equal(result.url, 'https://letterboxd.com/film/short/')
})

test('a rare length filter stops at the detail limit and reports an incomplete search', async t => {
	const slugs = Array.from({length: 40}, (_, i) => 'movie-' + i)
	const pages = {'/a/watchlist/': grid(slugs)}
	for (const slug of slugs) pages['/film/' + slug + '/'] = details(slug, 'PT2H')
	const paths = mockPages(t, pages)
	assert.equal((await search(['a'], false, ['feature'])).status, NoResultReason.SEARCH_LIMIT)
	assert.equal(paths.length, 1 + 32)
})

test('only an actual release date admits a title from the current year', async t => {
	const year = new Date().getUTCFullYear()
	const paths = mockPages(t, {
		'/a/watchlist/': grid(['unknown', 'future', 'later', 'released'])
			.replace('(1999)', '').replace('1999', year + 1).replaceAll('1999', year),
		'/film/later/': details('later', 'PT10M', `2 Jan ${year + 1}`),
		'/film/released/': details('released', 'PT1H4M', `1 Jan ${year}`),
	})
	const result = await search(['a'], false, ['unreleased', 'shorts'])
	assert.equal(result.url, 'https://letterboxd.com/film/released/')
	assert.equal(paths.length, 3)
})

test('when a shared film fails the filters the result is not an empty intersection', async t => {
	mockPages(t, {
		'/a/watchlist/': grid(['match']),
		'/b/watchlist/': grid(['match']),
		'/film/match/': details('match', 'PT50M'),
	})
	assert.equal((await search(['a', 'b'], true, ['shorts'])).status, NoResultReason.ALL_IGNORED)
})

test('contradictory length filters and invalid inputs do not send requests', async t => {
	const paths = mockPages(t, {})
	assert.equal((await search(['a'], false, ['feature', 'shorts'])).status, NoResultReason.CONFLICTING_FILTERS)
	assert.equal((await search(['a', '../b'], true)).status, NoResultReason.UNKNOWN)
	assert.equal(paths.length, 0)
})

test('a partial search never claims the intersection is empty', async t => {
	const pages = {'/a/watchlist/': grid(['a']), '/b/watchlist/': grid(['b'], 200)}
	for (let i = 2; i <= 200; i++) pages[`/b/watchlist/page/${i}/`] = grid(['b'])
	const paths = mockPages(t, pages)
	assert.equal((await search(['a', 'b'], true)).status, NoResultReason.SEARCH_LIMIT)
	assert.ok(paths.length < 200)
})

test('bookmarks preserve list delimiters, repeated filters and legacy ignore=true', t => {
	t.mock.method(console, 'log', () => {})
	const query = parseRequest(new URL('https://example.org/?u=a,b+p/list/f&u=z&i=true&ignore=true&ignore=shorts&nojs=true'))
	assert.deepEqual(query, {lists: ['a','b','p/list/f','z'], intersect: true, ignore: ['unreleased','shorts'], no_javascript: true})
	for (const i of ['false', '', '0']) assert.equal(parseRequest(new URL('https://example.org/?i=' + i)).intersect, false)
})
