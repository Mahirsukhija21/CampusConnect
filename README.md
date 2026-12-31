# CampusConnect API

Flask API backed by Supabase. The Render service definition is in `render.yaml`.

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

These routes are intentionally public and CORS accepts any origin. The `user_id` parameter identifies which database rows to return; it does not verify a caller's identity. Do not put sensitive user data in these tables while the API is public.

## Deploy on Render

1. Push this repository to GitHub.
2. In Render, create a Blueprint from the repository root, where `render.yaml` is located.
3. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` when prompted, or add them in the service environment settings.
4. Deploy. Render builds from `Backend/requirements.txt` and starts `gunicorn app:app` from `Backend/`.

The Supabase publishable key is intended for client access. Supabase table permissions and Row Level Security still apply: configure policies for the `anon` role to permit the operations this public API needs. Avoid using a service-role key in this public service because it bypasses those protections.