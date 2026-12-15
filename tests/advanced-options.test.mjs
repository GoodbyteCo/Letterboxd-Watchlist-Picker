import assert from 'node:assert/strict'
import test from 'node:test'
import {freshBudget} from './clock.mjs'
import {findFilm} from '../lib/letterboxd.ts'
import {parseRequest, readQuery} from '../lib/query.ts'
import {NoResultReason} from '../lib/result.ts'

test.beforeEach(freshBudget)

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
		t.mock.timers.tick(250)
		paths.push(url.pathname)
		const page = pages[url.pathname]
		if (page === undefined) {
			throw new Error(`Unexpected URL: ${url}`)
		}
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
	for (const slug of slugs) {
		pages['/film/' + slug + '/'] = details(slug, 'PT2H')
	}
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
	for (let i = 2; i <= 200; i++) {
		pages[`/b/watchlist/page/${i}/`] = grid(['b'])
	}
	const paths = mockPages(t, pages)
	assert.equal((await search(['a', 'b'], true)).status, NoResultReason.SEARCH_LIMIT)
	assert.equal(paths.length, 96)
})

test('bookmarks preserve list delimiters, repeated filters and legacy ignore=true', t => {
	t.mock.method(console, 'log', () => {})
	const query = parseRequest(new URL('https://example.org/?u=a,b+p/list/f&u=z&i=true&ignore=true&ignore=shorts&nojs=true'))
	assert.deepEqual(query, {lists: ['a','b','p/list/f','z'], intersect: true, ignore: ['unreleased','shorts'], no_javascript: true})
	for (const i of ['false', '', '0']) {
		assert.equal(parseRequest(new URL('https://example.org/?i=' + i)).intersect, false)
	}
})

const numberedGrid = (slug, pages) =>
	grid([slug], pages) + `<div class="js-watchlist-content" data-num-entries="${pages}"></div>`

test('repeat intersections can skip page one but always load current film links', async t => {
	const pages = {
		'/warm-a/watchlist/': numberedGrid('first-a', 2),
		'/warm-b/watchlist/': numberedGrid('first-b', 2),
		'/warm-a/watchlist/page/2/': grid(['old'], 2),
		'/warm-b/watchlist/page/2/': grid(['old'], 2),
	}
	const paths = mockPages(t, pages, 0.9)
	const pick = () => search(['warm-a', 'warm-b'], true)
	assert.equal((await pick()).url, 'https://letterboxd.com/film/old/')
	assert.equal(paths.length, 4)
	paths.length = 0
	const last = grid(['new'], 2).replace('<a>2</a>', '<span>2</span>')
	pages['/warm-a/watchlist/page/2/'] = last
	pages['/warm-b/watchlist/page/2/'] = last
	assert.equal((await pick()).url, 'https://letterboxd.com/film/new/')
	assert.deepEqual(paths, ['/warm-a/watchlist/page/2/', '/warm-b/watchlist/page/2/'])

	// A complete search must still wrap to page one on a warm server.
	pages['/warm-b/watchlist/page/2/'] = grid(['other'], 2)
	pages['/warm-a/watchlist/'] = numberedGrid('first-b', 2)
	assert.equal((await pick()).url, 'https://letterboxd.com/film/first-b/')
	assert.equal(paths.length, 6)
})

test('stale page counts recover from a deleted page and a growing list', async t => {
	t.mock.method(console, 'error', () => {})
	const pages = {
		'/changing/watchlist/': numberedGrid('first', 2),
		'/changing/watchlist/page/2/': grid(['second'], 2),
	}
	mockPages(t, pages, 0.9)
	const pick = () => search(['changing'])
	assert.equal((await pick()).url, 'https://letterboxd.com/film/second/')
	pages['/changing/watchlist/'] = numberedGrid('first', 3)
	pages['/changing/watchlist/page/2/'] = grid(['second'], 3)
	pages['/changing/watchlist/page/3/'] = grid(['third'], 3)
	assert.equal((await pick()).url, 'https://letterboxd.com/film/third/')
	pages['/changing/watchlist/page/3/'] = 404
	pages['/changing/watchlist/'] = grid(['remaining'])
	assert.equal((await pick()).url, 'https://letterboxd.com/film/remaining/')
})

