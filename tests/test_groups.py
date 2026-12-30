from collections import Counter
from datetime import datetime, timezone
from types import SimpleNamespace

import numpy as np
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from backend.accent import DEFAULT_ACCENT, accessible_accent, linear_rgb, LMS_LAB, A_LMS, refresh_accent, white_contrast
from backend.db import Base, ColorGroup, PaletteColor, Photo, SwatchGroup, User
from backend.graph import build_graph, node, related
from backend.groups import ColorIndex, broad_family, grouped_areas, update_index


def user(db):
    account = User(email=f"account{len(db.scalars(select(User)).all())}@example.test", password_hash="unused")
    db.add(account)
    db.flush()
    return account


def photo(db, owner, colors, feelings=None):
    image = Photo(user_id=owner.id, title="Scene", note="", category="Interiors", moods=feelings or [], caught=[],
                  created_at=datetime.now(timezone.utc), colors=[
                      PaletteColor(position=index, hex=color, share=share)
                      for index, (color, share) in enumerate(colors)
                  ])
    db.add(image)
    db.flush()
    ColorIndex(db, owner.id).assign(image)
    db.flush()
    return image


def test_group_assignment_keeps_anchor_and_exact_swatches_and_isolates_accounts():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        first = user(db)
        a = photo(db, first, [("#B03020", 0.3), ("#B53221", 0.6), ("#279366", 0.1)])
        b = photo(db, first, [("#B63321", 1)])
        other = user(db)
        photo(db, other, [("#B63321", 1)])
        areas, groups = grouped_areas(db, first.id)
        assert set(groups) == set(areas[a.id])
        assert next(iter(areas[b.id])) == next(group.id for group in groups.values() if group.hex == "#B03020")
        assert [color.hex for color in a.colors] == ["#B03020", "#B53221", "#279366"]
        assert {group.hex for group in grouped_areas(db, other.id)[1].values()} == {"#B63321"}


def test_rebuild_orders_legacy_photos_and_keeps_same_anchors():
    engine = create_engine("sqlite://")
    from sqlalchemy import event

    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    with Session(engine) as db:
        owner = user(db)
        older = Photo(user_id=owner.id, title="Earlier", note="", category="", moods=[], caught=[],
                      created_at=datetime(2020, 1, 1, tzinfo=timezone.utc),
                      colors=[PaletteColor(position=0, hex="#B03020", share=1)])
        newer = Photo(user_id=owner.id, title="Later", note="", category="", moods=[], caught=[],
                      created_at=datetime(2020, 1, 2, tzinfo=timezone.utc),
                      colors=[PaletteColor(position=0, hex="#B53221", share=1)])
        db.add_all([newer, older])
        db.flush()
        update_index(db, owner.id)
        db.commit()
        assert [group.hex for group in db.scalars(select(ColorGroup))] == ["#B03020"]
        assert len(list(db.scalars(select(SwatchGroup)))) == 2
        update_index(db, owner.id, rebuild=True)
        db.commit()
        assert [group.hex for group in db.scalars(select(ColorGroup))] == ["#B03020"]
        assert len(list(db.scalars(select(SwatchGroup)))) == 2


def test_families_apply_neutral_then_brown_then_pink_overrides():
    def lab(lightness, chroma, hue):
        angle = np.radians(hue)
        return lightness, chroma * np.cos(angle), chroma * np.sin(angle)

    assert [broad_family(lab(lightness, 7, 35)) for lightness in (19, 20, 86)] == ["black", "grey", "white"]
    assert [broad_family(lab(lightness, 20, 35)) for lightness in (54, 55, 71)] == ["brown", "red", "pink"]
    assert [broad_family(lab(65, 20, hue)) for hue in (60, 90, 130, 205, 260, 320, 0)] == [
        "orange", "yellow", "green", "teal", "blue", "purple", "pink",
    ]


def test_accent_contrast_and_oklch_hue():
    color = "#F4CA42"
    accent = accessible_accent(color)
    assert white_contrast(accent) >= 4.5
    before = LMS_LAB @ np.cbrt(A_LMS @ linear_rgb(color))
    after = LMS_LAB @ np.cbrt(A_LMS @ linear_rgb(accent))
    assert abs(np.arctan2(before[2], before[1]) - np.arctan2(after[2], after[1])) < 0.03


def test_personal_accent_counts_groups_once_and_switches_only_with_a_two_photo_lead():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    red, green, grey = "#B03020", "#217547", "#BBBBBB"
    with Session(engine) as db:
        owner = user(db)
        photo(db, owner, [(red, 0.027), ("#B03121", 0.026), (grey, 0.947)])
        photo(db, owner, [(red, 1)])
        photo(db, owner, [(red, 1)])
        photo(db, owner, [(green, 1)])
        assert refresh_accent(db, owner.id).hex == DEFAULT_ACCENT
        photo(db, owner, [(green, 1)])
        current = refresh_accent(db, owner.id)
        assert current.hex == red and current.group_id is not None
        photo(db, owner, [(green, 1)])
        photo(db, owner, [(green, 1)])
        assert refresh_accent(db, owner.id).hex == red
        current.locked = True
        photo(db, owner, [(green, 1)])
        assert refresh_accent(db, owner.id).hex == red
        assert refresh_accent(db, owner.id, reset=True).hex == green


def test_graph_weights_modes_and_family_filter():
    records = [SimpleNamespace(id=str(i), title=f"Photo {i}", category="Interior",
                               moods=["Calm"] if i != 1 else ["Calm", "Rested"],
                               colors=[SimpleNamespace(hex="#B03020", share=1)])
               for i in range(30)]
    groups = {"red": SimpleNamespace(hex="#B03020", ordinal=1, family="red")}
    areas = {photo.id: Counter({"red": 1}) for photo in records}
    graph = build_graph(records, areas, groups, {"calm": "Calm", "rested": "Rested"})
    assert graph[node("photo", "1")][node("mood", "calm")]["weight"] == 1
    assert graph[node("photo", "1")][node("mood", "rested")]["weight"] > 1
    original = related(records[:29], {key: areas[key] for key in list(areas)[:29]}, groups, node("photo", "0"))
    assert original["mode"] == "direct" and len(original["matches"]) == 18
    result = related(records, areas, groups, node("mood", "rested"))
    assert result["mode"] == "pagerank"
    assert result["matches"][0]["id"] == "1"
    assert result["matches"][0]["reasons"] == ["Feeling: Rested"]
    assert related(records, areas, groups, node("mood", "rested"), "green")["matches"] == []
