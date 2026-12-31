# CampusConnect

Flask API backed by Supabase. The Render service definition is in `render.yaml`.
The React and Vite client is in `frontend/` and uses the Flask API for all
event, profile, registration, and roster data.

## Run locally

From `Backend/`, create and activate a Python 3.11 virtual environment, then run:

```sh
pip install -r requirements.txt
```

Copy `.env.example` to `.env`, fill in the Supabase project URL and publishable key, then start the development server:

```sh
python app.py
```

The API is available at `http://127.0.0.1:5000/`.

## API routes

- `GET /api/events`
- `GET /api/events/<event_id>`
- `POST /api/registrations` with JSON `{ "event_id": "<uuid>", "user_id": "<uuid>" }`
- `GET /api/me/registrations?user_id=<uuid>`
- `GET /api/events/<event_id>/registrations`
- `GET /api/users?role=student|organizer`
- `POST /api/events`
- `PATCH /api/events/<event_id>`
- `DELETE /api/events/<event_id>`
- `DELETE /api/registrations` with JSON `{ "event_id": "<uuid>", "user_id": "<uuid>" }`

These routes are intentionally public and CORS accepts any origin. The `user_id` parameter identifies which database rows to return; it does not verify a caller's identity. Do not put sensitive user data in these tables while the API is public.

## Deploy on Render

1. Push this repository to GitHub.
2. In Render, create or update a Blueprint from the repository root, where `render.yaml` is located. It defines the Flask API and the React static site (`campusconnect-web`).
3. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` when prompted, or add them in the service environment settings.
4. Deploy. Render builds the API from `Backend/requirements.txt` and the frontend from `frontend/`; the Blueprint points the frontend at `https://campusconnect-r6pe.onrender.com`.

The Supabase publishable key is intended for client access. Supabase table permissions and Row Level Security still apply: configure policies for the `anon` role to permit the operations this public API needs. Avoid using a service-role key in this public service because it bypasses those protections.

## Run the frontend

```sh
cd frontend
npm install
copy .env.example .env
npm run dev
```

Set `VITE_API_BASE_URL` in `frontend/.env` to the Flask API origin. The client
refreshes data every 12 seconds and when its tab regains focus.

## Atomic seat reservations

Before enabling registration writes, run `Backend/migrations/001_atomic_registration.sql`
once in the Supabase SQL Editor. It creates the `register_for_event` RPC that
locks an event row while checking status, duplicates, and capacity, preventing
two simultaneous requests from claiming the last seat. Existing tables and
columns are unchanged. Registration writes return an error until this function
is installed.
