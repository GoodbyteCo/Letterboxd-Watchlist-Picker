import assert from 'node:assert/strict'
import test from 'node:test'
import {findFilm} from '../api/letterboxd.ts'
import {NoResultReason} from '../api/result.ts'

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

for (const list of ['actor/brad-pitt', 'director/miranda-july']) {
	test(`${list} uses the filmography path and accepts legacy poster ids`, async t => {
		const {result, url} = await lookup(t, grid(poster('data-film-id="32626"')), list)
		assert.equal(url, `https://letterboxd.com/${list}/`)
		assert.equal(result.img, image)
	})
}

test('missing poster metadata still produces a usable film', async t => {
	const {result} = await lookup(t, grid('<div data-item-name="A &amp; B" data-item-link="/film/a-b/"></div>'))
	assert.equal(result.title, 'A & B')
	assert.equal(result.url, 'https://letterboxd.com/film/a-b/')
	assert.equal(result.img, '/noimagefound.jpg')
})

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
