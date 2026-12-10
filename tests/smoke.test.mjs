// Smoke tests for index.html — does the page come up, render the dataset, and
// respond to its controls without throwing? They deliberately stop there: the
// dataset's own integrity is CI's job (tools/validate), and these tests only
// check that the page which renders it doesn't fall over.
//
// Run from this directory:
//
//   npm install
//   npx playwright install chromium   # once per Playwright version
//   npm test
//
// Chromium goes to Playwright's usual browser location; set
// PLAYWRIGHT_BROWSERS_PATH if the machine keeps it elsewhere.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
};

// The page fetches seen.json and artists.json relative to itself, so it needs a
// real origin rather than a file:// URL.
async function startServer() {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
    const file = join(REPO_ROOT, path === "/" ? "index.html" : path);
    if (!file.startsWith(REPO_ROOT)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

const iso = daysFromToday => {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
};

// Dates are relative to the run so the fixture never ages out of the page's
// "today or later" filter.
const PAST = iso(-30);
const SOON = iso(30);
const LATER = iso(400);

const FIXTURE_ARTISTS = {
  artists: [
    { slug: "fischer", name: "Julia Fischer", instruments: ["violin", "piano"] },
    { slug: "scheps", name: "Olga Scheps", instruments: ["piano"] },
  ],
};

// One favorite the fixture programmes play, one named only by a row whose
// pieces are the string form (which must never match), and one nothing plays.
const FIXTURE_FAVORITES = {
  favorites: [
    {
      slug: "brahms-violin-concerto",
      title: "Brahms — Violin Concerto in D major, Op. 77",
      patterns: [["brahms", "violin concerto"], ["brahms", "op 77"]],
    },
    { slug: "mozart-any", title: "Anything by Mozart", patterns: [["mozart"]] },
    {
      slug: "chopin-ballade-1",
      title: "Chopin — Ballade No. 1 in G minor, Op. 23",
      patterns: [["chopin", "ballade", "no 1"]],
    },
  ],
};

// Kempen has a German concert in the fixture; Berlin is there too, to show a
// Berlin card never gets a train time even when the file has one for it.
// 328 minutes is shown rounded to five: "5h 30m".
const FIXTURE_TRAVEL = {
  cities: [
    {
      city: "Kempen",
      station: { name: "Kempen (Niederrhein)", eva: "8000409" },
      train: {
        query: "Kempen, Germany", minutes: 328, route: "Train via Wolfsburg",
        carriers: ["Deutsche Bahn Intercity (DB IC)", "Deutsche Bahn Regio (DB Regional)"], checked: PAST,
      },
    },
    {
      city: "Berlin",
      station: { name: "Berlin Hbf", eva: "8011160" },
      train: { query: "Berlin, Germany", minutes: 10, route: "Train", carriers: ["S-Bahn Berlin"], checked: PAST },
    },
  ],
};

const FIXTURE_CONCERTS = {
  concerts: [
    {
      id: `fischer|${SOON}|berlin`,
      artist: "Julia Fischer",
      date: SOON,
      city: "Berlin",
      country: "Germany",
      venue: "Philharmonie",
      program: "Berliner Philharmoniker",
      pieces: ["Brahms Violin Concerto in D major, Op. 77"],
      instruments: ["violin"],
      location_tag: "berlin",
      source_url: "https://www.juliafischer.com/en/events",
      detail_url: "https://example.org/philharmonie-event",
      first_seen: PAST,
    },
    {
      id: `scheps|${LATER}|kempen`,
      artist: "Olga Scheps",
      date: LATER,
      city: "Kempen",
      country: "Germany",
      venue: null,
      program: null,
      pieces: "Programme not announced",
      location_tag: "germany",
      source_url: "https://www.olgascheps.com/konzerte",
      first_seen: PAST,
    },
    {
      id: `fischer|${LATER}|vienna`,
      artist: "Julia Fischer",
      date: LATER,
      city: "Vienna",
      country: "Austria",
      venue: "Musikverein",
      program: null,
      pieces: "Composers only: Mozart",
      location_tag: "europe",
      source_url: "https://bachtrack.com/performer/julia-fischer",
      status: "cancelled",
      status_note: "Musikverein: the concert is cancelled due to illness.",
      first_seen: PAST,
    },
    {
      id: `scheps|${PAST}|hamburg`,
      artist: "Olga Scheps",
      date: PAST,
      city: "Hamburg",
      country: "Germany",
      venue: "Elbphilharmonie",
      program: null,
      pieces: "Programme not announced",
      location_tag: "germany",
      source_url: "https://www.olgascheps.com/konzerte",
      first_seen: PAST,
    },
  ],
};

let browser;
let origin;
let server;

before(async () => {
  browser = await chromium.launch();
  ({ server, origin } = await startServer());
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
});

// Opens index.html and returns the page plus everything it complained about.
// `data` swaps in fixture JSON; omit it to exercise the checked-in dataset.
// `query` is appended to the page URL, e.g. "?theme=calendar".
async function open(data = null, query = "") {
  const page = await browser.newPage();
  const errors = [];
  page.on("console", msg => msg.type() === "error" && errors.push(msg.text()));
  page.on("pageerror", err => errors.push(String(err)));

  // The webfonts are decoration and the tests shouldn't depend on reaching
  // Google, so they are answered locally with an empty stylesheet.
  await page.route("https://fonts.*/**", route =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }));

  if (data) {
    await page.route("**/seen.json", route =>
      route.fulfill({ json: data.concerts ?? FIXTURE_CONCERTS }));
    await page.route("**/artists.json", route =>
      route.fulfill({ json: data.artists ?? FIXTURE_ARTISTS }));
    await page.route("**/favorites.json", route =>
      route.fulfill({ json: data.favorites ?? FIXTURE_FAVORITES }));
    await page.route("**/travel.json", route =>
      route.fulfill({ json: data.travel ?? FIXTURE_TRAVEL }));
  }

  await page.goto(origin + "/" + query, { waitUntil: "networkidle" });
  return { page, errors };
}

