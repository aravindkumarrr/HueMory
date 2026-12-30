import base64
import json
import time
from io import BytesIO
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import delete, update
from sqlalchemy.orm import Session

from backend.db import ColorGroup, JournalEntry, LoginSession, PasswordReset, PhotoSearch, now
from backend.main import COOKIE, create_app

WRITE = {"X-HueMory-Request": "1"}


@pytest.fixture
def clients(tmp_path):
    app = create_app(data_dir=tmp_path)
    with TestClient(app) as first, TestClient(app, headers=WRITE) as second:
        first.headers.update(WRITE)
        yield first, second, tmp_path


def credentials(name):
    return {"email": f"{name}@example.test", "password": f"a good password for {name}"}


def signup(client, name):
    reply = client.post("/api/signup", json=credentials(name))
    assert reply.status_code == 201, reply.text
    return reply


def sample_image():
    image = BytesIO()
    exif = Image.Exif()
    exif[315] = "Private"
    Image.new("RGB", (30, 20), "#AA3322").save(image, format="JPEG", exif=exif)
    return image.getvalue()


def palette(collection_id=None):
    return {
        "title": "Brick in sunlight", "note": "Afternoon through the window", "moods": ["Cozy"],
        "category": "Interiors", "caught": ["Light"], "tags": [" Brick ", "brick"],
        "collection_ids": [collection_id] if collection_id else [],
        "colors": [{"hex": "#AA3322", "share": 1}],
    }


def save(client, collection_id=None):
    reply = client.post("/api/photos", json={
        **palette(collection_id), "image": base64.b64encode(sample_image()).decode(),
    })
    assert reply.status_code == 201, reply.text
    return reply.json()


def test_session_is_private_and_logout_revokes_token(clients):
    first, second, _ = clients
    assert first.get("/api/photos").status_code == 401
    assert first.get("/api/collections").status_code == 401
    assert first.post("/api/normalize", content=sample_image()).status_code == 401
    assert first.post("/api/extract", content=sample_image()).status_code == 401
    response = signup(first, "one")
    assert "HttpOnly" in response.headers["Set-Cookie"]
    assert "SameSite=strict" in response.headers["Set-Cookie"]
    token = first.cookies.get(COOKIE)
    assert first.get("/api/me").json()["email"] == credentials("one")["email"]
    assert first.post("/api/logout").status_code == 204
    assert second.get("/api/me", headers={"Cookie": f"{COOKIE}={token}"}).status_code == 401
    assert first.post("/api/login", json=credentials("one")).status_code == 200


def test_journal_pin_checks_current_pin_throttles_and_is_account_scoped(clients):
    first, second, _ = clients
    pin_url = "/api/profile/pin"
    verify_url = pin_url + "/verify"
    assert first.patch(pin_url, json={"new_pin": "1234"}).status_code == 401
    signup(first, "pin-owner")
    signup(second, "pin-other")
    assert first.patch(pin_url, json={"new_pin": "abc"}).status_code == 422
    controls = first.patch(pin_url, json={"new_pin": "1234"}).json()["controls"]
    assert controls == {"pin_set": True, "journal_locked": False, "idle_minutes": 0, "pinned_feelings": [], "hidden_feelings": []}
    assert second.post(verify_url, json={"pin": "1234"}).status_code == 409
    assert first.patch(pin_url, json={"new_pin": "5678"}).status_code == 403
    assert first.patch(pin_url, json={"current_pin": "1234", "new_pin": "5678"}).status_code == 200
    assert first.post(verify_url, json={"pin": "5678"}).status_code == 204
    for _ in range(5):
        assert first.post(verify_url, json={"pin": "0000"}).status_code == 403
    assert first.post(verify_url, json={"pin": "5678"}).status_code == 429
    assert first.patch(pin_url, json={"current_pin": "5678"}).status_code == 429
    second.patch(pin_url, json={"new_pin": "4321"})
    removed = second.patch(pin_url, json={"current_pin": "4321"}).json()
    assert removed["controls"]["pin_set"] is False


