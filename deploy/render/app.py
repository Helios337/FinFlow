"""The FinFlow API plus the built dashboard, served by one process."""

from pathlib import Path

from anyio import to_thread
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from backend.main import app

WEB = Path(__file__).resolve().parents[2] / "web"


class Dashboard(StaticFiles):
    """Static files, with client-side routes falling back to the app shell."""

    async def get_response(self, path, scope):
        try:
            response = await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code != 404 or path.startswith(("api/", "assets/")):
                raise
            response = await super().get_response("index.html", scope)
        # Hashed assets never change; the shell must be rechecked after a deploy.
        response.headers["Cache-Control"] = (
            "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"
        )
        return response


@app.middleware("http")
async def limit_database_work(request, call_next):
    """Queue bursts of visitors instead of opening a slow new connection for each."""
    to_thread.current_default_thread_limiter().total_tokens = 4
    return await call_next(request)


app.add_middleware(GZipMiddleware, minimum_size=1000)
app.mount("/", Dashboard(directory=WEB, html=True), name="dashboard")