describe("the concert page", () => {
  test("renders the checked-in dataset without erroring", async () => {
    const { page, errors } = await open();

    assert.equal(await page.title(), "Upcoming Concerts");
    assert.deepEqual(errors, []);
    // A dataset whose dates have all passed is legitimate, so the count is not
    // asserted — only that the page reported one instead of failing. The
    // favorites clause is likewise optional: whether the real dataset happens
    // to play one today is not this suite's business.
    assert.match(
      await page.locator("#subtitle").innerText(),
      /^\d+ upcoming concerts?( · \d+ with a favorite)?$/);
    await page.close();
  });

  test("lists upcoming concerts and leaves past ones out", async () => {
    const { page, errors } = await open({});

    assert.equal(await page.locator(".card").count(), 3);
    assert.equal(await page.locator("#subtitle").innerText(), "3 upcoming concerts · 1 with a favorite");
    assert.ok(await page.locator(".month-heading").count() >= 1);

    const text = await page.locator("#main").innerText();
    assert.match(text, /Julia Fischer/);
    assert.match(text, /Philharmonie/);
    assert.match(text, /Brahms Violin Concerto in D major, Op. 77/);
    assert.doesNotMatch(text, /Elbphilharmonie/);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("marks a concert that has been called off", async () => {
    const { page, errors } = await open({});

    const flagged = page.locator(".card.flagged");
    assert.equal(await flagged.count(), 1);
    assert.match(await flagged.innerText(), /cancelled due to illness/i);
    // The label is upper-cased in CSS, so match it case-insensitively.
    assert.match(await flagged.locator(".tag.status").innerText(), /^cancelled$/i);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("populates its filters and narrows the list", async () => {
    const { page, errors } = await open({});

    await page.selectOption("#artistFilter", "Olga Scheps");
    assert.equal(await page.locator(".card").count(), 1);
    assert.match(await page.locator(".card").innerText(), /Kempen/);

    // The instrument control appears only because the roster loaded and names
    // an artist who plays more than one.
    await page.selectOption("#artistFilter", "");
    assert.equal(await page.locator("#instrumentFilter").isHidden(), false);
    // Violin keeps both Fischer dates — one bills the violin outright, the
    // other states no instrument and so counts for everything she plays — and
    // drops the pianist.
    await page.selectOption("#instrumentFilter", "violin");
    assert.equal(await page.locator(".card").count(), 2);
    assert.doesNotMatch(await page.locator("#main").innerText(), /Kempen/);

    await page.selectOption("#instrumentFilter", "");
    await page.selectOption("#countryFilter", "Austria");
    assert.equal(await page.locator(".card").count(), 1);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("marks the works on the favorites list", async () => {
    const { page, errors } = await open({});

    const starred = page.locator(".card.favorite");
    assert.equal(await starred.count(), 1);
    assert.match(await starred.innerText(), /Julia Fischer/);
    assert.match(await starred.locator(".tag.favorite").innerText(), /Brahms — Violin Concerto in D major, Op\. 77/);

    // The individual work is marked, not the whole programme.
    assert.equal(await page.locator(".piece.favorite").count(), 1);
    assert.match(await page.locator(".piece.favorite").innerText(), /Brahms Violin Concerto/);
    assert.match(
      await page.locator(".piece.favorite").getAttribute("title"),
      /Brahms — Violin Concerto in D major, Op\. 77/);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // "Composers only: Mozart" says the works are unknown. Reading a favorite
  // out of it would turn "we don't know" into "your piece is on the bill".
  test("never reads a favorite out of an unannounced programme", async () => {
    const { page, errors } = await open({});

    await page.selectOption("#favoriteFilter", "mozart-any");
    assert.equal(await page.locator(".card").count(), 0);
    assert.match(await page.locator(".empty").innerText(), /No upcoming concerts match/);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("Classic features an upcoming favorite and follows the current filters", async () => {
    const cancelled = {
      ...FIXTURE_CONCERTS.concerts[0], id: "cancelled-favorite", date: iso(1),
      venue: "Earlier venue", status: "cancelled", status_note: "Concert called off",
    };
    const { page, errors } = await open({ concerts: { concerts: [cancelled, ...FIXTURE_CONCERTS.concerts] } });
    const feature = page.getByRole("region", { name: /Next favorite work.*Brahms/ });
    const flagged = page.locator(".card.flagged.favorite");
    assert.equal(await flagged.evaluate(el => getComputedStyle(el).borderInlineStartWidth), "3px");
    assert.equal(await flagged.evaluate(el => getComputedStyle(el).borderInlineStartColor),
      await flagged.locator(".tag.status").evaluate(el => getComputedStyle(el).backgroundColor));
    assert.match(await feature.locator("h2").innerText(), /Brahms Violin Concerto/);
    assert.match(await feature.innerText(), /Philharmonie/);
    await page.selectOption("#artistFilter", "Olga Scheps");
    assert.equal(await feature.isHidden(), true);
    await page.click("#clearFilters");
    assert.equal(await feature.isVisible(), true);
    await page.selectOption("#themePicker", "poster");
    const poster = page.locator("#posterFeature");
    assert.match(await poster.innerText(), /Julia Fischer/);
    assert.equal(await poster.locator("time").getAttribute("datetime"), SOON);
    await page.fill("#searchBox", "no matching concert");
    assert.equal(await poster.isHidden(), true);
    assert.equal(await feature.isHidden(), true);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test("filters by favorite work", async () => {
    const { page, errors } = await open({});

    assert.equal(await page.locator("#favoriteFilter").isHidden(), false);

    await page.selectOption("#favoriteFilter", "*");
    assert.equal(await page.locator(".card").count(), 1);
    assert.equal(await page.locator("#subtitle").innerText(), "1 upcoming concert · 1 with a favorite");

    await page.selectOption("#favoriteFilter", "brahms-violin-concerto");
    assert.equal(await page.locator(".card").count(), 1);

    // A favorite nothing on the calendar plays is still offered — that it
    // narrows to nothing is the answer.
    await page.selectOption("#favoriteFilter", "chopin-ballade-1");
    assert.equal(await page.locator(".card").count(), 0);

    assert.match(await page.locator("#filterSummary").innerText(), /0 concerts · Chopin/);
    await page.locator("#clearFilters").focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("#filterState").isHidden(), true);
    assert.equal(await page.locator("#artistFilter").evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator(".card").count(), 3);
    await page.waitForFunction(() => document.getElementById("filterAnnouncement").textContent === "3 concerts");

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("shows the train time from Berlin on a German card, never on a Berlin one", async () => {
    const { page, errors } = await open({});

    const time = page.locator(".travel .time");
    assert.equal(await time.count(), 1);
    assert.equal(await time.innerText(), "≈ 5h 30m by train from Berlin");
    assert.match(await time.getAttribute("title"), /Train via Wolfsburg, 328 min/);
    const kempen = page.locator(".card", { hasText: "Kempen" });
    assert.equal(await kempen.locator(".travel .time").count(), 1);
    // One of its two operators runs ICE/IC, so the route earns no badge.
    assert.equal(await page.locator(".travel .dticket").count(), 0);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // A Deutschlandticket ends at the border and the station list is Germany's,
  // so a card abroad gets the time alone, whatever its entry carries.
  test("shows the train time on a card abroad, without badge or link", async () => {
    const travel = {
      cities: [{
        city: "Vienna",
        station: { name: "Kempen (Niederrhein)", eva: "8000409" },
        train: {
          query: "Vienna, Austria", minutes: 550, route: "Train",
          carriers: ["Deutsche Bahn Regio (DB Regional)"], checked: PAST,
        },
      }],
    };
    const { page, errors } = await open({ travel });

    const vienna = page.locator(".card", { hasText: "Vienna" });
    assert.equal(await vienna.locator(".travel .time").innerText(), "≈ 9h 10m by train from Berlin");
    assert.equal(await page.locator(".travel .dticket").count(), 0);
    assert.equal(await page.locator("a.dticket-link").count(), 0);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // The reader can't drive, so the quickest drive is passed over for the
  // quickest route that needs none.
  test("says so when Rome2Rio listed no train route, and offers the quickest without driving", async () => {
    const travel = {
      cities: [{
        city: "Vienna",
        no_train: {
          query: "Vienna, Austria",
          routes: [
            { name: "Drive", minutes: 200, carriers: [] },
            { name: "Fly to Vienna Airport, bus", minutes: 314, carriers: ["Wizz Air", "Vienna Airport Lines"] },
            { name: "Bus, car ferry", minutes: 4649, carriers: ["FlixBus", "Fred Olsen"] },
          ],
          checked: PAST,
        },
      }],
    };
    const { page, errors } = await open({ travel });

    const note = page.locator(".card", { hasText: "Vienna" }).locator(".travel .no-train");
    assert.equal(await note.innerText(), "✕ No train route listed · ≈ 5h 15m by plane + bus from Berlin");
    const title = await note.getAttribute("title");
    assert.match(title, /It listed: Drive \(3h 20m\); Fly to Vienna Airport, bus \(5h 15m\); Bus, car ferry \(77h 30m\)\./);
    assert.match(title, /top four routes/);
    assert.equal(await page.locator(".travel .time").count(), 0);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // Past eight hours a train is no longer the obvious way to go, so the card
  // also offers the quickest route without driving, if it saves two hours.
  test("offers a quicker route beside a train of more than eight hours", async () => {
    const others = [
      { name: "Fly", minutes: 241, carriers: ["Austrian Airlines"] },
      { name: "Drive", minutes: 200, carriers: [] },
      { name: "Bus", minutes: 579, carriers: ["FlixBus"] },
    ];
    const entry = minutes => ({
      cities: [{ city: "Vienna", train: { query: "Vienna, Austria", minutes, route: "Train", carriers: ["ČD"], others, checked: PAST } }],
    });

    let { page, errors } = await open({ travel: entry(519) });
    const line = page.locator(".card", { hasText: "Vienna" }).locator(".travel");
    assert.equal(await line.innerText(), "≈ 8h 40m by train from Berlin · ≈ 4h by plane");
    assert.match(await line.locator(".quicker").getAttribute("title"), /Fly, 241 min/);
    assert.deepEqual(errors, []);
    await page.close();

    // Eight hours or under: the train alone.
    ({ page, errors } = await open({ travel: entry(480) }));
    assert.equal(await page.locator(".travel .quicker").count(), 0);
    assert.deepEqual(errors, []);
    await page.close();

    // Long, but the alternative saves under two hours: the train alone.
    const close = { cities: [{ city: "Vienna", train: { query: "Vienna, Austria", minutes: 500, route: "Train", carriers: ["ČD"],
      others: [{ name: "Bus", minutes: 458, carriers: ["FlixBus"] }], checked: PAST } }] };
    ({ page, errors } = await open({ travel: close }));
    assert.equal(await page.locator(".travel .quicker").count(), 0);
    assert.deepEqual(errors, []);
    await page.close();

    // A quicker route that is itself mostly train is the one step 6a passed
    // over, not an alternative: the train alone.
    const mixed = { cities: [{ city: "Vienna", train: { query: "Vienna, Austria", minutes: 2289, route: "Train, night train", carriers: ["ÖBB"],
      others: [{ name: "Train, bus", minutes: 1943, carriers: ["ÖBB", "Alpar Turizm"] }], checked: PAST } }] };
    ({ page, errors } = await open({ travel: mixed }));
    assert.equal(await page.locator(".travel .quicker").count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });

  // tools/validate requires `others` past the same eight hours after which
  // the page offers a quicker route; the shared fixture holds them together.
  test("uses the long-train threshold the validator uses", async () => {
    const { page, errors } = await open({});
    const fixture = JSON.parse(
      await readFile(join(REPO_ROOT, "tools", "validate", "testdata", "long-train.json"), "utf8"));
    assert.equal(await page.evaluate(() => LONG_TRAIN_MINUTES), fixture.long_train_minutes);
    assert.deepEqual(errors, []);
    await page.close();
  });

  // The page and tools/validate each read a route's name for its legs; the
  // shared fixture holds them to the same answers.
  test("reads route names exactly as the validator does", async () => {
    const { page, errors } = await open({});
    const { routes } = JSON.parse(
      await readFile(join(REPO_ROOT, "tools", "validate", "testdata", "routes.json"), "utf8"));
    assert.ok(routes.length > 0);

    const read = await page.evaluate(
      names => names.map(name => ({ name, train_based: mostlyTrain(name), all_train: allTrain(name) })),
      routes.map(r => r.name));
    assert.deepEqual(read, routes);

    // Every mode the page knows needs a case, so that a mode added here alone
    // meets the validator's reader in the Go tests.
    const modes = await page.evaluate(() => [...RAIL_MODES, ...LEG_LABELS.map(([mode]) => mode)]);
    const legs = routes.flatMap(r => r.name.split(",").map(seg => seg.trim().toLowerCase()));
    assert.deepEqual(modes.filter(mode => !legs.some(leg => leg === mode || leg.startsWith(mode + " "))), []);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // A route the page can't read may be a drive, or a rail route under
  // another name, so it is never the alternative offered.
  test("never offers a route with a leg it cannot read", async () => {
    const unread = [
      { name: "Train, hovercraft", minutes: 200, carriers: ["Hoverspeed"] },
      { name: "Car", minutes: 150, carriers: [] },
    ];
    const bus = { name: "Bus", minutes: 300, carriers: ["FlixBus"] };
    for (const [travel, selector, expected] of [
      [{ cities: [{ city: "Vienna", train: { query: "Vienna, Austria", minutes: 550, route: "Train", carriers: ["ČD"],
        others: unread, checked: PAST } }] }, ".travel .quicker", null],
      [{ cities: [{ city: "Vienna", train: { query: "Vienna, Austria", minutes: 550, route: "Train", carriers: ["ČD"],
        others: [...unread, bus], checked: PAST } }] }, ".travel .quicker", "≈ 5h by bus"],
      [{ cities: [{ city: "Vienna", no_train: { query: "Vienna, Austria", routes: [...unread, bus], checked: PAST } }] },
        ".travel .no-train", "✕ No train route listed · ≈ 5h by bus from Berlin"],
    ]) {
      const { page, errors } = await open({ travel });
      await page.locator(".travel").first().waitFor();
      if (expected === null) assert.equal(await page.locator(selector).count(), 0);
      else assert.equal(await page.locator(selector).first().innerText(), expected);
      assert.deepEqual(errors, []);
      await page.close();
    }
  });

  test("names the modes of a route that is mostly but not only train", async () => {
    const travel = {
      cities: [{
        city: "Kempen",
        train: {
          query: "Kempen, Germany", minutes: 328, route: "Train via Wolfsburg, Hauptbahnhof, bus",
          carriers: ["Deutsche Bahn Intercity (DB IC)", "Autokraft"], checked: PAST,
        },
      }],
    };
    const { page, errors } = await open({ travel });

    assert.equal(await page.locator(".travel .time").innerText(), "≈ 5h 30m by train + bus from Berlin");

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("marks a fastest route that is regional only", async () => {
    const travel = {
      cities: [{
        city: "Kempen",
        train: {
          query: "Kempen, Germany", minutes: 150, route: "Train",
          carriers: ["Deutsche Bahn Regio (DB Regional)", "RheinRuhrBahn"], checked: PAST,
        },
      }],
    };
    const { page, errors } = await open({ travel });

    assert.equal(await page.locator(".travel .dticket").count(), 1);
    assert.match(await page.locator(".card", { hasText: "Kempen" }).innerText(), /✓ Deutschlandticket/);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // bahn.de needs the destination's station number, so the link comes from
  // the entry's station — never on a Berlin or foreign card, and only there.
  test("links a German card with a station to a Deutschlandticket search for the concert day", async () => {
    const { page, errors } = await open({});

    const links = page.locator("a.dticket-link");
    assert.equal(await links.count(), 1);
    const href = await links.getAttribute("href");
    assert.ok(href.startsWith("https://int.bahn.de/en/buchung/fahrplan/suche#"), href);
    const params = new URLSearchParams(href.split("#")[1]);
    assert.equal(params.get("zo"), "Kempen (Niederrhein)");
    assert.equal(params.get("zoei"), "8000409");
    assert.equal(params.get("zoid"), "A=1@O=Kempen (Niederrhein)@L=8000409@");
    assert.equal(params.get("hd"), `${LATER}T18:00:00`);
    assert.equal(params.get("dltv"), "true");
    // bahn.de drops the date and product list when these are escaped.
    assert.match(href, /&hd=\d{4}-\d\d-\d\dT18:00:00&/);
    assert.match(href, /&vm=03,04,05,06,07,08,09&/);
    assert.doesNotMatch(href, /\+/);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("gives a German city without a station its time but no link", async () => {
    const travel = { cities: [{ ...FIXTURE_TRAVEL.cities[0], station: undefined }] };
    const { page, errors } = await open({ travel });

    assert.equal(await page.locator(".travel .time").count(), 1);
    assert.equal(await page.locator("a.dticket-link").count(), 0);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // The page highlights favorites and the concert-watch routine alerts on
  // them, from two implementations of one rule (index.html and
  // tools/favorites). This is the fixture that keeps them from drifting: if it
  // fails here, the page and the alerts have started disagreeing about what
  // counts as a favorite.
  test("matches favorites exactly as the Go implementation does", async () => {
    const { page, errors } = await open({});
    const cases = JSON.parse(
      await readFile(join(REPO_ROOT, "tools", "favorites", "testdata", "cases.json"), "utf8"));

    const normalized = await page.evaluate(
      inputs => inputs.map(s => normalizeTitle(s)),
      cases.normalize.map(c => c.in));
    assert.deepEqual(normalized, cases.normalize.map(c => c.out));

    const matched = await page.evaluate(({ favorites, pieces }) => {
      const parsed = parseFavorites(favorites);
      return pieces.map(piece => favoriteHitsIn([piece], parsed).map(h => h.slug));
    }, { favorites: cases.favorites, pieces: cases.match.map(c => c.piece) });
    assert.deepEqual(matched, cases.match.map(c => c.slugs));

    assert.deepEqual(errors, []);
    await page.close();
  });

  // Every theme starts with the same concerts, so each must show every row
  // along with what marks one out: the status of a called-off concert and the
  // starred work.
  test("renders the same concerts in every theme", async () => {
    const { page, errors } = await open({});

    assert.equal(await page.locator("html").getAttribute("data-theme"), "classic");
    const themes = await page.locator("#themePicker option").evaluateAll(opts => opts.map(o => o.value));
    assert.equal(themes.length, 8);
    assert.equal(themes[0], "classic");

    for (const theme of themes) {
      await page.selectOption("#themePicker", theme);
      assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
      assert.equal(await page.locator(".card").count(), 3, theme);
      assert.equal(await page.locator(".card.flagged .tag.status").count(), 1, theme);
      assert.equal(await page.locator(".piece.favorite").count(), 1, theme);
      assert.equal(await page.locator("#subtitle").innerText(), "3 upcoming concerts · 1 with a favorite", theme);
      assert.match(await page.locator("#main").innerText(), /5h 30m/, theme);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of themes) {
      await page.selectOption("#themePicker", theme);
      assert.equal(await page.locator("#concertFilters").evaluate(el => getComputedStyle(el).position),
        theme === "planner" ? "static" : "sticky", theme);
    }

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("Concert Planner surfaces favorites, journey estimates and links before expanding a programme", async () => {
    const { page, errors } = await open({}, "?theme=planner");
    const berlin = page.locator(".planner-card", { hasText: "Philharmonie" });
    const kempen = page.locator(".planner-card", { hasText: "Kempen" });
    const vienna = page.locator(".planner-card", { hasText: "Vienna" });

    assert.equal(await berlin.locator("time").getAttribute("datetime"), SOON);
    assert.match(await berlin.locator(".planner-favorites").innerText(), /Brahms Violin Concerto/);
    assert.equal(await berlin.locator(".planner-journey").innerText(), "Local concert");
    assert.equal(await berlin.getByRole("link", { name: /Details/ }).isVisible(), true);
    assert.equal(await berlin.getByRole("link", { name: /Source/ }).isVisible(), true);

    assert.equal(await berlin.locator(".program").isVisible(), false);
    await berlin.locator("summary").press("Enter");
    assert.equal(await berlin.locator(".program").innerText(), "Berliner Philharmoniker");
    assert.equal(await berlin.locator(".piece.favorite").isVisible(), true);

    assert.match(await kempen.locator(".planner-journey").innerText(), /≈ 5h 30m by train from Berlin/);
    // The journey bar draws the same train time, and only a train time.
    assert.equal(await kempen.locator(".planner-reach").count(), 1);
    assert.equal(await berlin.locator(".planner-reach").count(), 0);
    assert.equal(await vienna.locator(".planner-reach").count(), 0);
    assert.equal(await kempen.getByRole("link", { name: /Deutschlandticket route/ }).isVisible(), true);
    assert.equal(await kempen.getByText("Programme not announced").isVisible(), true);
    assert.equal(await vienna.getByText("Travel time unavailable").isVisible(), true);
    assert.equal(await vienna.getByText(/cancelled due to illness/).isVisible(), true);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test("Concert Planner journey limits compose with the shared filters and apply only in Planner", async () => {
    const data = structuredClone(FIXTURE_TRAVEL);
    // The limit uses the same rounded time as the visible estimate.
    data.cities[0].train.minutes = 242;
    data.cities.push({
      city: "Vienna",
      no_train: {
        query: "Vienna, Austria", checked: PAST,
        routes: [{ name: "Fly", minutes: 180, carriers: ["Austrian Airlines"] }],
      },
    });
    const { page, errors } = await open({ travel: data }, "?theme=planner");
    const limit = page.getByRole("combobox", { name: /maximum train-based travel time/i });
    const berlin = page.getByRole("button", { name: "In Berlin" });
    const cities = () => page.locator(".planner-card .place").allTextContents();

    assert.equal((await cities()).length, 3);
    assert.equal(await page.getByText(/No train route listed/).isVisible(), true);
    await limit.selectOption("240");
    assert.deepEqual(await cities(), ["Berlin · Philharmonie · Germany", "Kempen · Germany"]);
    await page.selectOption("#favoriteFilter", "*");
    assert.deepEqual(await cities(), ["Berlin · Philharmonie · Germany"]);
    await page.selectOption("#favoriteFilter", "");

    await berlin.click();
    assert.equal(await berlin.getAttribute("aria-pressed"), "true");
    assert.equal(await limit.inputValue(), "");
    assert.deepEqual(await cities(), ["Berlin · Philharmonie · Germany"]);
    assert.match(await page.locator("#filterSummary").innerText(), /In Berlin/);
    await page.click("#clearFilters");
    assert.equal(await berlin.getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator("#filterState").isHidden(), true);
    assert.equal((await cities()).length, 3);

    await page.fill("#searchBox", "Kempen");
    await limit.selectOption("240");
    assert.match(await page.locator("#filterSummary").innerText(), /1 concert · Search “Kempen” · From Berlin: Up to 4h/);
    assert.deepEqual(await cities(), ["Kempen · Germany"]);
    await page.click("#clearFilters");
    assert.equal(await page.locator("#searchBox").inputValue(), "");
    assert.equal(await limit.inputValue(), "");
    assert.equal(await page.locator("#filterState").isHidden(), true);
    assert.equal((await cities()).length, 3);

    await limit.selectOption("120");
    assert.equal(await berlin.getAttribute("aria-pressed"), "false");
    assert.deepEqual(await cities(), ["Berlin · Philharmonie · Germany"]);

    await page.selectOption("#themePicker", "classic");
    assert.equal(await limit.isVisible(), false);
    assert.equal(await page.locator(".card").count(), 3);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test("Concert Planner compares complete programmes by artist and omits changed concerts", async () => {
    const [mainConcert, otherConcert] = FIXTURE_CONCERTS.concerts;
    const berlin = { ...mainConcert, pieces: [...mainConcert.pieces, "Schubert: Symphony No. 5"] };
    const repeat = (city, overrides = {}) => ({
      ...berlin, id: `fischer|${LATER}|${city}`, date: LATER, city, location_tag: "germany", venue: null,
      pieces: ["schubert: symphony no 5", "Brahms: Violin Concerto in D major, Op. 77"], ...overrides,
    });
    const olga = { ...otherConcert, pieces: ["Chopin: Piano Concerto No. 1"] };
    const concerts = { concerts: [
      berlin, repeat("Dresden"), repeat("Hamburg"), repeat("Leipzig"),
      repeat("Bonn", { status: "cancelled" }), repeat("Cologne", { pieces: mainConcert.pieces }),
      olga, { ...olga, id: `scheps|${LATER}|hannover`, city: "Hannover" },
    ] };
    const { page, errors } = await open({ concerts }, "?theme=planner");
    const comparison = page.getByRole("region", { name: "Compare performances" });
    const picker = comparison.getByRole("combobox", { name: "Programme to compare" });

    assert.equal(await comparison.isVisible(), true);
    assert.equal(await picker.locator("option").count(), 2);
    assert.equal(await comparison.getByRole("heading", { name: "Julia Fischer" }).isVisible(), true);
    assert.match(await comparison.locator(".planner-compare-work .favorite").innerText(), /Brahms/);
    assert.deepEqual(await comparison.locator(".planner-ticket h4:visible").allTextContents(), ["Berlin", "Dresden", "Hamburg"]);

    const works = comparison.locator(".planner-compare-work ul");
    const worksToggle = comparison.locator(".planner-compare-work summary");
    await page.setViewportSize({ width: 390, height: 844 });
    await works.waitFor({ state: "hidden" });
    // Folded away, the works still announce the favorite among them.
    assert.match(await worksToggle.innerText(), /^Listed works\s+·\s+2\s+·\s+★\s+1 favorite$/);
    const firstTicket = await comparison.locator(".planner-ticket").first().boundingBox();
    const toggle = await worksToggle.boundingBox();
    assert.ok(firstTicket && toggle && firstTicket.y < toggle.y);
    await worksToggle.press("Enter");
    await works.waitFor({ state: "visible" });
    await worksToggle.press("Enter");
    await works.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1280, height: 720 });
    await works.waitFor({ state: "visible" });
    assert.equal(await worksToggle.isVisible(), false);

    await comparison.getByText("Show 1 more date").click();
    assert.deepEqual(await comparison.locator(".planner-ticket h4:visible").allTextContents(), ["Berlin", "Dresden", "Hamburg", "Leipzig"]);

    // The second programme can be reached from its concert, even with filters set.
    await page.selectOption("#artistFilter", "Olga Scheps");
    const hannoverCompare = page.locator(".planner-card", { hasText: "Hannover" }).getByText(/Compare dates/);
    assert.match(await hannoverCompare.innerText(), /^Compare dates\s+2$/);
    await hannoverCompare.click();
    assert.equal(await comparison.getByRole("heading", { name: "Olga Scheps" }).isVisible(), true);
    assert.deepEqual(await comparison.locator(".planner-ticket h4").allTextContents(), ["Kempen", "Hannover"]);
    await picker.selectOption("0");
    assert.equal(await comparison.getByRole("heading", { name: "Julia Fischer" }).isVisible(), true);
    assert.equal(await page.locator(".planner-card").count(), 2);

    await page.selectOption("#themePicker", "classic");
    assert.equal(await comparison.isVisible(), false);
    assert.deepEqual(errors, []);
    await page.close();
  });

  test("narrows the list to a day picked on the calendar", async () => {
    const { page, errors } = await open({}, "?theme=calendar");

    assert.equal(await page.locator("#viz").isHidden(), false);
    await page.click(`[data-day="${SOON}"]`);
    assert.equal(await page.locator(".card").count(), 1);
    assert.match(await page.locator(".card").innerText(), /Philharmonie/);

    await page.click("[data-cal-clear]");
    assert.equal(await page.locator(".card").count(), 3);

    await page.click(`[data-day="${SOON}"]`);
    await page.click(`[data-day="${LATER}"]`, { modifiers: ["Shift"] });
    const range = await page.locator(".cal-selection strong").innerText();
    assert.match(range, / – /);
    assert.equal(await page.locator("#filterSummary").innerText(), `3 concerts · ${range}`);
    await page.click("#clearFilters");
    assert.equal(await page.locator(".cal-day.sel").count(), 0);
    assert.equal(await page.locator("[data-cal-clear]").count(), 0);
    assert.equal(await page.locator("#filterState").isHidden(), true);
    assert.equal(await page.locator(".card").count(), 3);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("draws one lane per rostered artist and one dot per concert", async () => {
    const { page, errors } = await open({}, "?theme=lanes");

    assert.equal(await page.locator(".lane-track").count(), FIXTURE_ARTISTS.artists.length);
    assert.equal(await page.locator(".lane-dot").count(), 3);
    await page.selectOption("#artistFilter", "Olga Scheps");
    assert.equal(await page.locator(".lane-dot").count(), 1);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("leaves out every concert by an artist the roster no longer tracks", async () => {
    const artists = {
      artists: FIXTURE_ARTISTS.artists.map(a => a.slug === "scheps" ? { ...a, tracked: false } : a),
    };
    const { page, errors } = await open({ artists }, "?theme=lanes");

    assert.equal(await page.locator(".card").count(), 2);
    assert.doesNotMatch(await page.locator("#main").innerText(), /Olga Scheps|Kempen/);
    assert.deepEqual(
      await page.locator("#artistFilter option").allInnerTexts(), ["All artists", "Julia Fischer"]);
    assert.equal(await page.locator(".lane-track").count(), 1);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("searches, and says so when nothing matches", async () => {
    const { page, errors } = await open({});

    await page.fill("#searchBox", "-?");
    assert.equal(await page.locator(".card").count(), 3);
    assert.equal(await page.locator("#filterState").isHidden(), true);

    await page.fill("#searchBox", "kempen");
    assert.equal(await page.locator(".card").count(), 1);
    assert.equal(await page.locator("#filterSummary").innerText(), "1 concert · Search “kempen”");
    await page.waitForFunction(() =>
      document.getElementById("filterAnnouncement").textContent === "1 concert · Search “kempen”");

    await page.fill("#searchBox", "no such concert anywhere");
    assert.equal(await page.locator(".card").count(), 0);
    assert.match(await page.locator(".empty").innerText(), /No upcoming concerts match/);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // A search usually names an artist and a place, in whatever order they come
  // to mind, and the two live in different fields.
  test("matches every word of a search, in any order and any field", async () => {
    const { page, errors } = await open({});

    for (const query of ["fischer berlin", "berlin fischer", "philharmonie julia"]) {
      await page.fill("#searchBox", query);
      assert.equal(await page.locator(".card").count(), 1, query);
      assert.match(await page.locator(".card").innerText(), /Philharmonie/, query);
    }
    // Every word must match: the Kempen date is Olga Scheps', not Julia Fischer's.
    await page.fill("#searchBox", "fischer kempen");
    assert.equal(await page.locator(".card").count(), 0);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // The names on this page carry accents an English keyboard doesn't type, so
  // search folds both sides the way favorites are matched.
  test("finds names typed without their accents, and with them", async () => {
    const concerts = {
      concerts: [...FIXTURE_CONCERTS.concerts, {
        id: `duenas|${SOON}|düsseldorf`,
        artist: "María Dueñas",
        date: SOON,
        city: "Düsseldorf",
        country: "Germany",
        venue: "Tonhalle",
        program: null,
        pieces: "Programme not announced",
        location_tag: "germany",
        source_url: "https://www.mariaduenasviolin.com/en/calendar",
        first_seen: PAST,
      }],
    };
    const { page, errors } = await open({ concerts });

    for (const query of ["duenas", "Dueñas", "dusseldorf", "DÜSSELDORF"]) {
      await page.fill("#searchBox", query);
      assert.equal(await page.locator(".card").count(), 1, query);
      assert.match(await page.locator(".card").innerText(), /María Dueñas/, query);
    }
    // An accent typed where the data has none matches too.
    await page.fill("#searchBox", "Musikvérein");
    assert.equal(await page.locator(".card").count(), 1);

    assert.deepEqual(errors, []);
    await page.close();
  });

  // A row reaches the page when a run's PR is merged, often days after its
  // first_seen, so the page marks what this browser hasn't shown before. Loads
  // within an hour are one visit; the helper below ends one by backdating it.
  test("marks concerts that weren't on the page at the last visit", async () => {
    const { page, errors } = await open({});
    const endVisit = () => page.evaluate(() => {
      const seen = JSON.parse(localStorage.getItem("concert-watch-seen"));
      localStorage.setItem("concert-watch-seen", JSON.stringify({ ...seen, at: seen.at - 2 * 60 * 60 * 1000 }));
    });

    // A browser that has never been here has nothing to compare with.
    assert.equal(await page.locator(".tag.new").count(), 0);
    assert.equal(await page.locator("#newFilter").isHidden(), true);

    // Next visit, the dataset has gained a row. Its first_seen is long past
    // on purpose: the mark must not depend on it.
    const added = {
      id: `scheps|${SOON}|leipzig`, artist: "Olga Scheps", date: SOON, city: "Leipzig",
      country: "Germany", venue: "Gewandhaus", program: null, pieces: "Programme not announced",
      location_tag: "germany", source_url: "https://www.olgascheps.com/konzerte", first_seen: PAST,
    };
    await page.route("**/seen.json", route =>
      route.fulfill({ json: { concerts: [...FIXTURE_CONCERTS.concerts, added] } }));
    await endVisit();
    await page.reload({ waitUntil: "networkidle" });

    const fresh = page.locator(".card", { has: page.locator(".tag.new") });
    assert.equal(await fresh.count(), 1);
    assert.match(await fresh.innerText(), /Leipzig/);
    assert.equal(await page.locator("#subtitle").innerText(), "4 upcoming concerts · 1 with a favorite · 1 new");

    assert.equal(await page.locator("#newFilter").isHidden(), false);
    await page.selectOption("#newFilter", "new");
    assert.equal(await page.locator(".card").count(), 1);
    await page.selectOption("#newFilter", "");

    // Every theme shows the mark.
    const themes = await page.locator("#themePicker option").evaluateAll(opts => opts.map(o => o.value));
    for (const theme of themes) {
      await page.selectOption("#themePicker", theme);
      assert.equal(await page.locator(".tag.new").isVisible(), true, theme);
    }
    await page.selectOption("#themePicker", "classic");

    // A reload within the visit keeps the mark...
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator(".tag.new").count(), 1);

    // ...and by the next visit the concert has been seen.
    await endVisit();
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await page.locator(".tag.new").count(), 0);
    assert.equal(await page.locator("#newFilter").isHidden(), true);

    assert.deepEqual(errors, []);
    await page.close();
  });

  test("reports a failure to load seen.json instead of hanging on Loading…", async () => {
    const page = await browser.newPage();
    const crashes = [];
    page.on("pageerror", err => crashes.push(String(err)));
    await page.route("https://fonts.*/**", route =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await page.route("**/seen.json", route => route.fulfill({ status: 500, body: "" }));

    await page.goto(origin, { waitUntil: "networkidle" });

    assert.match(await page.locator("#main").innerText(), /Could not load seen\.json/);
    assert.equal(await page.locator("#subtitle").innerText(), "Error");
    assert.deepEqual(crashes, []);
    await page.close();
  });

  test("still lists concerts when the artist roster is missing", async () => {
    const page = await browser.newPage();
    const crashes = [];
    page.on("pageerror", err => crashes.push(String(err)));
    await page.route("https://fonts.*/**", route =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await page.route("**/seen.json", route => route.fulfill({ json: FIXTURE_CONCERTS }));
    await page.route("**/artists.json", route => route.fulfill({ status: 404, body: "" }));
    await page.route("**/favorites.json", route => route.fulfill({ json: FIXTURE_FAVORITES }));

    await page.goto(origin, { waitUntil: "networkidle" });

    assert.equal(await page.locator(".card").count(), 3);
    // Instrument tags come from the roster telling us the artist plays more
    // than one, so without it the cards simply carry none.
    assert.equal(await page.locator(".tag.instrument").count(), 0);
    assert.deepEqual(crashes, []);
    await page.close();
  });

  test("still lists concerts when the favorites list is missing", async () => {
    const page = await browser.newPage();
    const crashes = [];
    page.on("pageerror", err => crashes.push(String(err)));
    await page.route("https://fonts.*/**", route =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await page.route("**/seen.json", route => route.fulfill({ json: FIXTURE_CONCERTS }));
    await page.route("**/artists.json", route => route.fulfill({ json: FIXTURE_ARTISTS }));
    await page.route("**/favorites.json", route => route.fulfill({ status: 404, body: "" }));

    await page.goto(origin, { waitUntil: "networkidle" });

    // Nothing is starred and the control stays hidden rather than offering a
    // filter with nothing behind it.
    assert.equal(await page.locator(".card").count(), 3);
    assert.equal(await page.locator(".card.favorite").count(), 0);
    assert.equal(await page.locator("#favoriteFilter").isHidden(), true);
    assert.equal(await page.locator("#subtitle").innerText(), "3 upcoming concerts");
    assert.deepEqual(crashes, []);
    await page.close();
  });

  test("still lists concerts when the train times are missing", async () => {
    const page = await browser.newPage();
    const crashes = [];
    page.on("pageerror", err => crashes.push(String(err)));
    await page.route("https://fonts.*/**", route =>
      route.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await page.route("**/seen.json", route => route.fulfill({ json: FIXTURE_CONCERTS }));
    await page.route("**/artists.json", route => route.fulfill({ json: FIXTURE_ARTISTS }));
    await page.route("**/favorites.json", route => route.fulfill({ json: FIXTURE_FAVORITES }));
    await page.route("**/travel.json", route => route.fulfill({ status: 404, body: "" }));

    await page.goto(origin, { waitUntil: "networkidle" });

    assert.equal(await page.locator(".card").count(), 3);
    assert.equal(await page.locator(".travel .time").count(), 0);
    assert.equal(await page.locator("a.dticket-link").count(), 0);
    assert.deepEqual(crashes, []);
    await page.close();
  });
});
