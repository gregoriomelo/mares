# Marés

A minimalist tide web app: the tide right now and for the rest of the day, at the visitor's location or in a city they type.

Live at https://gregoriomelo.github.io/mares/. Every push to `main` is tested and deployed.

It is a static site with no build step and no server. Any static host works, but the browser only shares the visitor's location over HTTPS (or on localhost).

- `npm start` serves it locally.
- `npm test` runs the checks.
- `npm install && npm run data` rebuilds `data/`.

`engine.js` holds the tide maths and city search, `app.js` the screen. Each place uses the nearest tide station. Brazilian ports use the official Marinha do Brasil tables in `data/tables` (2027, and 2026 for Santos). Dates outside a table use a harmonic fit to it, stored in `scripts/brazil.json`. Add the 2028 tables near the end of 2027.

Data licences are listed in `sources.html`. TICON-4 and GeoNames need the credit shown there. Not for navigation.
