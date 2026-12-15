<a href="https://github.com/GoodbyteCo/Letterboxd-Watchlist-Picker">
  <img width="230" alt="Watchlist Picker Development" src="public/dev-logo.png">
</a>

<br><br><br>

# Letterboxd Watchlist Picker (Web App)

[[Frequently asked questions](#frequently-asked-questions)]
[[Credits](#credits)]

A simple website that gives you a random film off your watchlist (or any list).
Astro serves the website and its [JSON API](pages/api.ts) together at
[watchlistpicker.com](https://watchlistpicker.com) via Vercel.
Both use the same [search code](lib/letterboxd.ts).
See also the [CLI version](https://github.com/HoloPollock/watchlist-picker).

## Frequently asked questions

If you have a question that isn't listed below, send us an email at
[support@goodbyte.ca](mailto:support@goodbyte.ca).

#### How do I get a film?
Enter your Letterboxd username and choose **Submit**.

#### Why does it say nothing found?
If your account is set to private, your watchlist cannot be read. If your account is
public, make sure your username is spelt correctly and that there are films in your
watchlist.

#### Can I filter films by length or release date?
Open **Advanced Options** and check the kinds of films to **Include**.
All three options start checked. Keep at least one film length selected.

- **Short films** run under 60 minutes.
- **Feature-length films** run 60 minutes or longer.
- Uncheck **Unreleased films** to skip future and undated films. For films from
  this year, the picker looks for a release on or before today anywhere in the
  world, including festival screenings.

Choosing just one length skips films without a known runtime.

#### How do I get a film from a list?
Enter the username of the list creator, followed by a <kbd>/</kbd> and the list
title. For example, you would search through
[this list](https://letterboxd.com/jack/list/its-someones-favorite-movie/), 
by entering: `jack/its-someones-favorite-movie`
([see it in action on Watchlist Picker](https://watchlistpicker.com/?u=jack/its-someones-favorite-movie)).
If you want to just copy the text straight out of the URL, `jack/list/its-someones-favorite-movie`
will work too.

#### Can I get a film from an actor's filmography?
Yes, enter `actor` followed by a <kbd>/</kbd> then the actor's slug. So for example,
if you wanted a Brad Pitt film, you would enter `actor/brad-pitt`.

#### Can I get a film from an directors's filmography?
Yes, enter `director` followed by a <kbd>/</kbd> then the director's slug. So for
example, if you wanted a Miranda July film, you would enter `director/miranda-july`.
	
#### How do I search multiple lists at once?
Separate usernames and lists with spaces or commas. For example, enter
`holopollock jack/its-someones-favorite-movie` to search a watchlist and a public list together.

Under **Advanced Options**, **Union** picks a film from any of the lists.
Choose **Intersection** to pick a film that appears on every list.
If no films overlap, try Union or remove a list.

#### Why does it keep loading a new movie when I refresh the page?
The URL of the page contains your search criteria, so you can easily bookmark your
searches or share with friends. To reset it, simply click on the logo.

#### How do I turn on dark-mode?
Click on the toggle switch in the top right corner.

#### How do I turn off dark-mode?
Click on the toggle switch in the top right corner.

#### Why is the logo spinning?
It's like the Letterboxd logo, but a slot machine.

#### Why is the loading bar stuck?
Checking several lists or looking up runtimes can take longer than a simple pick.
If the picker stops before completing a search, try again to sample different pages
or use fewer lists or filters.

#### How can I support the site?
If you wish to help cover operational costs, we have a [ko-fi](https://ko-fi.com/goodbyte).

#### I'm having trouble using the site.
If at any point you have issues using the website, please do not hesitate to contact
us at [support@goodbyte.ca](mailto:support@goodbyte.ca).


## How we limit requests to Letterboxd

The website, poster lookups and the JSON API (`/api?users=holopollock`) use the
same scraper. Each warm Vercel instance can start four requests immediately
and earns one more every 250 ms, up to four in flight. That lets a two-list
search read two first pages and two random pages without waiting for a refill.
We keep fetching current film links and stop as soon as we find a match.

Up to eight more reads can wait in order. Waiting counts toward the existing
16-second search or 4-second poster deadline. Very large intersections can
time out before we reach the page limit. If the queue fills, the picker asks
the user to try again later.

A Letterboxd `429` or a `503` with `Retry-After` pauses that instance and clears
queued reads. We accept seconds or an HTTP date, default to one minute without
a usable delay and never retry automatically. The JSON API returns `429` with
the remaining delay during a pause.

These are our own starting limits. New instances start with a fresh budget.
A site-wide cap would require shared state across instances.

## Building locally

Install [Bun](https://bun.com/docs/installation) and the latest Node.js 22 or 24
release. Bun manages dependencies and runs the project scripts. Astro and the
test suite use Node.js.

- `bun install` installs dependencies.
- `bun run dev` serves the site and the API together.
- `bun run test` runs the Node.js tests against simulated Letterboxd responses.
- `bun run build` builds the site for Vercel.

### Updating the Letterboxd parser

Picker and [Intersector](https://github.com/GoodbyteCo/Intersector) share
[`@goodbyteco/letterboxd`](https://github.com/GoodbyteCo/letterboxd) for reading
list pages, film details and poster metadata. Picker handles requests,
bookmarked queries, random selection and filters here. For example, `alex/films`
still means the custom list named `films` in Picker.

To upgrade, copy the built `.tgz` asset URL from a
[GitHub release](https://github.com/GoodbyteCo/letterboxd/releases) and run
`bun add <asset-url>`. Run the tests and build, then commit both `package.json`
and `bun.lock`.

## Credits

Watchlist Picker is a [Goodbyte](https://goodbyte.ca) project. Development by
[Quinn Pollock](https://github.com/HoloPollock) and [Jack Guinane](https://github.com/qjack001).
Many thanks to Letterboxd for letting us scrape their website. 
