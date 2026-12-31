import argparse
import getpass
import hashlib
import json
import logging
import os
import secrets
import smtplib
import ssl
import time
from email.message import EmailMessage
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .db import LoginSession, PasswordReset, User
from .groups import lock_user

RESET_SECONDS = 30 * 60
RESET_SUBJECT = "Reset your HueMory password"
BREVO_EMAIL_URL = "https://api.brevo.com/v3/smtp/email"
log = logging.getLogger(__name__)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def email_sender():
    origin = (os.environ.get("HUEMORY_PUBLIC_URL") or os.environ.get("RENDER_EXTERNAL_URL", "")).rstrip("/")
    address = urlparse(origin)
    trusted = address.scheme == "https" or (
        address.scheme == "http" and address.hostname in {"localhost", "127.0.0.1", "::1"}
    )
    if not trusted or not address.hostname or address.path or address.query or address.fragment:
        return None

    def reset_text(token):
        return (f"Open this link within 30 minutes to reset your password.\n\n"
                f"{origin}/#/reset-password?token={token}\n\n"
                "You can ignore this email if you did not request a reset.")

    api_key = os.environ.get("BREVO_API_KEY")
    brevo_from = os.environ.get("BREVO_FROM")
    if api_key and brevo_from:
        def send_brevo(recipient, token):
            request = Request(BREVO_EMAIL_URL, data=json.dumps({
                "sender": {"name": "HueMory", "email": brevo_from},
                "to": [{"email": recipient}],
                "subject": RESET_SUBJECT,
                "textContent": reset_text(token),
            }).encode("utf-8"), headers={"api-key": api_key, "Content-Type": "application/json"})
            with urlopen(request, timeout=10):
                pass
        return send_brevo

    host = os.environ.get("SMTP_HOST")
    sender = os.environ.get("SMTP_FROM")
    if not host or not sender:
        return None

    def send_smtp(recipient, token):
        message = EmailMessage()
        message["From"] = sender
        message["To"] = recipient
        message["Subject"] = RESET_SUBJECT
        message.set_content(reset_text(token))
        with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587")), timeout=10) as smtp:
            smtp.starttls(context=ssl.create_default_context())
            if username := os.environ.get("SMTP_USERNAME"):
                smtp.login(username, os.environ.get("SMTP_PASSWORD", ""))
            smtp.send_message(message)
    return send_smtp


def request_reset(engine, email, send):
    try:
        with Session(engine) as db:
            user = db.scalar(select(User).where(User.email == email))
            if user is None:
                return
            lock_user(db, user.id)
            db.refresh(user)
            if user.email != email:
                return
            timestamp = int(time.time())
            reset = db.get(PasswordReset, user.id)
            if reset and timestamp - reset.issued_at < 60:
                return
            token = secrets.token_urlsafe(36)
            if reset is None:
                reset = PasswordReset(user_id=user.id)
                db.add(reset)
            reset.digest, reset.issued_at = digest(token), timestamp
            db.commit()
        send(email, token)
    except Exception:
        # Provider errors can contain private addresses or reset tokens.
        log.warning("Could not deliver a password reset email.")


def replace_password(db, user, password_hash):
    user.password_hash = password_hash
    db.execute(delete(PasswordReset).where(PasswordReset.user_id == user.id))
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))


def main():
    from .main import PASSWORDS, create_app
    from .db import Base

    parser = argparse.ArgumentParser(description="Reset the password of an account on this server.")
    parser.add_argument("email")
    args = parser.parse_args()
    password = getpass.getpass("New password: ")
    if not 12 <= len(password) <= 128 or password != getpass.getpass("Confirm new password: "):
        parser.error("Use matching passwords between 12 and 128 characters.")
    engine = create_app().state.engine
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.email == args.email.strip().lower()))
        if user is None:
            parser.error("No account uses this email.")
        lock_user(db, user.id)
        replace_password(db, user, PASSWORDS.hash(password))
        db.commit()
    print("Password updated and other sessions signed out.")


if __name__ == "__main__":
    main()
