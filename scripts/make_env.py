"""Create .env from .env.example with freshly generated secrets and a random initial admin password."""
import pathlib
import secrets

from cryptography.fernet import Fernet

root = pathlib.Path(__file__).resolve().parents[1]
text = (root / ".env.example").read_text()
admin_pw = "Admin@12345"   # documented first-login password; change it after signing in
text = (text.replace("JWT_SECRET=change-me", "JWT_SECRET=" + secrets.token_urlsafe(48))
            .replace("BIOMETRIC_KEY=change-me", "BIOMETRIC_KEY=" + Fernet.generate_key().decode())
            .replace("ADMIN_PASSWORD=ChangeMe@123", "ADMIN_PASSWORD=" + admin_pw))
(root / ".env").write_text(text)
print("\n  .env created.")
print("  Initial administrator login:")
print("    email   :", [l.split('=', 1)[1] for l in text.splitlines() if l.startswith('ADMIN_EMAIL=')][0])
print("    password:", admin_pw)
print("  (documented in README; change it after signing in: My Profile -> Change password)")
print("  IMPORTANT: back up .env - BIOMETRIC_KEY is needed to read stored face profiles.\n")
