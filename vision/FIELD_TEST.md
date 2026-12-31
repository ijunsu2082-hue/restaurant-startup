# Testing in a real restaurant

The tracker has not watched a real service yet. This is how to do that and end up with an honest number.

## Before the day

1. **Get permission in writing** from the owner, and ask what the local rules say about cameras and signs. Guests and
   staff should be told that a camera is being tested. No video is saved and nobody is identified.
2. **Choose 3 to 6 tables** that one camera sees well, from above head height and not straight down. A laptop with a
   webcam on a high shelf is enough for a first test.
3. Bring a laptop with the program and the detector's weights already installed, a charger and a second person.

## Setting up, about 30 minutes before opening

```sh
python track.py calibrate --source 0
python track.py set-reference
python track.py ready
```

Set the tables for service before `set-reference`, and keep everybody out of the picture. Do what `ready` tells you to
fix. If there are statues, mannequins or large posters in view, empty the room and run `python track.py ignore-figures`.

## During service

```sh
python track.py run --share
```

One person opens the **Field test** page on a phone. They tap each table's real state once at the start, and again every
time it changes:

- **Free** when it is clean and nobody sits there.
- **Seated** when the first guest sits down.
- **Waiter came** when a waiter first talks to them.
- **Dirty** when the last guest has left.

They should not look at the Now page while doing this, or they will start copying the tracker. The staff should carry on
as usual and not rely on the alerts yet.

Aim for two hours at a busy time. One evening gives perhaps 40 changes. Collect at least 100 before you quote a
percentage, over more than one day and with different light.

## Afterwards

```sh
python track.py score
```

This shows how much of the time the state was right, which changes were noticed or missed, how late, and how often a
table was wrongly called dirty. A change counts as noticed if the tracker made it no more than 1 minute before and
5 minutes after the tap.

Some delay is on purpose. A party counts as seated after about 20 seconds, and as gone after 45 seconds, or 3 minutes for
a guest alone.

## If the numbers are poor

| What you see | Try |
| --- | --- |
| Parties missed | A camera closer or lower. Check with `run --window` whether the boxes find people |
| Waiter visits missed | A uniform sample: press `U` in `calibrate` |
| Clean tables called dirty | `python track.py save-look T4` in that light, up to 8 pictures a table |
| Dirty tables called free | A closer camera: `ready` says how large the smallest table looks |
| Everything late or jumpy | `ready` shows the speed. Use fewer cameras or a faster computer |

## What you may say about the results

Say what was measured: "On two evenings in one restaurant, with 5 tables, it noticed 112 of 128 changes." Don't quote the
numbers from the drawn rooms as if they came from a restaurant.
