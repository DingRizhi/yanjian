import secrets
from datetime import timedelta
from hashlib import sha256
from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from django.db import transaction
from desk.models import Invite
from desk.network import cipher

INVITE_LIMIT = 3


@transaction.atomic
def issue(admin=False, issuer=None):
    now = timezone.now()
    if issuer:
        User.objects.select_for_update().get(pk=issuer.pk)
        if (
            Invite.objects.filter(issuer=issuer, used_at=None, expires__gt=now).count()
            >= INVITE_LIMIT
        ):
            raise ValueError("已有 3 个未使用的邀请码，使用或过期后可再生成")
    code = secrets.token_urlsafe(24)
    Invite.objects.create(
        issuer=issuer,
        encrypted_code=cipher.encrypt(code.encode()).decode() if issuer else "",
        suffix=code[-4:],
        digest=sha256(code.encode()).hexdigest(),
        expires=now + timedelta(days=7),
        admin=admin,
    )
    return code


@transaction.atomic
def resolve_legacy(user, pk, code=None):
    invite = Invite.objects.select_for_update().get(
        pk=pk,
        issuer=user,
        admin=False,
        encrypted_code="",
        used_at=None,
        expires__gt=timezone.now(),
    )
    if code is None:
        code = secrets.token_urlsafe(24)
        invite.digest = sha256(code.encode()).hexdigest()
    elif not secrets.compare_digest(invite.digest, sha256(code.encode()).hexdigest()):
        raise ValueError("原码与这条记录不匹配，请核对后再试。旧码仍有效。")
    invite.encrypted_code = cipher.encrypt(code.encode()).decode()
    invite.suffix = code[-4:]
    invite.save(update_fields=["digest", "encrypted_code", "suffix"])


def history(user):
    now = timezone.now()
    rows = []
    for item in (
        Invite.objects.filter(issuer=user)
        .select_related("used_by")
        .order_by("-created", "-pk")
    ):
        status = (
            "used" if item.used_at else "expired" if item.expires <= now else "active"
        )
        code = (
            cipher.decrypt(item.encrypted_code.encode()).decode()
            if item.encrypted_code
            else ""
        )
        rows.append(
            dict(
                id=item.pk,
                code=code,
                suffix=item.suffix,
                status=status,
                created=item.created,
                expires=item.expires,
                used_at=item.used_at,
                username=item.used_by.username if item.used_by_id else "",
            )
        )
    return dict(limit=INVITE_LIMIT, invites=rows)


class Command(BaseCommand):
    help = "生成一次性注册邀请码，七天有效"

    def add_arguments(self, parser):
        parser.add_argument("--first-admin", action="store_true")

    def handle(self, *args, **options):
        admin = options["first_admin"]
        if admin and User.objects.filter(is_staff=True).exists():
            raise CommandError("已有管理员")
        self.stdout.write(issue(admin))
