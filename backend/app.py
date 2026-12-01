import os, json, io
from datetime import datetime, timezone, timedelta
from functools import wraps
from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
from flask_bcrypt import Bcrypt
from flask_jwt_extended import JWTManager, create_access_token, jwt_required, get_jwt_identity
from dotenv import load_dotenv
from database import db
from models import User, Activity, ComparisonRun
from excel_processor import parse_vendor_report
import pandas as pd

load_dotenv()
app = Flask(__name__)
app.config["SECRET_KEY"] = os.getenv("SECRET_KEY", "dev-secret-change-me")
app.config["JWT_SECRET_KEY"] = os.getenv("JWT_SECRET_KEY", "dev-jwt-change-me")
app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(hours=8)
app.config["SQLALCHEMY_DATABASE_URI"] = os.getenv("DATABASE_URL", "sqlite:///purchase_tool.db")
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
CORS(
    app,
    resources={
        r"/api/*": {
            "origins": [
                "http://localhost:5173",
                "http://localhost:5174",
                "http://127.0.0.1:5173",
                "http://127.0.0.1:5174"
            ]
        }
    },
    allow_headers=["Content-Type", "Authorization"]
)
db.init_app(app)
bcrypt = Bcrypt(app)
JWTManager(app)

UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

def log_activity(user, action, details=""):
    db.session.add(Activity(user_id=user.id if user else None,
                            user_email=user.email if user else "unknown",
                            action=action, details=details))
    db.session.commit()

def current_user():
    identity = get_jwt_identity()
    return db.session.get(User, int(identity)) if identity else None

def admin_required(fn):
    @wraps(fn)
    @jwt_required()
    def wrapper(*args, **kwargs):
        user = current_user()
        if not user or user.role != "admin":
            return jsonify({"error": "Admin access required"}), 403
        return fn(*args, **kwargs)
    return wrapper

@app.get("/api/health")
def health():
    return jsonify({"status": "ok"})

@app.post("/api/auth/register")
def register():
    data = request.get_json() or {}
    name, email, password = data.get("name", "").strip(), data.get("email", "").lower().strip(), data.get("password", "")
    if not name or not email or len(password) < 8:
        return jsonify({"error": "Name, valid email and password (8+ characters) are required"}), 400
    if User.query.filter_by(email=email).first():
        return jsonify({"error": "Email already registered"}), 409
    user = User(name=name, email=email, password_hash=bcrypt.generate_password_hash(password).decode(), role="user")
    db.session.add(user); db.session.commit()
    log_activity(user, "REGISTER", "Account created")
    token = create_access_token(identity=str(user.id))
    return jsonify({"token": token, "user": {"id": user.id, "name": user.name, "email": user.email, "role": user.role}}), 201

@app.post("/api/auth/login")
def login():
    data = request.get_json() or {}
    email, password = data.get("email", "").lower().strip(), data.get("password", "")
    user = User.query.filter_by(email=email).first()
    if not user or not bcrypt.check_password_hash(user.password_hash, password):
        return jsonify({"error": "Invalid email or password"}), 401
    log_activity(user, "LOGIN", "User logged in")
    token = create_access_token(identity=str(user.id))
    return jsonify({"token": token, "user": {"id": user.id, "name": user.name, "email": user.email, "role": user.role}})

@app.get("/api/auth/me")
@jwt_required()
def me():
    user = current_user()
    return jsonify({"id": user.id, "name": user.name, "email": user.email, "role": user.role})

@app.post("/api/upload")
@jwt_required()
def upload():
    user = current_user()
    if "file" not in request.files:
        return jsonify({"error": "Excel file is required"}), 400
    file = request.files["file"]
    if not file.filename.lower().endswith((".xlsx", ".xls")):
        return jsonify({"error": "Only .xlsx or .xls files are supported"}), 400
    year = request.form.get("year", "").strip()
    if year not in {"2026", "2027", "2028"}:
        return jsonify({"error": "Select year 2026, 2027 or 2028"}), 400
    safe_name = f"user_{user.id}_{year}_{int(datetime.now().timestamp())}.xlsx"
    path = os.path.join(UPLOAD_DIR, safe_name)
    file.save(path)
    try:
        parsed = parse_vendor_report(path)
    except Exception as exc:
        os.remove(path)
        return jsonify({"error": f"Could not read workbook: {str(exc)}"}), 400
    # Store normalized parsed data in comparison session for immediate preview.
    from flask import session
    # We intentionally return parsed data; client keeps year uploads and submits comparison.
    log_activity(user, "EXCEL_UPLOAD", f"Year {year}; {parsed['row_count']} item rows; file {file.filename}")
    return jsonify({
        "year": int(year), "filename": file.filename,
        "row_count": parsed["row_count"], "period_labels": parsed["period_labels"],
        "records": parsed["records"]
    })


