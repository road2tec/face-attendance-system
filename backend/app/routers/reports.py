"""Attendance reports: JSON preview and PDF / Excel / CSV export. Every figure is computed from MongoDB records."""
import csv
import datetime as dt
import io

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from ..db import audit, db, get_settings, oid
from ..deps import current_user

router = APIRouter(prefix="/api/reports", tags=["reports"])
MAX_DETAIL = 20000


def _range(kind: str, date: str | None, df: str | None, dtt: str | None):
    fmt = "%Y-%m-%d"
    anchor = dt.datetime.strptime(date, fmt) if date else dt.datetime.now()
    if kind == "daily":
        return anchor.strftime(fmt), anchor.strftime(fmt)
    if kind == "weekly":
        start = anchor - dt.timedelta(days=anchor.weekday())
        return start.strftime(fmt), (start + dt.timedelta(days=6)).strftime(fmt)
    if kind == "monthly":
        start = anchor.replace(day=1)
        nxt = (start + dt.timedelta(days=32)).replace(day=1)
        return start.strftime(fmt), (nxt - dt.timedelta(days=1)).strftime(fmt)
    end = dt.datetime.strptime(dtt, fmt) if dtt else dt.datetime.now()
    start = dt.datetime.strptime(df, fmt) if df else end - dt.timedelta(days=30)
    if start > end:
        raise HTTPException(400, "Start date must not be after end date")
    return start.strftime(fmt), end.strftime(fmt)


def build_report(kind="custom", date=None, date_from=None, date_to=None, class_id=None, subject_id=None, student_id=None, low_only=False) -> dict:
    try:
        d1, d2 = _range(kind, date, date_from, date_to)
    except ValueError:
        raise HTTPException(400, "Dates must be in YYYY-MM-DD format")
    cfg = get_settings()
    low_thr = float(cfg["attendance"]["low_attendance_percent"])
    q: dict = {"date": {"$gte": d1, "$lte": d2}}
    stu = None
    if student_id:
        stu = db.students.find_one({"_id": oid(student_id)})
        if not stu:
            raise HTTPException(404, "Student not found")
        class_id = str(stu["class_id"])
    if class_id:
        q["class_id"] = oid(class_id)
    if subject_id:
        q["subject_id"] = oid(subject_id)
    sessions = list(db.attendance_sessions.find(q).sort([("date", 1), ("started_at", 1)]))
    sess_ids = [s["_id"] for s in sessions]
    per_class: dict = {}
    for s in sessions:
        per_class.setdefault(s["class_id"], []).append(s)
    sq = {"class_id": {"$in": list(per_class)}}
    if stu:
        sq = {"_id": stu["_id"]}
    students = list(db.students.find(sq, {"name": 1, "roll_no": 1, "prn": 1, "class_id": 1}).sort([("class_id", 1), ("roll_no", 1)]))
    recs = {}
    for r in db.attendance_records.find({"session_id": {"$in": sess_ids}}, {"student_id": 1, "session_id": 1, "method": 1, "timestamp": 1}):
        recs[(r["student_id"], r["session_id"])] = r
    classes = {c["_id"]: c for c in db.classes.find({"_id": {"$in": list(per_class)}})}
    subjects = {s["_id"]: s for s in db.subjects.find({"_id": {"$in": list({s["subject_id"] for s in sessions})}})}
    rows, detail = [], []
    for st in students:
        mine = per_class.get(st["class_id"], [])
        present = [s for s in mine if (st["_id"], s["_id"]) in recs]
        pct = round(100 * len(present) / len(mine), 1) if mine else None
        c = classes.get(st["class_id"], {})
        rows.append({"student_id": str(st["_id"]), "roll_no": st["roll_no"], "prn": st["prn"], "name": st["name"],
                     "class": f'{c.get("name", "")} - {c.get("division", "")}', "sessions": len(mine), "present": len(present),
                     "absent": len(mine) - len(present), "percentage": pct, "low": pct is not None and pct < low_thr,
                     "manual": sum(1 for s in present if recs[(st["_id"], s["_id"])]["method"] == "manual")})
        if len(detail) < MAX_DETAIL:
            for s in mine:
                r = recs.get((st["_id"], s["_id"]))
                detail.append({"date": s["date"], "session": s["title"], "subject": subjects.get(s["subject_id"], {}).get("name", ""),
                               "class": f'{c.get("name", "")} - {c.get("division", "")}', "roll_no": st["roll_no"], "prn": st["prn"], "name": st["name"],
                               "status": "Present" if r else "Absent / Not marked",
                               "time": r["timestamp"].astimezone().strftime("%H:%M:%S") if r else "", "method": r["method"] if r else ""})
    if low_only:
        rows = [r for r in rows if r["low"]]
        keep = {r["roll_no"] for r in rows}
        detail = [d for d in detail if d["roll_no"] in keep]
    tot_possible = sum(r["sessions"] for r in rows)
    tot_present = sum(r["present"] for r in rows)
    sel_class = classes.get(oid(class_id)) if class_id else None
    meta = {"kind": kind, "date_from": d1, "date_to": d2, "institution": cfg["institution"],
            "class": f'{sel_class["name"]} - Div {sel_class["division"]} ({sel_class["year"]})' if sel_class else "All classes",
            "subject": (subjects.get(oid(subject_id), {}).get("name") if subject_id else None) or "All subjects",
            "student": stu["name"] if stu else None, "generated_at": dt.datetime.now().strftime("%d %b %Y %H:%M"), "low_threshold": low_thr}
    summary = {"sessions": len(sessions), "students": len(rows), "present_marks": tot_present, "possible_marks": tot_possible,
               "overall_percentage": round(100 * tot_present / tot_possible, 1) if tot_possible else None,
               "low_attendance": sum(1 for r in rows if r["low"]), "detail_truncated": len(detail) >= MAX_DETAIL}
    return {"meta": meta, "summary": summary, "students": rows, "detail": detail}


