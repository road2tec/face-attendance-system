"""Password hashing, JWT tokens and at-rest encryption of biometric data."""
import datetime as dt

import bcrypt
import jwt
import numpy as np
from cryptography.fernet import Fernet

from . import config

_fernet = Fernet(config.BIOMETRIC_KEY.encode())


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode()[:72], bcrypt.gensalt(12)).decode()


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode()[:72], hashed.encode())
    except ValueError:
        return False


def create_token(user_id: str, role: str) -> str:
    now = dt.datetime.now(dt.timezone.utc)
    payload = {"sub": user_id, "role": role, "iat": now, "exp": now + dt.timedelta(minutes=config.ACCESS_TOKEN_MINUTES)}
    return jwt.encode(payload, config.JWT_SECRET, algorithm="HS256")


def decode_token(token: str) -> dict:
    return jwt.decode(token, config.JWT_SECRET, algorithms=["HS256"])


def encrypt_embedding(vec: np.ndarray) -> bytes:
    return _fernet.encrypt(np.asarray(vec, dtype=np.float32).tobytes())


def decrypt_embedding(blob: bytes) -> np.ndarray:
    return np.frombuffer(_fernet.decrypt(bytes(blob)), dtype=np.float32).copy()