@app.delete("/api/upload/<year>")
@jwt_required()
def delete_upload(year):
    user = current_user()
    if year not in {"2026", "2027", "2028"}:
        return jsonify({"error": "Select year 2026, 2027 or 2028"}), 400

    # Only delete files owned by the currently authenticated user for this year.
    filename_prefix = f"user_{user.id}_{year}_"
    deleted_count = 0
    for filename in os.listdir(UPLOAD_DIR):
        if filename.startswith(filename_prefix) and filename.lower().endswith((".xlsx", ".xls")):
            file_path = os.path.join(UPLOAD_DIR, filename)
            if os.path.isfile(file_path):
                os.remove(file_path)
                deleted_count += 1

    log_activity(user, "EXCEL_DELETE", f"Removed {deleted_count} uploaded file(s) for year {year}")
    return jsonify({
        "message": f"{year} file removed successfully",
        "year": int(year),
        "deleted_count": deleted_count
    })


@app.post("/api/compare")
@jwt_required()
def compare():
    user = current_user()
    data = request.get_json() or {}
    files_by_year = data.get("files", {})
    years = [str(y) for y in (2026, 2027, 2028) if str(y) in files_by_year]
    if len(years) < 2:
        return jsonify({"error": "Upload at least two year files to compare"}), 400

    def index_records(rows):
        result = {}
        for r in rows:
            key = (str(r.get("vendor_id", "")), str(r.get("item_number", "")), str(r.get("product_name", "")).lower())
            result[key] = r
        return result

    indexed = {y: index_records(files_by_year[y].get("records", [])) for y in years}
    base_year = years[0]
    results = []
    for key, base in indexed[base_year].items():
        item = {
    "vendor_id": base.get("vendor_id"),
    "vendor_number": base.get("vendor_id"),
    "vendor_name": base.get("vendor_name"),
    "item_number": base.get("item_number"),
    "product_name": base.get("product_name"),
    "values": {},
    "changes": {}
}
        for y in years:
            rec = indexed[y].get(key)
            item["values"][y] = rec.get("period1_purchase") if rec else None
        for prev, curr in zip(years, years[1:]):
            a, b = item["values"].get(prev), item["values"].get(curr)
            delta = round(a - b, 2) if a is not None and b is not None else None
            item["changes"][f"{prev}_{curr}"] = delta
        results.append(item)

    # Summaries are based on consecutive-year item changes.
    changes = [v for r in results for v in r["changes"].values() if v is not None]
    summary = {
        "items": len(results),
        "vendors": len(set(r["vendor_id"] for r in results)),
        "saving": round(sum(v for v in changes if v > 0), 2),
        "loss": round(abs(sum(v for v in changes if v < 0)), 2),
        "compared_years": [int(y) for y in years],
    }
    vendor_totals = {}
    for r in results:
        vid = r["vendor_id"]
        v = vendor_totals.setdefault(vid, {"vendor_id": vid, "vendor_name": r["vendor_name"], "saving": 0, "loss": 0})
        for change in r["changes"].values():
            if change is not None:
                if change >= 0: v["saving"] += change
                else: v["loss"] += abs(change)
    top20 = sorted(vendor_totals.values(), key=lambda x: x["saving"] - x["loss"], reverse=True)[:20]
    log_activity(user, "COMPARISON_RUN", f"Compared years {', '.join(years)}")
    run = ComparisonRun(user_id=user.id, baseline_year=int(years[0]), compare_year=int(years[-1]), result_json=json.dumps(results))
    db.session.add(run); db.session.commit()
    return jsonify({"summary": summary, "results": results, "top20": top20})


