import assert from 'node:assert/strict'
import test from 'node:test'
import {freshBudget} from './clock.mjs'
import {findFilm} from '../lib/letterboxd.ts'
import {NoResultReason} from '../lib/result.ts'
import {GET as getPoster} from '../pages/poster/[slug].ts'

test.beforeEach(freshBudget)

const grid = html => `<div class="poster-grid"><ul><li>${html}</li></ul></div>`
const poster = attrs => `<div class="react-component" data-component-class="LazyPoster"
	data-item-name="Ratcatcher" data-item-full-display-name="Ratcatcher (1999)"
	data-item-slug="ratcatcher" data-item-link="/film/ratcatcher/" ${attrs}></div>`
const image = 'https://a.ltrbxd.com/resized/film-poster/3/2/6/2/6/32626-ratcatcher-0-460-0-690-crop.jpg'

async function lookup(t, html, list = 'qjack', status = 200) {
	const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(html, {status}))
	const result = await findFilm({lists: [list], ignore: [], intersect: false, no_javascript: false})
	return {result, url: fetch.mock.calls[0].arguments[0].href}
}

test('watchlist uses the HTML-encoded LazyPoster uid', async t => {
	const html = grid(poster('data-postered-identifier="{&quot;uid&quot;:&quot;film:32626&quot;}"'))
	const {result, url} = await lookup(t, html)
	assert.equal(url, 'https://letterboxd.com/qjack/watchlist/')
	assert.deepEqual(result, {
		status: 'success',
		title: 'Ratcatcher (1999)',
		url: 'https://letterboxd.com/film/ratcatcher/',
		img: image,
		posterLookup: '/poster/ratcatcher',
	})
})

for (const list of ['jack/my-list', 'jack/list/my-list/']) {
	test(`custom list ${list} skips the preview and malformed entries`, async t => {
		const html = `
			<figure class="poster-list"><li>${poster('data-film-id="1"')}</li></figure>
			<ul class="poster-list -grid">
				<li><div data-item-slug="missing-title"></div></li>
				<li>${poster(`data-postered-identifier="bad" data-resolvable-poster-path='{"postered":{"uid":"film:32626"}}'`)}</li>
			</ul>`
		const {result, url} = await lookup(t, html, list)
		assert.equal(url, 'https://letterboxd.com/jack/list/my-list/')
		assert.equal(result.img, image)
	})
}

test('alex/films remains a custom list and the film link wins over a stale slug', async t => {
	const html = grid(`<div data-item-slug="film:32626" data-item-link="/film/ratcatcher/"
		data-item-name="Ratcatcher" data-item-full-display-name="Ratcatcher (1999)"></div>`)
	const {url, result} = await lookup(t, html, 'alex/films')
	assert.equal(url, 'https://letterboxd.com/alex/list/films/')
	assert.equal(result.url, 'https://letterboxd.com/film/ratcatcher/')
	assert.equal(result.title, 'Ratcatcher (1999)')
})

for (const list of ['actor/brad-pitt', 'director/miranda-july']) {
	test(`${list} uses the filmography path and accepts legacy poster ids`, async t => {
		const {result, url} = await lookup(t, grid(poster('data-film-id="32626"')), list)
		assert.equal(url, `https://letterboxd.com/${list}/`)
		assert.equal(result.img, image)
	})
}

test('missing poster metadata uses the film page lookup directly', async t => {
	const {result} = await lookup(t, grid('<div data-item-name="A &amp; B" data-item-link="/film/a-b/"></div>'))
	assert.equal(result.title, 'A & B')
	assert.equal(result.url, 'https://letterboxd.com/film/a-b/')
	assert.equal(result.img, '/poster/a-b')
})

const slug = 'the-woman-in-the-window-2021'
const film = `https://letterboxd.com/film/${slug}/`
const published = 'https://a.ltrbxd.com/resized/film-poster/4/5/0/1/6/4/450164-the-woman-in-the-window-0-600-0-900-crop.jpg?v=380253d297'
const filmPage = (image, url = film) => `
	<meta property="og:image" content="https://a.ltrbxd.com/resized/backdrop.jpg">
	<script type="application/ld+json">invalid</script>
	<script type="application/ld+json">
	/* <![CDATA[ */
	${JSON.stringify({'@type': 'Movie', url, image})}
	/* ]]> */
	</script>`

test('a slug with a year can recover the actual yearless poster without picking again', async t => {
	const html = grid(`<div data-item-name="The Woman in the Window (2021)"
		data-item-link="/film/${slug}/" data-postered-identifier='{"uid":"film:450164"}'></div>`)
	const fetch = t.mock.method(globalThis, 'fetch', async url =>
		new Response(String(url) === film ? filmPage(published) : html))
	const result = await findFilm({lists: ['holopollock']})
	assert.equal(result.url, film)
	assert.equal(result.posterLookup, `/poster/${slug}`)
	assert.equal(fetch.mock.callCount(), 1, 'the initial pick needs no film-page lookup')
	const response = await getPoster({params: {slug}})
	assert.equal(fetch.mock.calls[1].arguments[0], film)
	assert.equal(response.status, 302)
	assert.equal(response.headers.get('location'), published)
	assert.match(response.headers.get('cache-control'), /s-maxage=/)
})