PARAMS = dict(kind=Query("custom"), date=Query(None), date_from=Query(None), date_to=Query(None), class_id=Query(None),
              subject_id=Query(None), student_id=Query(None), low_only=Query(False))


@router.get("")
def preview(kind: str = "custom", date: str | None = None, date_from: str | None = None, date_to: str | None = None, class_id: str | None = None,
            subject_id: str | None = None, student_id: str | None = None, low_only: bool = False, _=Depends(current_user)):
    rep = build_report(kind, date, date_from, date_to, class_id, subject_id, student_id, low_only)
    rep["detail"] = rep["detail"][:500]
    return rep


def _csv(rep, view):
    buf = io.StringIO()
    w = csv.writer(buf)
    if view == "detail":
        w.writerow(["Date", "Session", "Subject", "Class", "Roll No", "PRN", "Name", "Status", "Time", "Method"])
        for d in rep["detail"]:
            w.writerow([d["date"], d["session"], d["subject"], d["class"], d["roll_no"], d["prn"], d["name"], d["status"], d["time"], d["method"]])
    else:
        w.writerow(["Roll No", "PRN", "Name", "Class", "Sessions", "Present", "Absent", "Attendance %", "Low attendance"])
        for r in rep["students"]:
            w.writerow([r["roll_no"], r["prn"], r["name"], r["class"], r["sessions"], r["present"], r["absent"], r["percentage"] if r["percentage"] is not None else "", "Yes" if r["low"] else "No"])
    return ("﻿" + buf.getvalue()).encode("utf-8")


