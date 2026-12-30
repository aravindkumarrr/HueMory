from sqlalchemy.orm import Session

from .db import CollectionSettings, DropReceipt, JournalControls, JournalEntry, JournalGate, JournalGrant, JournalSettings, PhotoDetails, PhotoRevision, SavedSearch, SchemaChange


def upgrade(engine):
    # Additive migration. Entries without an extension row retain their existing date and photo.
    with engine.begin() as connection:
        for table in (SchemaChange.__table__, JournalEntry.__table__, JournalSettings.__table__, JournalControls.__table__, JournalGate.__table__, JournalGrant.__table__, PhotoDetails.__table__, DropReceipt.__table__, PhotoRevision.__table__, CollectionSettings.__table__, SavedSearch.__table__):
            table.create(connection, checkfirst=True)
        with Session(bind=connection) as db:
            for version in ("quick-drop-v1", "journal-controls-v1", "journal-gate-v1"):
                if not db.get(SchemaChange, version):
                    db.add(SchemaChange(version=version))
            db.flush()
