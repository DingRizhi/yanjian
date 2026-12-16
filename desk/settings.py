import os
import secrets
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
DATA = Path(os.getenv("YANJIAN_DATA", BASE / "data")).resolve()
DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
secret = DATA / "secret"
if not secret.exists():
    with secret.open("x") as f:
        f.write(secrets.token_urlsafe(64))
SECRET_KEY = secret.read_text().strip()
ALLOWED_HOSTS = os.getenv("YANJIAN_HOSTS", "localhost,127.0.0.1").split(",")
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "desk",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "desk.views"
WHITENOISE_ROOT = BASE / "dist"
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": DATA / "db.sqlite3",
        "OPTIONS": {
            "timeout": 20,
            "transaction_mode": "IMMEDIATE",
            "init_command": "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;",
        },
    }
}
TIME_ZONE = "Asia/Shanghai"
USE_TZ = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
MEDIA_ROOT = DATA / "files"
SESSION_COOKIE_NAME = "yanjian_session"
CSRF_COOKIE_NAME = "yanjian_csrf"
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 14 * 86400
SECURE_REFERRER_POLICY = "same-origin"
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = os.getenv("YANJIAN_HTTPS") == "1"
LOCAL_MODEL_URL = os.getenv("YANJIAN_LOCAL_MODEL", "").rstrip("/")
LOCAL_OLLAMA_MODEL = os.getenv("YANJIAN_OLLAMA_MODEL", "").strip()
FILE_UPLOAD_PERMISSIONS = 0o600
MODEL_PROXY = os.getenv("YANJIAN_MODEL_PROXY", "")
MODEL_PROXY_HOSTS = set(os.getenv("YANJIAN_MODEL_PROXY_HOSTS", "").lower().split(","))
