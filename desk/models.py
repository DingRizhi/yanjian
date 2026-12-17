from django.db import models
from django.contrib.auth.models import User
from django.utils import timezone


class Owned(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    class Meta:
        abstract = True


class Invite(models.Model):
    issuer = models.ForeignKey(
        User, null=True, related_name="issued_invites", on_delete=models.CASCADE
    )
    used_by = models.ForeignKey(
        User, null=True, related_name="+", on_delete=models.SET_NULL
    )
    created = models.DateTimeField(default=timezone.now)
    used_at = models.DateTimeField(null=True)
    encrypted_code = models.TextField(blank=True)
    suffix = models.CharField(max_length=4, blank=True)
    digest = models.CharField(max_length=64, unique=True)
    expires = models.DateTimeField()
    admin = models.BooleanField(default=False)


class Folder(Owned):
    name = models.CharField(max_length=80)
    parent = models.ForeignKey("self", null=True, on_delete=models.SET_NULL)


class Provider(Owned):
    name = models.CharField(max_length=80)
    url = models.TextField()
    key = models.TextField()
    model = models.CharField(max_length=160)


class Binding(Owned):
    task = models.CharField(max_length=32)
    provider = models.ForeignKey(Provider, on_delete=models.CASCADE)
    prompt = models.TextField(blank=True)

    class Meta:
        unique_together = ("owner", "task")


class TranslationPreference(models.Model):
    auto_download = models.BooleanField(default=False)
    owner = models.OneToOneField(User, on_delete=models.CASCADE)
    mode = models.CharField(
        max_length=12,
        default="off",
        choices=[
            ("off", "关闭"),
            ("all", "检索后立即翻译"),
            ("filtered", "筛选后翻译"),
        ],
    )

    @classmethod
    def for_user(cls, user):
        return (
            cls.objects.filter(owner=user).values_list("mode", flat=True).first()
            or "off"
        )


class Feed(Owned):
    name = models.CharField(max_length=100)
    query = models.TextField()
    sources = models.JSONField(default=list)
    filters = models.JSONField(default=dict)
    criteria = models.TextField(blank=True)
    hour = models.PositiveSmallIntegerField(default=8)
    enabled = models.BooleanField(default=True)
    last = models.DateTimeField(null=True)
    note = models.TextField(blank=True)


class Paper(Owned):
    pinned_at = models.DateTimeField(null=True, blank=True)
    caption_zh = models.TextField(blank=True)
    automatic_file = models.BooleanField(default=False)
    trashed_at = models.DateTimeField(null=True, blank=True, db_index=True)
    restored = models.BooleanField(default=False)

    @classmethod
    def unhandled(cls, user):
        return cls.objects.filter(
            owner=user,
            trashed_at=None,
            restored=False,
            inbox=True,
            pinned_at=None,
            star=False,
            score=0,
            notes="",
            status="待读",
            opened=None,
            folders__isnull=True,
        ).filter(models.Q(file="") | models.Q(automatic_file=True))

    uid = models.TextField()
    title = models.TextField()
    zh = models.TextField(blank=True)
    authors = models.TextField(blank=True)
    abstract = models.TextField(blank=True)
    translation = models.TextField(blank=True)
    summary = models.CharField(max_length=100, blank=True)
    source = models.TextField(blank=True)
    published = models.BooleanField(default=False)
    venue = models.JSONField(default=dict, blank=True)
    ranks = models.JSONField(default=list)
    date = models.CharField(max_length=20, blank=True)
    doi = models.TextField(blank=True)
    url = models.TextField(blank=True)
    pdf = models.TextField(blank=True)
    file = models.FileField(upload_to="pdf/%Y/%m/", blank=True)
    folders = models.ManyToManyField(Folder)
    status = models.CharField(default="待读", max_length=8)
    score = models.PositiveSmallIntegerField(default=0)
    star = models.BooleanField(default=False)
    inbox = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    opened = models.DateTimeField(null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("owner", "uid")
        constraints = [
            models.CheckConstraint(
                condition=models.Q(score__lte=5), name="paper_score_at_most_five"
            )
        ]


class PaperKey(Owned):
    # A NULL reference marks an explicit permanent deletion. Expiry cascades instead.
    paper = models.ForeignKey(Paper, null=True, on_delete=models.CASCADE)
    digest = models.CharField(max_length=64)

    class Meta:
        unique_together = ("owner", "digest")


class Match(models.Model):
    received = models.DateTimeField(default=timezone.now)
    paper = models.ForeignKey(Paper, on_delete=models.CASCADE)
    feed = models.ForeignKey(Feed, on_delete=models.CASCADE)
    rating = models.CharField(max_length=20, default="待确认")
    reason = models.TextField(blank=True)

    class Meta:
        unique_together = ("paper", "feed")


class ExpiredMatch(models.Model):
    feed = models.ForeignKey(Feed, on_delete=models.CASCADE)
    uid = models.TextField()

    class Meta:
        unique_together = ("feed", "uid")


class QueuePause(Owned):
    scope = models.CharField(max_length=12)

    class Meta:
        unique_together = ("owner", "scope")


class Job(Owned):
    kind = models.CharField(max_length=24)
    fill_only = models.BooleanField(default=False)
    paper = models.ForeignKey(Paper, null=True, on_delete=models.CASCADE)
    feed = models.ForeignKey(Feed, null=True, on_delete=models.CASCADE)
    state = models.CharField(max_length=12, default="queued", db_index=True)
    info = models.TextField(blank=True)
    model = models.TextField(blank=True)
    tokens = models.IntegerField(default=0)
    created = models.DateTimeField(default=timezone.now)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-id"]
