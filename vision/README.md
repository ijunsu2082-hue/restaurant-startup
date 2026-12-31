# SeatSync camera tracker

A Python program that watches a restaurant camera and works out the state of each table: free, seated and
waiting for a waiter, seated and served, or needs clearing. It raises three alerts: no waiter after 5 minutes,
table not cleared after 60 seconds, and table ready.

It also has a live dashboard, alerts on staff phones, the line at the door and a weekly report. Everything runs on one
computer in the restaurant. Nothing is hosted, and nothing leaves the building unless phone alerts are turned on.

It has been tested on computer-drawn services and, with the real person detector, on a few real photos and clips.
**It has not yet watched a real service from a fixed camera.** See "What has been tested" before you rely on it.

## Try it now, without a camera

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python track.py practice
```

Then open http://127.0.0.1:8787. It shows a drawn restaurant and a made-up week, marked as practice on the page. The
person boxes come from the drawing. Everything after that is the real program: tables, timers, alerts and the line.

## How it tells a laid table from a dirty one

It never treats plates, glasses or cutlery as a sign of dirt. Instead:

1. You save a picture of each table the way it looks when it is ready for guests, whether that is fully laid or bare.
   "Clean" means "looks like its own set picture".
2. A table can only become dirty after guests have sat there and left. On a free table, nothing that happens on
   the table top can turn it dirty, including staff laying it.
3. After guests leave, the table top is compared with its set picture. If it still matches, the table goes back
   to free. If it doesn't, it needs clearing.
4. It becomes free again only when it matches a set picture for 6 seconds with nobody at the table. A table that
   is wiped but not laid stays "needs clearing" with the note "cleared, not set".

The comparison allows each plate or fork to have moved by about 4 cm, and it corrects for dimmer light, warmer
light and patches of sun. Only the part of the table top that nobody covers is judged. If too little can be seen,
the last state is kept and the reason says so.

Guests who go to the toilet or are hidden by a waiter don't count as gone. A party must be out of sight for
45 seconds, or 3 minutes for a guest alone. The timers still count from when they were last seen.

Every state comes with a confidence and a reason, such as "guests left 40 s ago, 3 areas differ from its set picture".

## Set up

You need Python 3.11 or newer. Run these in the `vision` folder.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt -r requirements-detector.txt
```

Get the model that finds people. This shows the file, its source and size, and asks before downloading (366 MB).

```sh
python track.py get-weights
```

**1. Draw the tables.** Click around each table top, press Enter, check the suggested seating zone, press Enter,
then type the table's name and seats in the terminal.

```sh
python track.py calibrate --source 0
```

Use a webcam number, a video file or an `rtsp://` address as the source. While you are there, press `U` and click
on the shirt or apron of someone at work, and press `E` to draw around the door guests leave through. Press `L` to
draw around the floor where people wait for a table.

**Do give a uniform sample.** With it, staff at a table are recognised by colour within seconds, and a waiter's
visit counts while they are still there. Without it, the program goes by behaviour: somebody counts as a guest
once they are seen sitting down, or after 90 seconds at the table if that moment was missed, or after 4 minutes
if they stay on their feet. A waiter's visit counts only once they have walked away. A uniform in a colour guests
often wear, such as plain black, is a weak sample. An apron or shirt in its own colour works better.

**2. Save the set pictures.** Set every table for service, make sure nobody is in the way, then:

```sh
python track.py set-reference
```

Run it again for a lunch layout, a dinner layout or evening light. Up to 8 pictures are kept for each table.

**3. Statues, mannequins and posters.** The detector takes lifelike figures for people, and a statue beside a table
would look like a guest nobody serves. If you have any in view, empty the room and run this once. It prints what it
will ignore:

```sh
python track.py ignore-figures
```

**4. Check that everything is ready.** This opens each camera and tests the detector, the light, the set pictures and
the speed. It says what to fix:

```sh
python track.py ready
```

**5. Track.**

```sh
python track.py run
```

Open http://127.0.0.1:8787 for the dashboard. Add `--window` to see the picture with the states drawn on it. Stop with Ctrl+C.

## The dashboard

- **Now** shows every table with its timer, what needs attention, and the line at the door.
- **Week** shows guests by hour, waiters needed and waiting times.
- **Field test** is for checking the tracker against a person. See [FIELD_TEST.md](FIELD_TEST.md).

Only this computer can open it. To use it on phones and tablets on the same wifi:

```sh
python track.py run --share
```

That prints an address with a key in it. Anybody with the key can see the dashboard and press its buttons. The wifi link
is not encrypted, so use the staff network, not the guests'. Delete `data/restaurant-data/dashboard-key` and restart to
change the key.

## Alerts on staff phones

```sh
python track.py phones --on
python track.py phones --test
```

