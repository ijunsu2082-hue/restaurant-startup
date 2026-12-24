# Fourtop

Fourtop turns the security cameras a restaurant already has into a live floor plan.

- **Green** is a free table. **Red** is a seated table with a running timer. **Amber** needs clearing.
- Guests seated for 5 minutes with no waiter raise an alert that names the table.
- A table that guests have left and nobody has cleared raises another.
- When there is a line at the door, each party is matched to the table expected to free up first.
- At the end of the week, managers see peak hours and how many waiters each hour needs.

"Fourtop" is restaurant slang for a table that seats four.

## What is here

| Page | What it shows |
| --- | --- |
| `/` | The landing page. Scrolling turns the camera footage into the floor plan. |
| `/demo` | A simulated evening in a 3D restaurant, seen from above, as a floor plan or through three security cameras, with alerts, the line at the door and a weekly report. |

**Everything on the website is simulated.** No real video or detection model runs in the browser.

## Run the website

Needs Node 22 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5173.

```bash
npm test        # simulation tests
npm run build   # type check and production build into dist/
```

The site is a single-page app, so a host must send every path to `index.html`.

## Code

| Folder | What |
| --- | --- |
| `src/sim` | The simulated restaurant: guests, staff, tables, alerts and the weekly report |
| `src/scene` | The 3D room, camera views and detection boxes (three.js) |
| `src/demo` | The live dashboard |
| `src/landing` | The landing page |
| `docs/PLAN.md` | Product, design rules and how the parts fit together |
