# FB Social Graph Visualiser

Compare rankings from Facebook page source and CSV files in your browser. The graph shows up to 50 people. The table and the reciprocal ranking check use the full lists.

## Use

Open `index.html` from a local copy or use the [hosted page](https://rareone0602.github.io/fb-social-graph/). The checked-in app runs without an installation.

1. In a desktop browser, view the source of your Facebook page, copy it and paste it into the app. Treat that source as private.
2. Select **Analyse**. Search by name or ID. Use the page controls for longer lists.
3. With permission, import a friend's CSV. Select its encoding first if it uses Big5 or Windows-1252. UTF-8 is the default. For a legacy list without a contributor ID, check the name and ID in the selection dialogue.
4. Select **Clear** when finished. Editing the source or starting another analysis also discards the current results and imports.

## What the numbers mean

The app reads positive values of feature `16173` from bootstrap keyword records. For repeated IDs it keeps the largest valid observation. Scores run from 0 for the smallest observation to 100 for the largest. Equal values share a rank, as in 1, 1, 3. If all observations are equal, everyone scores 100.

The app checks `USER_ID` and `ACCOUNT_ID` across JSON blocks and inline scripts. Analysis stops if the IDs disagree. A bootstrap measurement must also survive conversion to a browser number and back to decimal.

The app parses inline JavaScript without running it. Owner keys and values can use literal strings, decimal integers, templates without substitutions and `+` on those literals for concatenation or exact integer addition. The parser never looks up variables, including local constants. Invalid scripts, owner values supplied by variables or function calls, destructured owners and updates such as `USER_ID++` stop analysis. A computed write such as `config[key] = value` also stops analysis because it could hide an owner field. Ordinary reads such as `config[key]` are allowed.

The same checks apply to writes through `Reflect` and `Object`, including `call`, `apply` and `bind`. The parser needs literal entry lists, source objects and property descriptors to verify these writes. It also stops if a call, variable or array contains a loose owner key such as `"USER_ID"` that it cannot match to a verified write or a read.

The flag is a local heuristic. It is set when feature `16174` exceeds half of `16173` plus 0.4. A missing measurement gives **Unknown**. The fraction counts only measured flags. If there are no usable bootstrap observations after removing the account itself, the app uses the order of unique inbox contacts. These scores describe position alone. The raw feature and flag are then unavailable.

The meanings of these features are unverified. A rank cannot establish friendship, profile visits, messaging activity or how Facebook orders its feed.

**Reciprocal first place** asks whether your unique first choice ranks your account first too. IDs decide the match. A different winner gives **No**. Missing evidence, tied winners, inferred identities and old projected rankings give **Insufficient evidence**. The result describes the supplied lists. The app cannot check whether a contributor omitted rows.

## Privacy and sharing

The hosted page requests its own static files at startup. The local copy also works offline. Parsing, searching, rendering and export make no network requests. The app reads JSON as text, ignores source image and link URLs, and builds profile links only from numeric IDs. Opening a profile visits Facebook.

Only the language preference uses local storage. Light or dark follows your system. Each analysis gets a new worker. Clear terminates it, closes the dialogue and discards the current graph, pending captures and imported rankings. It cannot recall an image already handed to a share sheet or remove files or clipboard contents.

- **Export my CSV** writes only your ranking.
- **Export all rankings** also includes imported relationships, including people outside the displayed graph. Check consent before redistributing a file.
- **Share graph** creates a PNG with visible names and links, and a line saying what the scores cannot prove. It tries the native share sheet, the clipboard and then a download. Cancelling the share sheet ends the action.

## CSV format

Exports use UTF-8, CRLF record endings and CSV quoting. Names may contain commas, quotes, line breaks and surrounding spaces. The app preserves string IDs and writes measured values without display rounding. Import ID columns as text in spreadsheet software to retain leading zeros and long IDs. The `escaped-v1` marker lets the app reverse the protective apostrophe added to formula-like names and names beginning with an apostrophe.

Each row records a directed pair. `Scope` distinguishes owner and imported rows. `Origin` identifies bootstrap observations, inbox positions, ordinary CSV, legacy profiles or older projected rows. `Identity` distinguishes supplied IDs from legacy name matches. Blank measurements stay blank. Scores must be finite decimals between 0 and 100. Ranks belong to each contributor. For entirely unranked lists the app uses raw values when available throughout, then scores when available throughout.

The app compares the original decimal values when ranking CSV rows and checking for conflicts. A rank must be a positive integer no greater than 9,007,199,254,740,991. If duplicate rows differ only by a blank rank, the explicit rank wins in either order. Conflicting explicit ranks, conflicting measurements and malformed records reject the entire file.

Older edge lists and profile lists with an optional `# Exported-By` line are supported. Only a legacy profile without an ID can match by an unambiguous name. An unfamiliar ID stays separate, even if its name matches. The app skips duplicates, self-loops and rows from the current account. Remove the contributor before importing a replacement ranking.

## Development

Use Node.js 24. The test suite uses synthetic fixtures. The Chrome check stores its profile and downloads in the system temporary directory, serves only static assets on loopback and closes the server before analysis. Set `CHROME` to override the default `google-chrome` executable.

```sh
npm ci
npm test
npm run smoke
```

Edit the source in `js/`. To regenerate the committed `dist/app.js`, run `npm run build`. The build uses esbuild only during development. It embeds the worker code so every analysis can start a fresh worker without fetching scripts. The tests rebuild in memory and compare every byte with the shipped bundle.

The page is on the ruled sheet of phy's [style kit](https://github.com/rareone0602/phy_friends/tree/main/lib/style/site). `css/notebook.css` and `css/pencil.css` are the kit's files at `c6ba51c`, unedited except for the path to Shantell Sans. The page's own rules are in `css/style.css`. The kit draws its pencil marks with `data:` SVGs, so the content security policy allows `data:` for images and nothing else. `graphite.js` sets an inline style, which the policy blocks, so `index.html` contains its filter instead.

[Mike Bostock's D3 7.9.0](vendor/LICENSE-D3) comes from the npm distribution. [Shantell Sans](vendor/OFL-ShantellSans.txt) is the Latin subset from phy's style kit. [Iansui](fonts/OFL-Iansui.txt), by ButTaiwan, sets the Chinese and is also a subset. The offline worker bundles [Acorn 8.17.0](vendor/LICENSE-Acorn) from the npm package's unmodified `dist/acorn.mjs`. The sources and licences are in `vendor/` and `fonts/`.

Thanks to Yuda and [GANSOONLEE](https://github.com/GANSOONLEE) for testing.
