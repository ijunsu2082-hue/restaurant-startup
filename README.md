# SeatSync

SeatSync turns the security cameras a restaurant already has into a live floor plan.

- **Green** is a free table. **Red** is a seated table with a running timer. **Amber** needs clearing.
- Guests seated for 5 minutes with no waiter raise an alert that names the table.
- A table that guests have left and nobody has cleared raises another.
- When there is a line at the door, each party is matched to the table expected to free up first.
- At the end of the week, managers see peak hours and how many waiters each hour needs.

## What is here

| Page | What it shows |
| --- | --- |
| `/` | The landing page. Scrolling turns the camera footage into the floor plan. |
| `/demo` | A simulated evening in a 3D restaurant, seen from above, as a floor plan or through three security cameras, with alerts, the line at the door and a weekly report. |

**Everything on the website is simulated.** No real video or detection model runs in the browser.

The real camera program is separate, in [`vision/`](vision/README.md). It is a Python tracker that reads a webcam,
a video file or a security camera stream, works out the state of each table and raises the same alerts.
A table laid with plates and glasses counts as clean: each table is compared with a saved picture of itself set for
service, and it can only need clearing after guests have sat there and left.
It has its own live dashboard, alerts on staff phones, the line at the door and a weekly report. To see it work without a
camera, run `python track.py practice` in `vision/`.
**It has been tested on computer-drawn video and a few real photos and clips, not on a real service.** The website doesn't
show its data: the tracker's dashboard runs on the restaurant's own computer.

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
| `vision` | The Python camera tracker and its dashboard, with their own setup guide and tests |
| `docs/PLAN.md` | Product, design rules and how the parts fit together |