def _xlsx(rep):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    wb = Workbook()
    ws = wb.active
    ws.title = "Summary"
    m, s = rep["meta"], rep["summary"]
    for row in [[m["institution"]["name"]], ["Attendance Report"], [], ["Class", m["class"]], ["Subject", m["subject"]], ["Period", f'{m["date_from"]} to {m["date_to"]}'],
                ["Generated", m["generated_at"]], [], ["Sessions", s["sessions"]], ["Students", s["students"]], ["Overall attendance %", s["overall_percentage"]],
                [f'Below {m["low_threshold"]:.0f}%', s["low_attendance"]]]:
        ws.append(row)
    ws["A1"].font = Font(size=14, bold=True)
    ws["A2"].font = Font(bold=True)
    ws.column_dimensions["A"].width = 26
    ws.column_dimensions["B"].width = 40
    hdr = PatternFill("solid", fgColor="1E3A5F")

    def sheet(name, headers, rows):
        w = wb.create_sheet(name)
        w.append(headers)
        for c in w[1]:
            c.font, c.fill = Font(bold=True, color="FFFFFF"), hdr
            c.alignment = Alignment(horizontal="center")
        for r in rows:
            w.append(r)
        for i, h in enumerate(headers, 1):
            w.column_dimensions[chr(64 + i)].width = max(12, len(h) + 4)
        w.freeze_panes = "A2"
    sheet("Students", ["Roll No", "PRN", "Name", "Class", "Sessions", "Present", "Absent", "Attendance %", "Low attendance"],
          [[r["roll_no"], r["prn"], r["name"], r["class"], r["sessions"], r["present"], r["absent"], r["percentage"], "Yes" if r["low"] else "No"] for r in rep["students"]])
    sheet("Records", ["Date", "Session", "Subject", "Class", "Roll No", "PRN", "Name", "Status", "Time", "Method"],
          [[d["date"], d["session"], d["subject"], d["class"], d["roll_no"], d["prn"], d["name"], d["status"], d["time"], d["method"]] for d in rep["detail"]])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _pdf(rep):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    m, s = rep["meta"], rep["summary"]
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=14 * mm, rightMargin=14 * mm, topMargin=14 * mm, bottomMargin=14 * mm,
                            title="Attendance Report")
    ss = getSampleStyleSheet()
    navy = colors.HexColor("#1E3A5F")
    h1 = ParagraphStyle("h1", parent=ss["Title"], fontSize=17, textColor=navy, alignment=0, spaceAfter=2)
    sub = ParagraphStyle("sub", parent=ss["Normal"], fontSize=9, textColor=colors.HexColor("#475569"))
    h2 = ParagraphStyle("h2", parent=ss["Heading3"], textColor=navy, spaceBefore=10)
    el = [Paragraph(m["institution"]["name"], h1), Paragraph(f'{m["institution"].get("address", "")}', sub), Spacer(1, 6),
          Paragraph("<b>Attendance Report</b>", ss["Heading2"])]
    info = [["Class", m["class"], "Period", f'{m["date_from"]}  to  {m["date_to"]}'], ["Subject", m["subject"], "Generated", m["generated_at"]]]
    if m["student"]:
        info.append(["Student", m["student"], "", ""])
    t = Table(info, colWidths=[28 * mm, 90 * mm, 28 * mm, 70 * mm])
    t.setStyle(TableStyle([("FONTSIZE", (0, 0), (-1, -1), 9), ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"), ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    el += [t, Spacer(1, 8), Paragraph("Summary", h2)]
    st = Table([["Sessions", "Students", "Overall attendance", f'Below {m["low_threshold"]:.0f}%'],
                [s["sessions"], s["students"], f'{s["overall_percentage"]}%' if s["overall_percentage"] is not None else "n/a", s["low_attendance"]]], colWidths=[50 * mm] * 4)
    st.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), navy), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                            ("FONTSIZE", (0, 0), (-1, -1), 10), ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1"))]))
    el += [st, Paragraph("Student-wise attendance", h2)]
    data = [["Roll", "PRN", "Name", "Class", "Sessions", "Present", "Absent", "%"]] + \
           [[r["roll_no"], r["prn"], r["name"], r["class"], r["sessions"], r["present"], r["absent"], f'{r["percentage"]}' if r["percentage"] is not None else "-"] for r in rep["students"]]
    tb = Table(data, repeatRows=1, colWidths=[22 * mm, 38 * mm, 70 * mm, 40 * mm, 20 * mm, 20 * mm, 20 * mm, 18 * mm])
    style = [("BACKGROUND", (0, 0), (-1, 0), navy), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("FONTSIZE", (0, 0), (-1, -1), 8.5),
             ("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#CBD5E1")), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F1F5F9")]),
             ("ALIGN", (4, 0), (-1, -1), "CENTER")]
    for i, r in enumerate(rep["students"], 1):
        if r["low"]:
            style.append(("TEXTCOLOR", (7, i), (7, i), colors.HexColor("#B91C1C")))
    tb.setStyle(TableStyle(style))
    el.append(tb)
    if rep["detail"] and len(rep["detail"]) <= 1500:
        el.append(Paragraph("Attendance records (present / absent)", h2))
        dd = [["Date", "Subject", "Roll", "Name", "Status", "Time", "Method"]] + [[d["date"], d["subject"], d["roll_no"], d["name"], d["status"], d["time"], d["method"]] for d in rep["detail"]]
        dt_ = Table(dd, repeatRows=1, colWidths=[24 * mm, 50 * mm, 22 * mm, 66 * mm, 40 * mm, 20 * mm, 20 * mm])
        dt_.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), navy), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("FONTSIZE", (0, 0), (-1, -1), 8),
                                 ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#CBD5E1")), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")])]))
        el.append(dt_)
    elif rep["detail"]:
        el.append(Paragraph("Detailed per-session records are omitted from the PDF because of their size; export Excel or CSV for the full list.", sub))
    note = "Absent / not marked means no verified attendance record exists; it is not proof of absence if biometric verification failed."
    el += [Spacer(1, 8), Paragraph(note, sub)]

    def footer(c, d):
        c.saveState()
        c.setFont("Helvetica", 8)
        c.setFillColor(colors.HexColor("#64748B"))
        c.drawString(14 * mm, 8 * mm, f'{m["institution"]["name"]} - Face Recognition Attendance System')
        c.drawRightString(landscape(A4)[0] - 14 * mm, 8 * mm, f"Page {d.page}")
        c.restoreState()
    doc.build(el, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()


@router.get("/export")
def export(format: str = Query("pdf", pattern="^(pdf|xlsx|csv)$"), view: str = "summary", kind: str = "custom", date: str | None = None,
           date_from: str | None = None, date_to: str | None = None, class_id: str | None = None, subject_id: str | None = None,
           student_id: str | None = None, low_only: bool = False, user=Depends(current_user)):
    rep = build_report(kind, date, date_from, date_to, class_id, subject_id, student_id, low_only)
    name = f'attendance_{rep["meta"]["date_from"]}_to_{rep["meta"]["date_to"]}'
    if format == "csv":
        body, mt = _csv(rep, view), "text/csv; charset=utf-8"
    elif format == "xlsx":
        body, mt = _xlsx(rep), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        body, mt = _pdf(rep), "application/pdf"
    audit(user, "report_export", format, {"range": [rep["meta"]["date_from"], rep["meta"]["date_to"]], "rows": len(rep["students"])})
    return Response(body, media_type=mt, headers={"Content-Disposition": f'attachment; filename="{name}.{format}"', "Access-Control-Expose-Headers": "Content-Disposition"})
