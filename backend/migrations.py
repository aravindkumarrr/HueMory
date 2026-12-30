from sqlalchemy.orm import Session

from .db import JournalEntry, JournalSettings, SchemaChange


def upgrade(engine):
    # Additive migration. Entries without an extension row retain their existing date and photo.
    with engine.begin() as connection:
        for table in (SchemaChange.__table__, JournalEntry.__table__, JournalSettings.__table__):
            table.create(connection, checkfirst=True)
        with Session(bind=connection) as db:
            if not db.get(SchemaChange, "quick-drop-v1"):
                db.add(SchemaChange(version="quick-drop-v1"))
                db.flush()