The first command shows a topic to type into the free [ntfy](https://ntfy.sh) app, on iPhone or Android. Phones then get
"Table 4 has waited 5 min" wherever they are. An alert that is over before it could be sent is dropped.

This sends the words of each alert through ntfy.sh, and nothing else: no pictures and no restaurant name. Whoever knows
the topic can read the alerts, so treat it like a password. ntfy.sh limits how many messages you can send for free. If
you reach the limit, the dashboard says so and still shows every alert. You can also run your own server and use
`--server`, with a token in `SEATSYNC_NTFY_TOKEN`. To get fewer alerts, use `--kinds no-waiter`. To stop, use `--off`.

## The line at the door

Draw the waiting area with `L` in `calibrate`. Somebody who stands there for 12 seconds is waiting. People who arrive
within 20 seconds of each other and stand close together count as one party. Each party gets the first table to free up
that is large enough, first come, first served. When they leave the line and a table is taken shortly after, the report
counts them as seated there.

Draw it clear of tables and of the host's own place. The camera must see the people: somebody fully hidden behind
another person isn't counted.

## The weekly report

```sh
python track.py report
python track.py report --weeks 4
```

It is worked out from the event files the tracker writes as it runs. Hours when it wasn't running are shown as not
watched, not as empty. "Waiters needed" is the guests in that hour divided by `guests_per_waiter` (14), and at least
`min_waiters` (2). Change both under `limits` in the config to suit the restaurant.

### Cameras that need a password

Never put the password in the config. The program refuses it. Put it in an environment variable named after the
camera. It is not printed or saved.

```sh
export SEATSYNC_RTSP_MAIN='user:password'
python track.py calibrate --camera main --source rtsp://192.168.1.20:554/stream1
```

### More than one camera

Run `calibrate` again with another `--camera` name and use the same table names. If any camera sees guests, the
table is seated. The camera with the clearest view of the table top decides how it looks.

## Everyday commands

A table is ready but the screen says otherwise:

```sh
python track.py mark-clean T4
```

The way a table looks right now is also a good set look:

```sh
python track.py save-look T4
```

Both talk to the tracker that is running. Neither works while guests are sitting at the table.

Run on a recording, and save a video with the states drawn on it:

```sh
python track.py replay evening.mp4 --out annotated.mp4 --events events.jsonl
```

Check a config written by hand:

```sh
python track.py check
```

## What comes out

- A live table in the terminal.
- One line of JSON for each state change and alert, in `data/restaurant-data/events/`.
- The dashboard at `http://127.0.0.1:8787`, and its data at `/state` and `/report`. Tables, alerts and the line have the
  same fields as `TableState`, `Alert` and `QueueParty` in `src/sim/types.ts`. A `details` field adds the reason, the
  confidence and whether the table is set. Where people are is left out.

No video is saved unless you ask for it with `replay --out`. Set pictures show table tops only. One small grey
picture of the room is kept to notice a moved camera, so calibrate while the room is empty. There is no face
recognition and nobody is identified.

## Config

`data/restaurant.json` is made by `calibrate`. It can also be written by hand. Points are pixels in a picture of `frame_size`.

```json
{
  "cameras": [{"name": "main", "source": 0, "frame_size": [1280, 720], "staff_colors": [[150, 70, 30]]}],
  "tables": [{
    "id": "T1", "seats": 4,
    "views": [{"camera": "main",
      "top": [[500, 300], [700, 300], [720, 400], [480, 400]],
      "zone": [[400, 200], [800, 200], [840, 520], [360, 520]]}]
  }],
  "limits": {"waiter_alert_s": 300, "dirty_alert_s": 60}
}
```

Colours are blue, green, red. If a table is much larger or smaller than usual for its seats, add `"area_m2"`.
All limits and their defaults are in `seatsync_vision/config.py`.

## What has been tested

The thresholds were chosen on one set of drawn rooms. The numbers below come from a second set with other seeds,
cloths, plates and napkins that was not used for tuning. The drawings include dimming, warm light, sun patches, camera
noise, JPEG damage, small camera knocks and people walking past.

**One look at a table top** (60 rooms, 180 tables for each row; "match" means it looks like its set picture):

| The table is | match | unsure | differs | cleared, not set |
| --- | --- | --- | --- | --- |
| Laid, untouched | 176 | 0 | 3 | 1 |
| Laid, things nudged | 180 | 0 | 0 | 0 |
| Laid again by hand | 174 | 2 | 2 | 2 |
| Used | 0 | 0 | 180 | 0 |
| One cover used | 0 | 3 | 177 | 0 |
| Cleared, not laid | 2 | 4 | 28 | 146 |
| Laid, plus one crumpled napkin | 44 | 5 | 128 | 3 |
| Laid, one glass used | 13 | 16 | 143 | 8 |

So 8 of 540 looks at a laid table (1.5%) were wrong. The 4 untouched ones all had the hard edge of strong sunlight
across the table. A single look like that can't make an unused table dirty, but it can after guests have left. One
crumpled napkin was missed in 24% of looks and one used glass in 7%.

**Whole services** (12 rooms, 36 tables, meals shortened to a few minutes; the tables spent 1.9 hours laid and
unused):

| | With a uniform sample | Without |
| --- | --- | --- |
| Laid tables wrongly called dirty | 0 of 36 | 0 of 36 |
| Unused tables called seated while staff worked there | 0 of 5 | 0 of 5 |
| Parties noticed | 31 of 31 | 28 of 31 |
| Parties dropped while still there | 0 of 31 | 0 of 31 |
| Waiter's visit noticed | 19 of 19 | 14 of 19 |
| Used tables called dirty | 9 of 9 | 9 of 9 |
| Only a crumpled napkin left, called dirty | 4 of 4 | 4 of 4 |
| Only a used glass left, called dirty | 6 of 6 | 5 of 6 |
| Brief sit, nothing touched, back to free | 12 of 12 | 12 of 12 |
| Called ready before it was laid again | 0 of 19 | 0 of 18 |

None wrong out of 36 is a small sample. It fits a true rate anywhere from 0 to about 8% of tables. Without a uniform
sample the 3 parties that were missed all left within about 2 minutes.

Speed on an Apple M1: about 100 pictures a second for 3 tables without the person detector, and about 12 with it. The
tracker needs 4 a second.

**The line at the door** (45 drawn rooms that were not used for tuning, 86 parties of 1 to 3, boxes only, with other
people walking past): 70 parties were found with the right start and end, 66 of them with the right size, and 13 were
counted that weren't there. Waits were off by 2 seconds in the middle case. Real lines are less tidy than drawn ones.

**Real pictures** (openly licensed, from Wikimedia Commons, not included here):

- **People.** The real detector (RF-DETR Nano) found diners in three clips, including a dark and crowded dining room
  where many boxes were partly hidden and less certain. In six photos of empty dining rooms it saw nobody. It took a
  lifelike pirate statue for a person with 84% confidence, which is why `ignore-figures` exists.
- **Laid tables.** Six real tables, five of them laid with plates, glasses, cutlery or napkins, with light, noise and
  small camera knocks added by computer: 139 of 144 looks matched the set picture, 2 were unsure and 3 were wrong. With
  the things on the table moved, or real food pasted on, 144 of 144 looks no longer matched.
- **All of it together.** A video assembled from a real photo of a laid table, a real person and real food went free,
  seated, needs clearing and free again, in the right order.

The changes to those tables were made by computer. No real table has yet been filmed being laid, used and cleared.

**Phone alerts, dashboard and report** are tested on this computer with a stand-in for ntfy. No alert has been sent to a
real phone yet. `phones --test` does that.

## Limits

- **Real footage.** Most numbers above come from drawn pictures. Real tables have reflections, creased cloths, menus,
  phones and bags. Expect to adjust the limits in `LookLimits` after the first recordings.
- **The people detector.** In the drawn services the boxes come from the script, with some misses and jitter added.
  How often the real detector misses seated guests over a whole evening is not known.
- **Steep ceiling cameras.** The model learned from ordinary photos, so it may miss people seen from straight above.
- **Same colour on same colour.** A white napkin on a white plate, or white plates taken off a white cloth, leaves
  little to see.
- **Small traces.** Crumbs, a small stain or a single glass can be missed. After a stay of 5 minutes or more an
  unclear table is called "needs clearing: please check".
- **New cloth or new crockery.** The table won't match its picture until you save the new look.
- **A guest in the uniform's colour** is taken for staff for the first 3 minutes.
- **A camera that has moved a lot** stops judging and asks to be calibrated again. Small knocks are corrected.
- **Tables pushed together** need their own calibration.

Check the privacy rules where you are before recording or analysing guests, even though nobody is identified.

## Tests

```sh
pip install -r requirements-dev.txt
python -m pytest -n 3
```

The held-out measurements:

```sh
python -m synthetic.look_eval --rooms 60
python -m synthetic.evaluate --services 12
python -m synthetic.evaluate --services 12 --no-uniform
python -m synthetic.line_eval --rooms 45 --first 2000
```

## Licences

The person detector is [RF-DETR](https://github.com/roboflow/rf-detr) by Roboflow. Its code and its Nano, Small,
Medium and Large detection weights are Apache-2.0, which allows use in a closed commercial product. Don't switch to
its Atto, Femto, Pico, XL or 2XL sizes: those have a different licence that charges for running them yourself.