def test_lock_invalidates_journal_access_in_another_session(clients):
    first, second, _ = clients
    signup(first, "locked")
    entry = save(first)
    first.patch("/api/profile/pin", json={"new_pin": "4321"})
    assert not second.post("/api/login", json=credentials("locked")).json()["controls"]["journal_locked"]
    assert second.get(entry["image_url"]).status_code == 200
    assert first.post("/api/profile/pin/lock").status_code == 204
    for url in ("/api/photos/index", "/api/collections", entry["image_url"], "/api/journal/export"):
        assert second.get(url).status_code == 423
    assert second.post("/api/profile/pin/verify", json={"pin": "4321"}).status_code == 204
    assert second.get(entry["image_url"]).status_code == 200
    assert second.post("/api/profile/pin/lock").status_code == 204
    assert second.get("/api/photos/index").status_code == 423
    assert first.get("/api/me").json()["controls"]["journal_locked"]
    recover = {"password": credentials("locked")["password"], "new_pin": "5432"}
    assert first.post("/api/profile/pin/recover", json=recover).status_code == 204
    assert first.get("/api/photos/index").status_code == 200
    assert second.post("/api/profile/pin/verify", json={"pin": "4321"}).status_code == 403
    assert second.post("/api/profile/pin/verify", json={"pin": "5432"}).status_code == 204


def test_backup_restore_preview_merge_replace_and_validation(clients):
    first, second, _ = clients
    signup(first, "backup-source")
    signup(second, "backup-target")
    collection = first.post("/api/collections", json={"name": "Backup studies"}).json()
    original = save(first, collection["id"])
    target_entry = save(second)
    archive = first.get("/api/journal/export").content
    endpoint = "/api/journal/restore"
    preview = second.post(endpoint, content=archive).json()
    assert (preview["photos"], preview["palettes"], preview["collections"], preview["duplicates"]) == (1, 1, 1, 0)
    assert second.get("/api/photos/index").json()[0]["id"] == target_entry["id"]
    assert second.post(endpoint + "?mode=merge", content=archive).json()["restored"] == 1
    assert second.post(endpoint + "?mode=merge", content=archive).json()["skipped_duplicates"] == 1
    assert second.post(endpoint + "?mode=replace", content=archive).status_code == 422
    assert second.post(endpoint + "?mode=replace&confirmation=REPLACE", content=b"invalid").status_code == 422
    assert len(second.get("/api/photos/index").json()) == 2
    replaced = second.post(endpoint + "?mode=replace&confirmation=REPLACE", content=archive)
    assert replaced.status_code == 200, replaced.text
    [restored] = second.get("/api/photos").json()
    for key in ("entry_at", "created_at", "title", "note", "moods", "tags", "colors"):
        assert restored[key] == original[key]
    assert restored["collection_ids"] == [second.get("/api/collections").json()[0]["id"]]
    assert second.get(restored["image_url"]).status_code == 200
    assert first.get(original["image_url"]).status_code == 200


def test_trash_favorites_history_and_duplicate_receipts(clients):
    first, second, _ = clients
    signup(first, "recovery-journal")
    signup(second, "outsider-journal")
    photo = save(first)
    path = "/api/photos/" + photo["id"]
    assert first.post(path + "/manage", json={"action": "favorite"}).json()["favorite"]
    renamed = {**palette(), "title": "What I saw", "note": "New note", "description": "Light on a red wall"}
    assert first.patch(path, json=renamed).json()["description"] == renamed["description"]
    [revision] = first.get(path + "/history").json()
    assert revision["fields"]["title"] == photo["title"]
    assert second.get(path + "/history").status_code == 404
    assert first.post(path + "/history/" + revision["id"]).json()["title"] == photo["title"]
    assert first.patch(path + "/privacy", json={"forget": "now"}).status_code == 200
    assert all(not row["fields"]["note"] for row in first.get(path + "/history").json())
    assert first.post(path + "/manage", json={"action": "trash"}).status_code == 200
    assert first.get(path).status_code == 404
    assert first.get(photo["image_url"]).status_code == 404
    assert first.get("/api/photos/trash").json()[0]["id"] == photo["id"]
    assert second.get("/api/photos/trash").json() == []
    assert first.post(path + "/manage", json={"action": "restore"}).status_code == 200
    assert first.get(path).json()["favorite"]

    upload = "/api/photos/drop"
    known = {"X-Drop-Id": "a" * 36}
    different = {"X-Drop-Id": "b" * 36}
    assert first.post(upload, headers=known, content=sample_image()).status_code == 409
    kept = first.post(upload, headers={**known, "X-Allow-Duplicate": "true"}, content=sample_image()).json()
    assert first.post(upload, headers=known, content=sample_image()).json()["id"] == kept["id"]
    assert first.post(upload, headers=different, content=sample_image()).status_code == 409


