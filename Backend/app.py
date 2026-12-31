import os
from uuid import UUID

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client

load_dotenv()
app = Flask(__name__)
supabase_url = os.environ.get("SUPABASE_URL")
supabase_key = os.environ.get("SUPABASE_PUBLISHABLE_KEY")
supabase: Client | None = create_client(supabase_url, supabase_key) if supabase_url and supabase_key else None


@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return response


@app.route("/api/<path:_path>", methods=["OPTIONS"])
def api_preflight(_path):
    return "", 204


def db_error(error):
    return jsonify({"error": "Database request failed", "details": getattr(error, "message", str(error))}), 500


def valid_uuid(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        return None


def db_client():
    if supabase is None:
        return None, (jsonify({"error": "Database is not configured"}), 503)
    return supabase, None


def registration_count(client, event_id):
    result = client.table("registrations").select("id", count="exact").eq("event_id", event_id).execute()
    return result.count or 0


@app.get("/")
def index():
    return jsonify({"message": "CampusConnect API", "endpoints": [
        "GET /api/events", "GET /api/events/<id>",
        "GET /api/users?role=student|organizer",
        "POST /api/events", "PATCH /api/events/<id>", "DELETE /api/events/<id>",
        "POST /api/registrations", "DELETE /api/registrations",
        "GET /api/me/registrations?user_id=<uuid>",
        "GET /api/events/<id>/registrations",
    ]})


@app.get("/api/users")
def list_users():
    role = request.args.get("role", "").strip().lower()
    if role and role not in ("student", "organizer"):
        return jsonify({"error": "role must be student or organizer"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        query = client.table("users").select("id,email,role").order("email")
        if role:
            query = query.eq("role", role)
        return jsonify(query.execute().data)
    except APIError as error:
        return db_error(error)


@app.get("/api/events")
def list_events():
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        events = client.table("events").select("*").execute().data
        for event in events:
            event["registration_count"] = registration_count(client, event["id"])
        return jsonify(events)
    except APIError as error:
        return db_error(error)


@app.get("/api/events/<event_id>")
def get_event(event_id):
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "Invalid event id"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        result = client.table("events").select("*").eq("id", event_id).limit(1).execute()
        if not result.data:
            return jsonify({"error": "Event not found"}), 404
        event = result.data[0]
        event["registration_count"] = registration_count(client, event_id)
        return jsonify(event)
    except APIError as error:
        return db_error(error)


@app.post("/api/events")
def create_event():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object"}), 400
    title = str(payload.get("title", "")).strip()
    organizer_id = valid_uuid(payload.get("organizer_id"))
    try:
        capacity = int(payload.get("capacity"))
    except (TypeError, ValueError):
        capacity = 0
    if not title:
        return jsonify({"error": "Event title is required"}), 400
    if not organizer_id:
        return jsonify({"error": "A valid organizer_id is required"}), 400
    if capacity < 1:
        return jsonify({"error": "Capacity must be at least 1"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        result = client.table("events").insert({
            "title": title, "capacity": capacity, "status": "open", "organizer_id": organizer_id,
        }).execute()
        if not result.data:
            return jsonify({"error": "Event could not be created"}), 500
        event = result.data[0]
        event["registration_count"] = 0
        return jsonify(event), 201
    except APIError as error:
        return db_error(error)


@app.patch("/api/events/<event_id>")
def update_event(event_id):
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "Invalid event id"}), 400
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not payload:
        return jsonify({"error": "Request body must contain event changes"}), 400
    updates = {}
    if "title" in payload:
        title = str(payload.get("title", "")).strip()
        if not title:
            return jsonify({"error": "Event title is required"}), 400
        updates["title"] = title
    if "status" in payload:
        status = str(payload["status"]).strip().lower()
        if status not in ("open", "active", "closed"):
            return jsonify({"error": "Status must be open or closed"}), 400
        updates["status"] = "closed" if status == "closed" else "open"
    if "capacity" in payload:
        try:
            capacity = int(payload["capacity"])
        except (TypeError, ValueError):
            capacity = 0
        if capacity < 1:
            return jsonify({"error": "Capacity must be at least 1"}), 400
        updates["capacity"] = capacity
    if not updates:
        return jsonify({"error": "No supported event fields were provided"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        current = client.table("events").select("id").eq("id", event_id).limit(1).execute()
        if not current.data:
            return jsonify({"error": "Event not found"}), 404
        if "capacity" in updates:
            count = registration_count(client, event_id)
            if updates["capacity"] < count:
                return jsonify({"error": "Capacity cannot be lower than registrations", "registration_count": count}), 409
        client.table("events").update(updates).eq("id", event_id).execute()
        result = client.table("events").select("*").eq("id", event_id).limit(1).execute()
        if not result.data:
            return jsonify({"error": "Event update was not saved"}), 409
        event = result.data[0]
        event["registration_count"] = registration_count(client, event_id)
        return jsonify(event)
    except APIError as error:
        return db_error(error)


@app.delete("/api/events/<event_id>")
def delete_event(event_id):
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "Invalid event id"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        current = client.table("events").select("id").eq("id", event_id).limit(1).execute()
        if not current.data:
            return jsonify({"error": "Event not found"}), 404
        client.table("events").delete().eq("id", event_id).execute()
        return jsonify({"deleted": True, "id": event_id})
    except APIError as error:
        return db_error(error)


@app.post("/api/registrations")
def create_registration():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object"}), 400
    event_id = valid_uuid(payload.get("event_id"))
    user_id = valid_uuid(payload.get("user_id"))
    if not event_id or not user_id:
        return jsonify({"error": "Valid event_id and user_id are required"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        result = client.rpc("register_for_event", {
            "p_event_id": event_id, "p_user_id": user_id,
        }).execute()
        data = result.data
        if isinstance(data, list) and data:
            data = data[0]
        if not isinstance(data, dict):
            return jsonify({"error": "Registration could not be created"}), 500
        if not data.get("ok"):
            status = 404 if data.get("code") == "event_not_found" else 409
            return jsonify({"error": data.get("error", "Registration was rejected")}), status
        return jsonify(data.get("registration", {})), 201
    except APIError as error:
        if getattr(error, "code", None) == "23505":
            return jsonify({"error": "You are already registered for this event"}), 409
        return db_error(error)


@app.delete("/api/registrations")
def delete_registration():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "Request body must be a JSON object"}), 400
    event_id = valid_uuid(payload.get("event_id"))
    user_id = valid_uuid(payload.get("user_id"))
    if not event_id or not user_id:
        return jsonify({"error": "Valid event_id and user_id are required"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        existing = (
            client.table("registrations").select("id")
            .eq("event_id", event_id).eq("user_id", user_id).limit(1).execute()
        )
        if not existing.data:
            return jsonify({"error": "Registration not found"}), 404
        client.table("registrations").delete().eq("event_id", event_id).eq("user_id", user_id).execute()
        return jsonify({"deleted": True})
    except APIError as error:
        return db_error(error)


@app.get("/api/me/registrations")
def my_registrations():
    user_id = valid_uuid(request.args.get("user_id"))
    if not user_id:
        return jsonify({"error": "A valid user_id query parameter is required"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        result = client.table("registrations").select("*,events(*)").eq("user_id", user_id).execute()
        return jsonify(result.data)
    except APIError as error:
        return db_error(error)


@app.get("/api/events/<event_id>/registrations")
def event_registrations(event_id):
    event_id = valid_uuid(event_id)
    if not event_id:
        return jsonify({"error": "Invalid event id"}), 400
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        event = client.table("events").select("id").eq("id", event_id).limit(1).execute()
        if not event.data:
            return jsonify({"error": "Event not found"}), 404
        result = client.table("registrations").select(
            "id,event_id,user_id,created_at,users(id,email,role)"
        ).eq("event_id", event_id).execute()
        return jsonify(result.data)
    except APIError as error:
        return db_error(error)


if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true")
