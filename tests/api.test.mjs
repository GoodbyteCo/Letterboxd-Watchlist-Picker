import assert from 'node:assert/strict'
import test from 'node:test'
import {GET, OPTIONS} from '../pages/api.ts'
import {findFilm} from '../lib/letterboxd.ts'
import {freshBudget} from './clock.mjs'

test.beforeEach(freshBudget)

const request = params => GET({url: new URL('https://example.org/api?' + params)})
const grid = slug => `<ul class="poster-list"><li><div data-item-full-display-name="Moon (2009)"
	data-item-link="/film/${slug}/"></div></li></ul>`

test('legacy queries keep the JSON contract without fetching a page for every film', async t => {
	const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(
		grid('moon') + '<li class="paginate-page">25</li>'
	))
	t.mock.method(Math, 'random', () => 0)
	const response = await request('users=jack/picks')
	assert.equal(response.status, 200)
	assert.equal(response.headers.get('access-control-allow-origin'), '*')
	assert.equal(response.headers.get('cache-control'), 'no-store')
	assert.deepEqual(await response.json(), {
		slug: 'https://letterboxd.com/film/moon/',
		image_url: 'https://example.org/poster/moon',
		release_year: '2009',
		film_name: 'Moon',
		film_length: '',
	})
	assert.equal(fetch.mock.callCount(), 1)
	assert.equal(fetch.mock.calls[0].arguments[0].pathname, '/jack/list/picks/')
})

test('repeated users, bare intersect and comma-separated filters preserve runtime and artwork', async t => {
	const poster = 'https://a.ltrbxd.com/resized/poster.jpg'
	const details = JSON.stringify({'@type': 'Movie', url: 'https://letterboxd.com/film/moon/', duration: 'PT1H37M', image: poster})
	const fetch = t.mock.method(globalThis, 'fetch', async url => new Response(
		url.pathname.startsWith('/film/') ? `<script type="application/ld+json">${details}</script>` : grid('moon')
	))
	const response = await request('users=a&users=b/picks&intersect&ignore=unreleased,shorts')
	const movie = await response.json()
	assert.equal(movie.film_length, '97')
	assert.equal(movie.image_url, poster)
	assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0].pathname),
		['/a/watchlist/', '/b/list/picks/', '/film/moon/'])
})

test('preflight, missing users and invalid paths do no work, and no overlap still returns 406', async t => {
	const fetch = t.mock.method(globalThis, 'fetch', async url => new Response(grid(url.pathname.split('/')[1])))
	assert.equal(OPTIONS().status, 204)
	assert.equal((await request('')).status, 400)
	assert.equal((await request('users=../a')).status, 404)
	assert.equal(fetch.mock.callCount(), 0)
	assert.equal((await request('users=a&users=b&intersect')).status, 406)
})

test('the JSON route observes a cooldown from the web picker and reports the remaining time', async t => {
	t.mock.method(console, 'error', () => {})
	const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', {status: 429, headers: {'Retry-After': '30'}}))
	await findFilm({lists: ['a']})
	t.mock.timers.tick(5500)
	const response = await request('users=b')
	assert.equal(response.status, 429)
	assert.equal(response.headers.get('retry-after'), '25')
	assert.equal(response.headers.get('access-control-allow-origin'), '*')
	assert.equal(fetch.mock.callCount(), 1)
})
