import argparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from .accent import refresh_accent
from .db import Base, User
from .groups import RULE_VERSION, update_index
from .main import create_app


def main():
    parser = argparse.ArgumentParser(description=f"Rebuild HueMory color groups with rules version {RULE_VERSION}.")
    parser.add_argument("--email", help="Only rebuild the journal belonging to this email.")
    args = parser.parse_args()
    engine = create_app().state.engine
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        statement = select(User.id)
        if args.email:
            statement = statement.where(User.email == args.email.strip().lower())
        user_ids = db.scalars(statement).all()
        if args.email and not user_ids:
            parser.error("No account uses this email.")
        for user_id in user_ids:
            update_index(db, user_id, rebuild=True)
            refresh_accent(db, user_id)
            db.commit()
    engine.dispose()
    print(f"Rebuilt version {RULE_VERSION} groups for {len(user_ids)} account(s).")


if __name__ == "__main__":
    main()
