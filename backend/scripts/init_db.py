"""Initialise MongoDB: collections, validators, unique indexes, default settings and the first administrator."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app import config  # noqa: E402
from app.db import db, init_db  # noqa: E402

if __name__ == "__main__":
    init_db()
    print(f"Database '{config.MONGO_DB}' ready at {config.MONGO_URI}")
    for name in sorted(db.list_collection_names()):
        print(f"  {name:22s} {db[name].count_documents({}):>6} documents, indexes: {', '.join(db[name].index_information())}")
    print(f"Administrator: {config.ADMIN_EMAIL}")
