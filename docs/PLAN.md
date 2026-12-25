# Housecount: build plan

Housecount reads the security cameras a restaurant already has and turns them into a live floor plan.
Green is a free table. Red is a seated table with a running timer. Amber is a table that needs clearing.

- **No waiter in 5 minutes:** an alert names the table.
- **Guests left, table not cleaned:** an alert asks for it to be cleared.
- **Line at the door:** each party is matched to the table expected to free up first.
- **End of the week:** peak hours, and how many waiters each hour needs.

This repository holds the landing page (`/`) and a demo (`/demo`): a simulated restaurant in 3D, seen from
above or through its security cameras. All demo data is made up. The real camera tracker is a separate Python
program in `vision/`.

## Parts

| Folder | What | Contract |
| --- | --- | --- |
| `src/sim` | Simulation: parties, staff, tables, alerts, weekly report | `createSim(options?: SimOptions): Sim` in `engine.ts`, `weeklyReport(): WeeklyReport` in `report.ts` |
| `src/scene` | The 3D restaurant, camera views, detection boxes | `FloorScene(props: FloorSceneProps)` in `FloorScene.tsx` |
| `src/demo` | The live dashboard around the scene | default export `DemoPage` in `DemoPage.tsx` |
| `src/landing` | The landing page | `LandingPage` in `LandingPage.tsx` |
| `src/ui` | Tokens, logo, formatting | shared |
| `vision` | Python camera tracker | its `/state` output uses the table and alert fields in `src/sim/types.ts` |

`src/sim/types.ts`, `src/sim/layout.ts` and `src/scene/types.ts` are the contract between the parts.
The page that owns a sim calls `useSimClock(sim)` once; everything else reads `sim.state` or `useSimState(sim)`.

## Design

- **Blue** (`--blue`, `--blue-deep`) is the brand and the paint in the room: workwear-apron blue, in flat full-width fields.
  White is the support. Green, red and amber are reserved for table state and never used as decoration.
- **Type** is Archivo only, using its width axis: `font-stretch: 112-125%` with weight 650-750 for titles, 100% for text.
  Timers and counts use tabular numerals (`.tnum`). Nothing under 13px.
- State is never colour alone: always a word, icon or timer beside it.
- Copy is plain and specific, in the words restaurant staff use. Sentence case. No slogans, no invented customers,
  testimonials, prices or results. No em dashes.
- Avoid: tracked uppercase eyebrows, 01/02/03 numbering, gradient text, glass cards, card grids with icons,
  coloured accent bars, emoji, a coloured word in a headline.