def test_feeling_preferences_are_independent_of_saved_feelings(clients):
    first, second, _ = clients
    signup(first, "feeling-owner")
    signup(second, "feeling-other")
    photo = save(first)
    settings = first.patch("/api/profile/feelings", json={
        "hidden_feelings": ["Cozy", "cozy", "Petty"], "pinned_feelings": ["Restless", "petty"],
    }).json()["controls"]
    assert [name.lower() for name in settings["hidden_feelings"]] == ["cozy"]
    assert settings["pinned_feelings"] == ["Restless", "petty"]
    assert first.get("/api/photos/" + photo["id"]).json()["moods"] == ["Cozy"]
    assert second.get("/api/me").json()["controls"]["pinned_feelings"] == []


def test_people_cannot_access_each_others_palettes_or_collections(clients):
    first, second, _ = clients
    signup(first, "one")
    signup(second, "two")
    collection = first.post("/api/collections", json={"name": "Warm interiors"}).json()
    photo = save(first, collection["id"])
    url = "/api/photos/" + photo["id"]
    assert second.get("/api/photos").json() == []
    assert second.get("/api/collections").json() == []
    for path in [url, url + "/image", "/api/photos?collection=" + collection["id"]]:
        assert second.get(path).status_code == 404
    assert second.patch(url, json=palette()).status_code == 404
    assert second.delete(url).status_code == 404
    assert second.post("/api/photos", json={
        **palette(collection["id"]), "image": base64.b64encode(sample_image()).decode(),
    }).status_code == 404
    own_photo = save(second)
    assert second.patch("/api/photos/" + own_photo["id"], json=palette(collection["id"])).status_code == 404
    assert first.get(url).json()["collection_ids"] == [collection["id"]]


def test_owner_can_extract_save_filter_update_and_delete(clients):
    first, _, root = clients
    signup(first, "one")
    collection = first.post("/api/collections", json={"name": "Interiors"}).json()
    colors = first.post("/api/extract", content=sample_image()).json()
    assert colors[0]["share"] == 1.0
    photo = save(first, collection["id"])
    url = "/api/photos/" + photo["id"]
    for params in [
        {"q": "afternoon BRICK"}, {"mood": "Cozy"}, {"category": "interiors"},
        {"collection": collection["id"]}, {"color": "#AA3324"},
    ]:
        assert [item["id"] for item in first.get("/api/photos", params=params).json()] == [photo["id"]]
    for params in [{"q": "night"}, {"mood": "Fresh"}, {"category": "outdoors"}, {"color": "#14F008"}]:
        assert first.get("/api/photos", params=params).json() == []
    assert photo["tags"] == ["brick"]
    file = first.get(url + "/image")
    assert file.headers["cache-control"] == "private, no-cache"
    assert not Image.open(BytesIO(file.content)).getexif()

    new_data = {**palette(), "title": "Renamed", "colors": [
        {"hex": "#123456", "share": 0.5}, {"hex": "#654321", "share": 0.5},
    ]}
    edited = first.patch(url, json=new_data)
    assert edited.status_code == 200, edited.text
    assert edited.json()["colors"] == new_data["colors"]
    assert edited.json()["collection_ids"] == []
    assert first.patch(url, json=palette()).status_code == 200
    assert first.delete(url).status_code == 204
    assert first.get(url + "/image").status_code == 404
    assert list((root / "photos").rglob("*.jpg")) == []