test('accepts a custom upload whose filename is unrelated to the slug', async t => {
	const url = 'https://a.ltrbxd.com/resized/sm/upload/vx/5o/vx/ap/6N5uAsBZGoqUzeaZbgamQmfm6Tw-0-600-0-900-crop.jpg?v=49c5214cee'
	t.mock.method(globalThis, 'fetch', async () => new Response(filmPage(url)))
	const response = await getPoster({params: {slug}})
	assert.equal(response.headers.get('location'), url)
})

test('poster lookup uses only the Movie record for the requested film', async t => {
	const unrelated = filmPage(image, 'https://letterboxd.com/film/ratcatcher/')
	const unknown = filmPage(image, null)
	t.mock.method(globalThis, 'fetch', async () => new Response(unknown + filmPage(published) + unrelated))
	const response = await getPoster({params: {slug}})
	assert.equal(response.headers.get('location'), published)
})

test('poster lookup rejects invalid film paths before making a request', async t => {
	const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(''))
	for (const slug of ['../watchlist', 'film?x', 'https://example.com', '']) {
		const response = await getPoster({params: {slug}})
		assert.equal(response.headers.get('location'), '/noimagefound.jpg')
	}
	assert.equal(fetch.mock.callCount(), 0)
})

for (const [name, reply] of [
	['missing artwork', () => new Response(filmPage(undefined))],
	['untrusted host', () => new Response(filmPage('https://a.ltrbxd.com.example.com/resized/test.jpg'))],
	['different movie', () => new Response(filmPage(published, 'https://letterboxd.com/film/scream/'))],
	['blocked film page', () => new Response('', {status: 403})],
	['poster timeout', () => { throw new Error('Timed out') }],
]) {
	test(`${name} uses the local placeholder without caching the failure`, async t => {
		t.mock.method(globalThis, 'fetch', async () => reply())
		const response = await getPoster({params: {slug}})
		assert.equal(response.headers.get('location'), '/noimagefound.jpg')
		assert.equal(response.headers.get('cache-control'), 'no-store')
	})
}

test('selects among valid entries even if the page order is fixed', async t => {
	t.mock.method(Math, 'random', () => 0.99)
	const {result} = await lookup(t, grid(poster('') + '<div data-item-slug="second" data-item-name="Second"></div>'))
	assert.equal(result.title, 'Second')
})

for (const [name, html, status, expected] of [
	['empty grid', '<div class="poster-grid"></div>', 200, NoResultReason.UNKNOWN],
	['access denied', '', 403, NoResultReason.ACCESS_DENIED],
	['missing list', '', 404, NoResultReason.UNKNOWN],
	['rate limit', '', 429, NoResultReason.RATE_LIMITED],
	['upstream error', '', 503, NoResultReason.UNAVAILABLE],
	['unexpected markup', '<h1>Unexpected</h1>', 200, NoResultReason.UNAVAILABLE],
	['broken entry', grid('<div data-item-name="No slug"></div>'), 200, NoResultReason.UNAVAILABLE],
]) {
	test(name, async t => {
		t.mock.method(console, 'error', () => {})
		const {result} = await lookup(t, html, 'qjack', status)
		assert.equal(result.status, expected)
	})
}

test('request deadline is reported as a timeout', async t => {
	t.mock.method(console, 'error', () => {})
	t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort())
	t.mock.method(globalThis, 'fetch', async (_, {signal}) => signal.throwIfAborted())
	assert.equal((await findFilm({lists: ['qjack']})).status, NoResultReason.TIMED_OUT)
})

test('picks from later public pages using the same deadline and application identity', async t => {
	t.mock.method(Math, 'random', () => 0.95)
	const first = grid(poster('') + '</li><li>' + poster('')) + `
		<div class="js-watchlist-content" data-num-entries="5"></div>
		<li class="paginate-page"><a href="/qjack/watchlist/page/3/">3</a></li>`
	const last = grid('<div data-item-slug="last" data-item-name="Last"></div>')
	const fetch = t.mock.method(globalThis, 'fetch', async url => new Response(
		url.pathname.endsWith('/page/3/') ? last : first
	))
	const result = await findFilm({lists: ['qjack']})
	assert.equal(result.title, 'Last')
	const [a, b] = fetch.mock.calls.map(call => call.arguments)
	assert.equal(b[0].href, 'https://letterboxd.com/qjack/watchlist/page/3/')
	assert.equal(a[1].signal, b[1].signal)
	assert.match(b[1].headers['User-Agent'], /WatchlistPicker/)
})

test('a short last page is not overrepresented', async t => {
	t.mock.method(Math, 'random', () => 0.55)
	const first = grid(poster('') + '</li><li>' + poster('')) + `
		<meta name="description" content="A list of 3 films compiled on Letterboxd">
		<li class="paginate-page"><a href="/jack/list/test/page/2/">2</a></li>`
	const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(first))
	await findFilm({lists: ['jack/test']})
	assert.equal(fetch.mock.callCount(), 1)
})
