"""Authentication / authorisation dependencies.

any_user      - any signed-in account (admin, teacher or student)
current_user  - staff only (admin / teacher); students get 403 on every staff endpoint
admin_only    - administrators only
student_only  - student accounts linked to a student record
"""
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt

from .db import db, oid
from .security import decode_token

_bearer = HTTPBearer(auto_error=False)


def any_user(cred: HTTPAuthorizationCredentials = Depends(_bearer)):
    if not cred:
        raise HTTPException(401, "Not authenticated")
    try:
        payload = decode_token(cred.credentials)
    except jwt.PyJWTError:
        raise HTTPException(401, "Session expired or invalid. Please sign in again.")
    user = db.users.find_one({"_id": oid(payload["sub"]), "active": True})
    if not user:
        raise HTTPException(401, "Account not found or disabled")
    return user


def current_user(user=Depends(any_user)):
    if user["role"] == "student":
        raise HTTPException(403, "This area is for staff only")
    return user


def admin_only(user=Depends(current_user)):
    if user["role"] != "admin":
        raise HTTPException(403, "Administrator permission required")
    return user


def student_only(user=Depends(any_user)):
    if user["role"] != "student" or not user.get("student_id"):
        raise HTTPException(403, "Student account required")
    return user
