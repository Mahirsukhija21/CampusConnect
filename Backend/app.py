import os
from uuid import UUID

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from postgrest import APIError
from supabase import Client, create_client

load_dotenv()

app = Flask(__name__)

# Public API: browsers on any origin can call these endpoints.
@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return response


@app.route("/api/<path:_path>", methods=["OPTIONS"])
def api_preflight(_path):
    return ("", 204)


supabase_url = os.environ.get("SUPABASE_URL")
supabase_key = os.environ.get("SUPABASE_PUBLISHABLE_KEY")
supabase: Client | None = (
    create_client(supabase_url, supabase_key) if supabase_url and supabase_key else None
)


def db_error(error):
    """Return a stable JSON error without exposing provider internals."""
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


@app.get("/")
def index():
    return jsonify({"message": "CampusConnect API", "endpoints": [
        "GET /api/events",
        "GET /api/events/<id>",
        "POST /api/registrations",
        "GET /api/me/registrations?user_id=<uuid>",
        "GET /api/events/<id>/registrations",
    ]})


@app.get("/api/events")
def list_events():
    client, error_response = db_client()
    if error_response:
        return error_response
    try:
        result = client.table("events").select("*").execute()
        return jsonify(result.data)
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
        return jsonify(result.data[0])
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
        event_result = client.table("events").select("id,capacity,status").eq("id", event_id).limit(1).execute()
        if not event_result.data:
            return jsonify({"error": "Event not found"}), 404
        event = event_result.data[0]

        existing = client.table("registrations").select("id").eq("event_id", event_id).eq("user_id", user_id).limit(1).execute()
        if existing.data:
            return jsonify({"error": "User is already registered for this event"}), 409

        capacity = event.get("capacity")
        if capacity is not None:
            count_result = client.table("registrations").select("id", count="exact").eq("event_id", event_id).execute()
            if (count_result.count or 0) >= capacity:
                return jsonify({"error": "Event is at capacity"}), 409

        created = client.table("registrations").insert({"event_id": event_id, "user_id": user_id}).execute()
        if not created.data:
            return jsonify({"error": "Registration could not be created"}), 500
        return jsonify(created.data[0]), 201
    except APIError as error:
        message = getattr(error, "message", "")
        if "duplicate" in message.lower() or "unique" in message.lower():
            return jsonify({"error": "User is already registered for this event"}), 409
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
        event_result = client.table("events").select("id").eq("id", event_id).limit(1).execute()
        if not event_result.data:
            return jsonify({"error": "Event not found"}), 404
        result = client.table("registrations").select("id,event_id,user_id,created_at,users(id,email,role)").eq("event_id", event_id).execute()
        return jsonify(result.data)
    except APIError as error:
        return db_error(error)


if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true")
