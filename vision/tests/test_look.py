import numpy as np
import pytest

from housecount_vision.look import Picture, Reference, TableLook, TablePatch, Verdict
from synthetic.render import Light, Room, after_meal, jitter, shoot

SEEDS = [401, 402, 403, 404]


def setup(seed, n=1, **kw):
    room, rng = Room(seed, "dev", n, **kw), np.random.default_rng(seed)
    t = room.tables[0]
    patch = TablePatch(room.top_polygon(t), t.seats)
    look = TableLook(patch)
    shots = [shoot(room.static(), rng) for _ in range(5)]
    look.refs = [Reference(Picture.average([patch.cut(s) for s in shots], [patch.mask] * 5))]
    return room, t, look, rng


def judge(room, t, look, rng, items=None, light=Light(), boxes=(), shift=None, **kw):
    look.forget_view()
    img = room.static({t.name: t.set_items if items is None else items})
    for _ in range(5):
        look.add(shoot(img, rng, light, **kw), boxes, shift)
    return look.judge()


@pytest.mark.parametrize("seed", SEEDS)
def test_a_laid_table_matches_in_any_light(seed):
    room, t, look, rng = setup(seed)
    for light in (Light(), Light(0.4, 0.9), Light(1.05, 0, (0.2, 0.1)), Light(0.75, 0.1, sun=(0.35, 0.35, 0.25, 0.3, 0.4))):
        v = judge(room, t, look, rng, light=light, noise=3.5, quality=50)
        assert v.kind == "match", (light, v)


@pytest.mark.parametrize("seed", SEEDS)
def test_mess_differs_in_dim_light_too(seed):
    room, t, look, rng = setup(seed)
    mess = after_meal(t, rng)
    assert judge(room, t, look, rng, mess).kind == "differ"
    assert judge(room, t, look, rng, mess, Light(0.45, 0.8)).kind == "differ"


@pytest.mark.parametrize("seed", SEEDS)
def test_nudged_things_still_match(seed):
    room, t, look, rng = setup(seed)
    assert judge(room, t, look, rng, jitter(t.set_items, rng, 0.007, 0.06)).kind == "match"


def test_hidden_when_somebody_covers_the_table():
    room, t, look, rng = setup(402)
    x0, y0 = room.top_polygon(t).min(0)
    x1, y1 = room.top_polygon(t).max(0)
    mess = after_meal(t, rng)
    assert judge(room, t, look, rng, boxes=[(x0, y0, x0 + 0.7 * (x1 - x0), y1, 0.9)]).kind == "hidden"
    # Half covered: a mess can be seen, but "all set" can't be promised.
    part = [(x0, y0, x0 + 0.35 * (x1 - x0), y1, 0.9)]
    assert judge(room, t, look, rng, boxes=part).kind == "hidden"
    assert judge(room, t, look, rng, mess, boxes=part).kind in ("differ", "cleared")


def test_a_bare_set_look_works_the_same_way():
    room, t, look, rng = setup(403)
    bare = [i for i in t.set_items if i.kind == "candle"]
    look.refs = []
    assert judge(room, t, look, rng, bare).kind == "no-picture"
    look.refs = [Reference(look.picture())]
    assert judge(room, t, look, rng, bare).kind == "match"
    assert judge(room, t, look, rng, after_meal(t, rng)).kind == "differ"


def test_any_of_several_set_looks_will_do():
    room, t, look, rng = setup(402)
    lunch = [i for i in t.set_items if i.kind in ("plate", "candle")]
    assert judge(room, t, look, rng, lunch).kind != "match"
    look.refs.append(Reference(look.picture()))
    assert judge(room, t, look, rng, lunch).kind == "match"
    assert judge(room, t, look, rng).kind == "match"


def test_following_the_light_never_learns_a_mess():
    room, t, look, rng = setup(402)
    mess = after_meal(t, rng)
    v = judge(room, t, look, rng, mess)
    for _ in range(50):
        look.follow(v)
        look.follow(Verdict("match", 1.0, 0, 0, 0.99, 0, 1.0))  # even if told it matches
    assert judge(room, t, look, rng, mess).kind == "differ"
    assert judge(room, t, look, rng).kind == "match"
