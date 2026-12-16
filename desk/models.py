from django.db import models
from django.contrib.auth.models import User
from django.utils import timezone


class Owned(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE)

    class Meta:
        abstract = True


class Invite(models.Model):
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
    uid = models.TextField()
    title = models.TextField()
    zh = models.TextField(blank=True)
    authors = models.TextField(blank=True)
    abstract = models.TextField(blank=True)
    translation = models.TextField(blank=True)
    summary = models.CharField(max_length=100, blank=True)
    source = models.TextField(blank=True)
    published = models.BooleanField(default=False)
    ranks = models.JSONField(default=list)
    date = models.CharField(max_length=20, blank=True)
    doi = models.TextField(blank=True)
    url = models.TextField(blank=True)
    pdf = models.TextField(blank=True)
    file = models.FileField(upload_to="pdf/%Y/%m/", blank=True)
    folders = models.ManyToManyField(Folder)
    status = models.CharField(default="待读", max_length=8)
    star = models.BooleanField(default=False)
    inbox = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    opened = models.DateTimeField(null=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ("owner", "uid")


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


class Job(Owned):
    kind = models.CharField(max_length=24)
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