@app.get("/api/top20-report")
@jwt_required()
def top20_report():
    """Download the 20 vendors with the highest net savings for the latest comparison."""
    user = current_user()
    run = ComparisonRun.query.filter_by(user_id=user.id).order_by(ComparisonRun.created_at.desc()).first()
    if not run:
        return jsonify({"error": "Run a comparison before downloading Top 20 vendors"}), 404

    results = json.loads(run.result_json)
    vendor_totals = {}
    for row in results:
        vendor_id = row.get("vendor_id")
        vendor = vendor_totals.setdefault(vendor_id, {
            "Vendor No.": vendor_id,
            "Vendor Name": row.get("vendor_name"),
            "Total Saving": 0.0,
            "Extra Cost": 0.0,
        })
        for change in (row.get("changes") or {}).values():
            if change is None:
                continue
            if change >= 0:
                vendor["Total Saving"] += float(change)
            else:
                vendor["Extra Cost"] += abs(float(change))

    ranked = sorted(
        vendor_totals.values(),
        key=lambda item: item["Total Saving"] - item["Extra Cost"],
        reverse=True,
    )[:20]
    rows = []
    for rank, vendor in enumerate(ranked, start=1):
        rows.append({
            "Rank": rank,
            **vendor,
            "Net Saving": round(vendor["Total Saving"] - vendor["Extra Cost"], 2),
        })

    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        pd.DataFrame(rows, columns=["Rank", "Vendor No.", "Vendor Name", "Total Saving", "Extra Cost", "Net Saving"]).to_excel(
            writer, index=False, sheet_name="Top 20 Vendors"
        )
    output.seek(0)
    log_activity(user, "TOP20_VENDOR_REPORT", "Downloaded Top 20 vendor report")
    return send_file(
        output,
        as_attachment=True,
        download_name="top_20_vendors.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@app.get("/api/history")
@jwt_required()
def history():
    user = current_user()
    q = Activity.query.order_by(Activity.created_at.desc())
    if user.role != "admin":
        q = q.filter_by(user_id=user.id)
    rows = q.limit(500).all()
    return jsonify([{"id": x.id, "user_email": x.user_email, "action": x.action,
                     "details": x.details, "created_at": x.created_at.isoformat()} for x in rows])

@app.get("/api/admin/users")
@admin_required
def admin_users():
    users = User.query.order_by(User.created_at.desc()).all()
    return jsonify([{"id": u.id, "name": u.name, "email": u.email, "role": u.role} for u in users])

@app.get("/api/report")
@jwt_required()
def report():
    user = current_user()
    run = ComparisonRun.query.filter_by(user_id=user.id).order_by(ComparisonRun.created_at.desc()).first()
    if not run:
        return jsonify({"error": "Run a comparison first"}), 404
    rows = json.loads(run.result_json)
    flat = []
    for r in rows:
        line = {"Vendor ID": r["vendor_id"], "Vendor": r["vendor_name"], "Item Number": r["item_number"], "Product": r["product_name"]}
        for year, value in r["values"].items(): line[f"Purchase {year}"] = value
        for pair, value in r["changes"].items(): line[f"Saving/Loss {pair}"] = value
        flat.append(line)
    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        pd.DataFrame(flat).to_excel(writer, index=False, sheet_name="Comparison")
    output.seek(0)
    log_activity(user, "REPORT_DOWNLOAD", "Downloaded comparison report")
    return send_file(output, as_attachment=True, download_name="purchase_price_comparison.xlsx",
                     mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

with app.app_context():
    db.create_all()
    admin_email = os.getenv("ADMIN_EMAIL", "admin@example.com").lower()
    admin_password = os.getenv("ADMIN_PASSWORD", "ChangeMe123!")
    if not User.query.filter_by(email=admin_email).first():
        admin = User(name="Administrator", email=admin_email,
                     password_hash=bcrypt.generate_password_hash(admin_password).decode(), role="admin")
        db.session.add(admin); db.session.commit()


@app.delete("/api/history/<int:history_id>")
@jwt_required()
def delete_history(history_id):
    user = current_user()
    record = Activity.query.get(history_id)

    if not record:
        return jsonify({"error": "History record not found"}), 404

    # Normal user can delete only their own history.
    if user.role != "admin" and record.user_id != user.id:
        return jsonify({"error": "You cannot delete this record"}), 403

    db.session.delete(record)
    db.session.commit()

    return jsonify({"message": "History deleted successfully"})


@app.delete("/api/history")
@jwt_required()
def clear_history():
    user = current_user()

    query = Activity.query

    # Admin clears everyone's history.
    # Normal user clears only their own history.
    if user.role != "admin":
        query = query.filter_by(user_id=user.id)

    deleted_count = query.delete(synchronize_session=False)
    db.session.commit()

    return jsonify({
        "message": "History cleared successfully",
        "deleted_count": deleted_count
    })
if __name__ == "__main__":
    app.run(debug=True, port=5000)
