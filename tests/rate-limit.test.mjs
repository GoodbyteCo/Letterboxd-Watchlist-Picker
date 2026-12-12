import assert from 'node:assert/strict'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {readHtml} from '../lib/letterboxd-requests.ts'
import {findFilm} from '../lib/letterboxd.ts'
import {NoResultReason} from '../lib/result.ts'
import {GET as getPoster} from '../pages/poster/[slug].ts'
import {freshBudget} from './clock.mjs'

test.beforeEach(freshBudget)
test.beforeEach(t => {
	t.mock.method(console, 'error', () => {})
})

const grid = '<ul class="poster-list"><li><div data-item-name="Film" data-item-slug="film"></div></li></ul>'
const pick = (name = 'a') => findFilm({lists: [name]})
const poster = () => getPoster({params: {slug: 'test'}})
const throttle = (retryAfter, status = 429) => new Response('', {
	status, headers: retryAfter ? {'Retry-After': retryAfter} : {},
})

test('concurrent searches, runtime checks and posters share one burst and refill in order', async t => {
	const paths = []
	t.mock.method(globalThis, 'fetch', async url => {
		paths.push(new URL(url).pathname)
		return new Response(String(url).endsWith('/film/film/') ? '<p class="text-footer">90 mins</p>' : grid)
	})
	const searches = Promise.all([pick(), pick(), pick(), findFilm({lists: ['b'], ignore: ['shorts']})])
	await setImmediate()
	const image = poster()
	t.mock.timers.tick(249)
	await setImmediate()
	assert.equal(paths.length, 4)
	t.mock.timers.tick(1)
	await setImmediate()
	assert.equal(paths.length, 5)
	assert.equal(paths[4], '/film/film/')
	assert.ok((await searches).every(result => result.status === 'success'))
	t.mock.timers.tick(250)
	await image
	assert.equal(paths[5], '/film/test/')
})

test('active body reads are capped even with a full bucket, and the queue is bounded', async t => {
	let finish
	const body = new Promise(resolve => { finish = resolve })
	const fetch = t.mock.method(globalThis, 'fetch', async () => ({ok: true, text: () => body}))
	const pending = Array.from({length: 12}, () => pick())
	await setImmediate()
	t.mock.timers.tick(5000)
	assert.equal((await pick()).status, NoResultReason.BUSY)
	assert.equal(fetch.mock.callCount(), 4)
	finish(grid)
	await setImmediate()
	assert.equal(fetch.mock.callCount(), 8)
	t.mock.timers.tick(1000)
	assert.ok((await Promise.all(pending)).every(result => result.status === 'success'))
})

test('aborted waiters never spend a token or send a request', async t => {
	const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(grid))
	await Promise.all([pick(), pick(), pick(), pick()])
	const controller = new AbortController()
	const pending = readHtml('https://letterboxd.com/', controller.signal)
	controller.abort()
	await assert.rejects(pending, {name: 'AbortError'})
	const next = pick()
	t.mock.timers.tick(250)
	assert.equal((await next).status, 'success')
	assert.equal(fetch.mock.callCount(), 5)
})

test('a poster 429 stops queued and new searches, then permits a fresh pick without retrying', async t => {
	const fetch = t.mock.method(globalThis, 'fetch', async url =>
		String(url).endsWith('/film/test/') ? throttle('12') : new Response(grid))
	const [image, , , , queued] = await Promise.all([poster(), pick(), pick(), pick(), pick()])
	assert.equal(image.headers.get('cache-control'), 'no-store')
	assert.equal(queued.status, NoResultReason.RATE_LIMITED)
	assert.equal(queued.retryAfter, 12)
	t.mock.timers.tick(11_999)
	assert.equal((await pick()).retryAfter, 1)
	assert.equal(fetch.mock.callCount(), 4)
	t.mock.timers.tick(1)
	assert.equal((await pick()).status, 'success')
	assert.equal(fetch.mock.callCount(), 5)
})

test('a shorter concurrent Retry-After cannot shorten an HTTP-date pause', async t => {
	const until = Math.ceil(Date.now() / 1000) * 1000 + 90_000
	const fetch = t.mock.method(globalThis, 'fetch', async url =>
		url.pathname.startsWith('/a/') ? throttle(new Date(until).toUTCString(), 503) : throttle('5'))
	await Promise.all([pick('a'), pick('b')])
	t.mock.timers.tick(until - Date.now() - 1)
	assert.equal((await pick()).retryAfter, 1)
	assert.equal((await poster()).headers.get('location'), '/noimagefound.jpg')
	assert.equal(fetch.mock.callCount(), 2)
})

for (const header of [undefined, 'invalid']) {
	test(`429 with Retry-After ${header} pauses for one minute`, async t => {
		const fetch = t.mock.method(globalThis, 'fetch', async () => throttle(header))
		assert.equal((await pick()).retryAfter, 60)
		t.mock.timers.tick(59_999)
		assert.equal((await pick()).status, NoResultReason.RATE_LIMITED)
		assert.equal(fetch.mock.callCount(), 1)
		t.mock.timers.tick(1)
		assert.equal((await pick()).retryAfter, 60)
		assert.equal(fetch.mock.callCount(), 2)
	})
}
