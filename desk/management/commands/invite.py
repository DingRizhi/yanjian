import secrets
from datetime import timedelta
from hashlib import sha256
from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from desk.models import Invite


def issue(admin=False):
    code = secrets.token_urlsafe(24)
    Invite.objects.create(
        digest=sha256(code.encode()).hexdigest(),
        expires=timezone.now() + timedelta(days=7),
        admin=admin,
    )
    return code


class Command(BaseCommand):
    help = "生成一次性注册邀请码，七天有效"

    def add_arguments(self, parser):
        parser.add_argument("--first-admin", action="store_true")

    def handle(self, *args, **options):
        admin = options["first_admin"]
        if admin and User.objects.filter(is_staff=True).exists():
            raise CommandError("已有管理员")
        self.stdout.write(issue(admin))
