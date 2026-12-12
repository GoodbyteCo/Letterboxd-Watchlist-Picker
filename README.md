<a href="https://github.com/GoodbyteCo/Letterboxd-Watchlist-Picker">
  <img width="230" alt="Watchlist Picker Development" src="public/dev-logo.png">
</a>

<br><br><br>

# Letterboxd Watchlist Picker (Web App)

[[Frequently asked questions](#frequently-asked-questions)]
[[Credits](#credits)]

A simple website that gives you a random film off your watchlist (or any list).
The site is built with Vue 2, and deployed at
[watchlistpicker.com](https://watchlistpicker.com) via Vercel. See also, the
[Watchlist Picker backend](https://github.com/GoodbyteCo/Watchlist-Picker-Backend)
and [CLI version](https://github.com/HoloPollock/watchlist-picker).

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
Open **Advanced Options** and select the kinds of films to **Exclude**.

- Choose **Short films** to keep films that run at least 60 minutes.
- Choose **Feature-length films** to keep films under 60 minutes.
- Choose **Unreleased films** to skip future and undated films. For films from
  this year, the picker looks for a release on or before today anywhere in the
  world, including festival screenings.

A length filter skips films without a known runtime. You can combine either
length filter with the release filter.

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


## Building locally

Clone the project and run `bun install`.

The API uses Vercel functions, so use `vercel dev` to test. However, this requires
a [Vercel](https://vercel.com) account. To test without the films propagating (everything
will work, just the picture of the film will not fill in), run:

```
bun run dev
```

## Credits

Watchlist Picker is a [Goodbyte](https://goodbyte.ca) project. Development by
[Quinn Pollock](https://github.com/HoloPollock) and [Jack Guinane](https://github.com/qjack001).
Many thanks to Letterboxd for letting us scrape their website. 