test('a stale page hint falls back to page one before checking for readable entries', async t => {
	const pages = {
		'/shrinking/watchlist/': numberedGrid('first', 2),
		'/shrinking/watchlist/page/2/': grid(['second'], 2),
	}
	const paths = mockPages(t, pages, 0.9)
	assert.equal((await search(['shrinking'])).url, 'https://letterboxd.com/film/second/')
	pages['/shrinking/watchlist/page/2/'] = '<p>Page no longer available</p>'
	pages['/shrinking/watchlist/'] = grid(['remaining'])
	paths.length = 0
	assert.equal((await search(['shrinking'])).url, 'https://letterboxd.com/film/remaining/')
	assert.deepEqual(paths, ['/shrinking/watchlist/page/2/', '/shrinking/watchlist/'])
})

test('pagination hints expire and never hide upstream access errors', async t => {
	t.mock.method(console, 'error', () => {})
	const pages = {
		'/expire/watchlist/': numberedGrid('first', 2),
		'/expire/watchlist/page/2/': grid(['second'], 2),
	}
	const paths = mockPages(t, pages, 0.9)
	await search(['expire'])
	pages['/expire/watchlist/page/2/'] = 403
	assert.equal((await search(['expire'])).status, NoResultReason.ACCESS_DENIED)
	assert.equal(paths.length, 3)
	t.mock.timers.tick(61_000)
	pages['/expire/watchlist/'] = grid(['only'])
	assert.equal((await search(['expire'])).url, 'https://letterboxd.com/film/only/')
	assert.equal(paths.at(-1), '/expire/watchlist/')
})

test('sparse intersections use spare slots and keep earlier matches ahead of speculative pages', async t => {
	t.mock.method(Math, 'random', () => 0)
	t.mock.method(console, 'error', () => {})
	let active = 0
	let peak = 0
	const paths = new Set()
	t.mock.method(globalThis, 'fetch', async url => {
		t.mock.timers.tick(250)
		const page = Number(url.pathname.match(/page\/(\d+)/)?.[1] ?? 1)
		paths.add(url.pathname)
		active++
		peak = Math.max(peak, active)
		await new Promise(resolve => setImmediate(resolve))
		active--
		if (page === 5) {
			return new Response('', {status: 503})
		}
		return new Response(grid([page === 4 ? 'match' : url.pathname.split('/')[1]], 6))
	})
	assert.equal((await search(['left', 'right'], true)).url, 'https://letterboxd.com/film/match/')
	assert.equal(peak, 4)
	assert.equal(paths.size, 10)
})

test('fast form submissions, bookmarked searches and the original JSON API agree', async t => {
	t.mock.method(console, 'log', () => {})
	const url = new URL('https://example.org/?u=one+two%2Fpicks&i=true&ignore=shorts&ignore=unreleased')
	const query = parseRequest(url)
	const submit = body => readQuery(new Request('https://example.org/get-film', {method: 'POST', body}))
	assert.deepEqual(await submit(url.searchParams), query)
	assert.deepEqual(await submit(JSON.stringify(query)), query)
})

test('Include checkboxes preserve default picks and map to existing exclusion bookmarks', t => {
	t.mock.method(console, 'log', () => {})
	const filters = search => parseRequest(new URL('https://example.org/?u=a&' + search)).ignore
	assert.deepEqual(filters('include=&include=shorts&include=feature&include=unreleased'), [])
	assert.deepEqual(filters('include=&include=shorts&include=feature'), ['unreleased'])
	assert.deepEqual(filters('include=&include=feature'), filters('ignore=unreleased&ignore=shorts'))
	assert.deepEqual(filters('include=&include=shorts&include=unreleased'), filters('ignore=feature'))
	assert.deepEqual(filters(''), [])
})

test('clearing both lengths leaves no eligible films, even with unreleased films included', async t => {
	t.mock.method(console, 'log', () => {})
	const paths = mockPages(t, {})
	for (const params of ['include=', 'include=&include=unreleased']) {
		const query = parseRequest(new URL('https://example.org/?u=a&nojs=true&' + params))
		assert.equal((await findFilm(query)).status, NoResultReason.CONFLICTING_FILTERS)
	}
	assert.equal(paths.length, 0)
})
