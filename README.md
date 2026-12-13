# CareNote AI

A lightweight clinical documentation app with a FastAPI backend and responsive vanilla JavaScript frontend. It organizes clinician-provided notes only; it does not diagnose or recommend treatment.

## Run locally

1. Install Python 3.11+.
2. In this folder, run `python -m venv .venv` and activate it.
3. Install dependencies: `pip install -r backend/requirements.txt`.
4. Copy `.env.example` to `.env` and set a long `SECRET_KEY`.
5. Start the API and static website: `python -m uvicorn backend.app.main:app --reload`.
6. Open http://127.0.0.1:8000. API docs are at `/docs`.

## Public browser demo

Enable GitHub Pages in the repository settings with **Build and deployment → Source: GitHub Actions**. After that one-time setup, every push to `main` publishes the static frontend using `.github/workflows/pages.yml`. The site URL is `https://ayushpathak119.github.io/CWS_Ai_care/`.

On the hosted static site, CareNote opens in **Browser demo mode**. Create a demo account to try patient management, timelines, note drafts, review, and print-to-PDF. Demo records stay in that browser's local storage. This mode is not secure and must never be used with real patient data. GitHub Pages serves static files; it does not run the FastAPI backend or PostgreSQL database. A real multi-user deployment requires hosting the API and database separately and connecting the frontend to that service.

The repository also includes `netlify.toml` for optional Netlify hosting. It publishes `frontend/`; upload the contents of that folder for a manual deploy.

SQLite is used by default for a zero-setup local demonstration. Set `DATABASE_URL` to a PostgreSQL SQLAlchemy URL for PostgreSQL. `docker compose up --build` starts the app with PostgreSQL. Database tables are created on startup; production deployments should use a migration tool and a managed database. AI generation requires an `OPENAI_API_KEY`; without it, the API labels its conservative extraction mode as demonstration mode. Never use demo storage for real patient data.

## Scope and safety

Authentication uses hashed passwords and JWT bearer tokens. This starter is suitable for local demonstration, not production clinical use: it needs security review, HTTPS, operational controls, audited migrations, and a compliant hosting environment before handling real patient data. PDF export is browser print-to-PDF. No diagnosis or treatment recommendations are generated.