def test_mutation_requires_header_and_rejects_other_browser_origins(clients):
    first, _, _ = clients
    signup(first, "one")
    assert first.post("/api/logout", headers={"X-HueMory-Request": ""}).status_code == 403
    assert first.post("/api/logout", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert first.get("/api/me").status_code == 200


def test_invalid_and_oversized_images_are_rejected(clients):
    first, _, _ = clients
    signup(first, "one")
    assert first.post("/api/normalize", content=b"not an image").status_code == 422
    data = (b"x" * 1024 * 1024 for _ in range(13))
    assert first.post("/api/normalize", content=data).status_code == 413
    invalid = first.post("/api/photos", json={**palette(), "image": "not base64"})
    assert invalid.status_code == 422
    assert first.get("/api/photos").json() == []


def test_collection_management_and_graph_remain_account_scoped(clients):
    first, second, _ = clients
    signup(first, "one")
    signup(second, "two")
    collection_id = first.post("/api/collections", json={"name": "My board"}).json()["id"]
    palette_id = save(first, collection_id)["id"]
    collection_url = "/api/collections/" + collection_id
    assert second.get(collection_url).status_code == 404
    assert second.patch(collection_url, json={"name": "Another name"}).status_code == 404
    assert second.delete(collection_url).status_code == 404
    assert second.get("/api/graph", params={"photo": palette_id}).status_code == 404
    assert second.get("/api/graph", params={"mood": "Cozy"}).status_code == 404
    assert second.get("/api/graph/dictionary").json() == []
    assert first.patch(collection_url, json={"name": "Light studies"}).json()["name"] == "Light studies"
    assert first.get("/api/photos?q=Light+studies").json()[0]["id"] == palette_id
    assert first.delete(collection_url).status_code == 204
    assert first.get("/api/photos/" + palette_id).json()["collection_ids"] == []
    assert first.get("/api/photos?q=AA3322").json()[0]["id"] == palette_id


def test_profile_update_credentials_and_account_deletion(clients):
    first, second, root = clients
    signup(first, "one")
    signup(second, "two")
    photo = save(first)
    password = credentials("one")["password"]
    edited = first.patch("/api/photos/" + photo["id"], json={**palette(), "moods": ["Quiet joy", "quiet joy"]})
    assert edited.status_code == 200, edited.text
    assert edited.json()["moods"] == ["Quiet joy"]
    assert first.get("/api/graph", params={"mood": "quiet joy"}).json()["matches"][0]["id"] == photo["id"]
    assert first.get("/api/graph/dictionary").json()[0]["colors"][0]["hex"] == "#AA3322"
    assert first.patch("/api/profile", json={"name": "A", "email": "new@example.test"}).status_code == 403
    change = {"name": "A", "email": "new@example.test", "current_password": password,
              "new_password": "an entirely new password"}
    assert first.patch("/api/profile", json=change).json()["name"] == "A"
    assert first.patch("/api/profile/accent", json={"action": "lock"}).json()["accent"]["locked"]
    assert not first.patch("/api/profile/accent", json={"action": "reset"}).json()["accent"]["locked"]
    assert first.request("DELETE", "/api/profile", json={"current_password": password}).status_code == 403
    assert first.request("DELETE", "/api/profile", json={"current_password": change["new_password"]}).status_code == 204
    assert first.get("/api/me").status_code == 401
    assert second.get("/api/me").json()["email"] == credentials("two")["email"]
    assert not list((root / "photos").rglob("*.jpg"))


def test_startup_backfills_groups_for_existing_palettes(tmp_path):
    initial = create_app(data_dir=tmp_path)
    with TestClient(initial, headers=WRITE) as client:
        signup(client, "existing")
        stored = save(client)
        cookie = client.cookies.get(COOKIE)
    with Session(initial.state.engine) as db:
        db.execute(delete(ColorGroup))
        db.execute(delete(PhotoSearch))
        db.commit()
    with TestClient(create_app(data_dir=tmp_path), headers=WRITE) as client:
        client.cookies.set(COOKIE, cookie)
        assert client.get("/api/photos/" + stored["id"]).json()["colors"] == stored["colors"]
        assert client.get("/api/photos?q=afternoon").json()[0]["id"] == stored["id"]
        assert client.get("/api/graph/dictionary").json()[0]["colors"][0]["hex"] == "#AA3322"


def test_thumbnails_and_authentication_before_cache_revalidation(clients):
    first, second, root = clients
    signup(first, "one")
    signup(second, "two")
    photo = BytesIO()
    Image.new("RGB", (1100, 800), "#CC6644").save(photo, format="JPEG")
    stored = first.post("/api/photos", json={
        **palette(), "image": base64.b64encode(photo.getvalue()).decode(),
    }).json()
    route = stored["thumbnail_url"]
    thumbnail = first.get(route)
    assert Image.open(BytesIO(thumbnail.content)).size == (600, 436)
    assert thumbnail.headers["vary"] == "Cookie"
    cached = first.get(route, headers={"If-None-Match": "W/" + thumbnail.headers["etag"]})
    assert cached.status_code == 304 and not cached.content
    assert cached.headers["cache-control"] == "private, no-cache"
    assert second.get(route, headers={"If-None-Match": thumbnail.headers["etag"]}).status_code == 404
    assert first.get("/api/photos").headers["cache-control"] == "no-store"
    legacy = next((root / "photos").rglob("*-thumb.jpg"))
    legacy.unlink()
    assert first.get(route).status_code == 200
    assert legacy.is_file()


def test_pagination_color_names_collection_batch_and_backup(clients):
    first, second, _ = clients
    signup(first, "one")
    signup(second, "two")
    outsider = save(second)
    collection = first.post("/api/collections", json={"name": "Studies"}).json()
    data = {**palette(), "title": "", "colors": [{"hex": "#BC674E", "share": 1}],
            "image": base64.b64encode(sample_image()).decode()}
    created = [first.post("/api/photos", json=data).json() for _ in range(3)]
    assert len({photo["title"] for photo in created}) == 3
    assert created[0]["title"] == "Cozy · terracotta"
    page = first.get("/api/photos", params={"q": "terracotta", "limit": 2})
    assert page.headers["X-Next-Offset"] == "2"
    tail = first.get("/api/photos", params={"q": "terracotta", "limit": 2, "offset": 2})
    assert {photo["id"] for photo in page.json() + tail.json()} == {photo["id"] for photo in created}
    assert "X-Next-Offset" not in tail.headers
    membership = f"/api/collections/{collection['id']}/photos"
    assert first.post(membership, json={"photo_ids": [created[0]["id"], outsider["id"]]}).status_code == 404
    assert first.get("/api/photos", params={"collection": collection["id"]}).json() == []
    assert first.post(membership, json={"photo_ids": [photo["id"] for photo in created]}).status_code == 204
    result = first.get("/api/journal/export")
    assert result.status_code == 200 and "attachment" in result.headers["content-disposition"]
    with ZipFile(BytesIO(result.content)) as archive:
        journal = json.loads(archive.read("journal.json"))
        assert journal["collections"] == [collection]
        assert {item["id"] for item in journal["palettes"]} == {photo["id"] for photo in created}
        for item in journal["palettes"]:
            assert item["collection_ids"] == [collection["id"]]
            assert archive.read(item["file"]).startswith(b"\xff\xd8")
    assert second.get("/api/photos/index").json()[0]["id"] == outsider["id"]


def test_password_recovery_is_generic_expires_and_revokes_sessions(tmp_path):
    messages = []
    app = create_app(data_dir=tmp_path, reset_sender=lambda email, token: messages.append((email, token)))
    with TestClient(app, headers=WRITE) as user, TestClient(app, headers=WRITE) as anonymous:
        signup(user, "recover")
        email = credentials("recover")["email"]
        unknown = anonymous.post("/api/forgot-password", json={"email": "unknown@example.test"})
        known = anonymous.post("/api/forgot-password", json={"email": email})
        assert unknown.status_code == known.status_code == 202 and unknown.json() == known.json()
        assert len(messages) == 1 and messages[0][0] == email
        token = messages[0][1]
        password = "a different safe passphrase"
        with Session(app.state.engine) as db:
            db.execute(update(PasswordReset).values(issued_at=int(time.time()) - 3600))
            db.commit()
        assert anonymous.post("/api/reset-password", json={"token": token, "password": password}).status_code == 422
        anonymous.post("/api/forgot-password", json={"email": email})
        new_token = messages[-1][1]
        assert new_token != token
        data = {"token": new_token, "password": password}
        assert anonymous.post("/api/reset-password", json=data).status_code == 204
        assert user.get("/api/me").status_code == 401
        assert anonymous.post("/api/reset-password", json=data).status_code == 422
        assert anonymous.post("/api/login", json={"email": email, "password": password}).status_code == 200


def test_quick_drop_keeps_capture_date_and_preferences(clients):
    first, _, _ = clients
    signup(first, "one")
    settings = {"after_photo": "editor", "pinned": ["tags", "title"]}
    assert first.patch("/api/profile/journal", json=settings).json()["journal"] == settings
    source = BytesIO()
    exif = Image.Exif()
    exif[36867] = "2022:12:18 10:20:30"
    Image.new("RGB", (100, 80), "#B03020").save(source, format="JPEG", exif=exif)
    result = first.post("/api/photos/drop", content=source.getvalue())
    assert result.status_code == 201, result.text
    photo = result.json()
    assert photo["entry_at"] == "2022-12-18T10:20:30+00:00"
    assert photo["created_at"] != photo["entry_at"]
    assert not Image.open(BytesIO(first.get(photo["image_url"]).content)).getexif()
    second = first.post("/api/photos/drop", content=source.getvalue(), headers={
        "X-Capture-Date": "2020-05-07T08:00:00+05:30",
    }).json()
    assert first.get("/api/photos/index").json()[1]["id"] == second["id"]


def test_color_entries_export_and_private_memories_are_excluded(clients):
    first, _, _ = clients
    signup(first, "one")
    source = save(first)
    color = first.post("/api/photos", json={**palette(), "title": "Color only", "note": "let go of this"}).json()
    assert color["image_url"] is None and color["thumbnail_url"] is None
    assert first.get(f"/api/photos/{color['id']}/image").status_code == 404
    assert any(item["id"] == color["id"] for item in first.get("/api/graph", params={"photo": source["id"]}).json()["matches"])
    url = f"/api/photos/{color['id']}/privacy"
    saved = first.patch(url, json={"private_memory": True, "forget": "now"}).json()
    assert saved["note"] == "" and saved["private_memory"]
    assert first.get("/api/photos?q=let+go+of+this").json() == []
    assert first.get("/api/graph", params={"photo": source["id"]}).json()["matches"] == []
    with ZipFile(BytesIO(first.get("/api/journal/export").content)) as archive:
        entries = json.loads(archive.read("journal.json"))["palettes"]
        assert next(item for item in entries if item["id"] == color["id"])["file"] is None


def test_sessions_renew_and_overdue_notes_clear(tmp_path):
    app = create_app(data_dir=tmp_path)
    with TestClient(app, headers=WRITE) as client:
        signup(client, "one")
        photo = save(client)
        url = f"/api/photos/{photo['id']}"
        assert client.patch(url + "/privacy", json={"forget": "tomorrow"}).json()["forget_at"]
        with Session(app.state.engine) as db:
            db.execute(update(JournalEntry).values(forget_at=now()))
            db.execute(update(LoginSession).values(expires=int(time.time()) + 3600))
            db.commit()
        response = client.get(url)
        assert "Max-Age=1209600" in response.headers["set-cookie"]
        assert response.json()["note"] == "" and response.json()["forget_at"] is None
        assert client.get("/api/photos?q=Afternoon").json() == []
        with Session(app.state.engine) as db:
            assert db.query(LoginSession).first().expires > time.time() + 13 * 86400
