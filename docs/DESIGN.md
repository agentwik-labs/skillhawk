# Design principles

For anything under `web/` and `src/prerender*.js`. Change the tokens at the top of the stylesheets, not one-off values.

## The look

- White ground, near-black ink, grey panels, and one accent: signal red `#c41f17`. Red marks the action and the number
  that matters. Don't add a second accent.
- Switzer for text, IBM Plex Mono for commands and output.
- The receipt is the signature: the visitor's own bill, itemised, on a torn-edge slip.

## The page

1. **The product is on the first screen**, as something to use: a command to copy, boxes to tick, seats to change.
2. **One main action per page.** Everything else is a plain link.
3. **Totals move.** When a visitor adds an item or a seat, the bill changes at once, next to the control.
4. **Show real output.** Sample output comes from a real run and is labelled as an example.
5. **Works without JavaScript.** Text, prices and forms are in the pre-rendered HTML.
6. **Phone first check.** No sideways scrolling at 390 px, and every control reachable by keyboard with a visible focus ring.
7. **Motion is optional.** Honour `prefers-reduced-motion`.

## Where styles live

| File | Covers |
|---|---|
| `web/home.css` | the home, pricing, Teams and contact pages, scoped under `.hr-home` |
| `web/landing.css` | landing sections, scoped under `.lp` |
| `web/style.css` | shared colours, type and tables |
| `web/pricing.css` | what pricing, Teams and contact add to `home.css` |
| `src/prerender.js` | writes `static.css` for the pre-rendered pages |
