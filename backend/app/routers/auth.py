from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field

from ..db import audit, db, now, oid, ser
from ..deps import admin_only, any_user, current_user
from ..security import create_token, hash_password, verify_password

router = APIRouter(prefix="/api", tags=["auth"])
MAX_FAILS, LOCK_MIN = 5, 15


class LoginIn(BaseModel):
    email: str
    password: str


@router.post("/auth/login")
def login(body: LoginIn):
    user = db.users.find_one({"email": body.email.strip().lower()})
    if not user or not user.get("active", True):
        raise HTTPException(401, "Invalid email or password")
    locked = user.get("locked_until")
    if locked and locked > now():
        raise HTTPException(429, "Account temporarily locked after repeated failed sign-ins. Try again later.")
    if not verify_password(body.password, user["password_hash"]):
        fails = user.get("failed_logins", 0) + 1
        upd = {"failed_logins": fails}
        if fails >= MAX_FAILS:
            upd.update(failed_logins=0, locked_until=now() + timedelta(minutes=LOCK_MIN))
        db.users.update_one({"_id": user["_id"]}, {"$set": upd})
        audit(user, "login_failed")
        raise HTTPException(401, "Invalid email or password")
    db.users.update_one({"_id": user["_id"]}, {"$set": {"failed_logins": 0, "last_login": now()}, "$unset": {"locked_until": ""}})
    audit(user, "login")
    return {"token": create_token(str(user["_id"]), user["role"]), "user": ser({k: user.get(k) for k in ("_id", "name", "email", "role", "student_id")})}


@router.get("/auth/me")
def me(user=Depends(any_user)):
    return ser({k: user.get(k) for k in ("_id", "name", "email", "role", "last_login", "created_at", "student_id")})


class ProfileIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)


@router.put("/auth/profile")
def update_profile(body: ProfileIn, user=Depends(any_user)):
    db.users.update_one({"_id": user["_id"]}, {"$set": {"name": body.name.strip()}})
    audit(user, "profile_update")
    return {"ok": True}


class PasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=72)


@router.post("/auth/password")
def change_password(body: PasswordIn, user=Depends(any_user)):
    if not verify_password(body.current_password, user["password_hash"]):
        raise HTTPException(400, "Current password is incorrect")
    db.users.update_one({"_id": user["_id"]}, {"$set": {"password_hash": hash_password(body.new_password)}})
    audit(user, "password_change")
    return {"ok": True}


# ---- user management (admin) -------------------------------------------------------------------
class UserIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    role: str = Field(pattern="^(admin|teacher)$")
    password: str = Field(min_length=8, max_length=72)


@router.get("/users")
def list_users(_=Depends(admin_only)):
    return ser(list(db.users.find({"role": {"$ne": "student"}}, {"password_hash": 0}).sort("name", 1)))


@router.post("/users")
def create_user(body: UserIn, admin=Depends(admin_only)):
    if db.users.find_one({"email": body.email.lower()}):
        raise HTTPException(409, "A user with this email already exists")
    r = db.users.insert_one({"name": body.name.strip(), "email": body.email.lower(), "role": body.role, "active": True,
                             "password_hash": hash_password(body.password), "created_at": now(), "failed_logins": 0})
    audit(admin, "user_create", body.email, {"role": body.role})
    return {"id": str(r.inserted_id)}


class UserUpdate(BaseModel):
    name: str | None = None
    role: str | None = Field(default=None, pattern="^(admin|teacher)$")
    active: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=72)


@router.put("/users/{uid}")
def update_user(uid: str, body: UserUpdate, admin=Depends(admin_only)):
    target = db.users.find_one({"_id": oid(uid)})
    if not target:
        raise HTTPException(404, "User not found")
    upd = {k: v for k, v in body.model_dump().items() if v is not None and k != "password"}
    if body.password:
        upd["password_hash"] = hash_password(body.password)
    if str(target["_id"]) == str(admin["_id"]) and (upd.get("active") is False or upd.get("role") == "teacher"):
        raise HTTPException(400, "You cannot disable or demote your own account")
    if upd:
        db.users.update_one({"_id": target["_id"]}, {"$set": upd})
    audit(admin, "user_update", target["email"], {k: v for k, v in upd.items() if k != "password_hash"})
    return {"ok": True}
