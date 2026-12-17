"""Per-user queue controls. A pause affects dispatch, including future arrivals."""

from django.db import transaction
from django.db.models import Case, Count, When, Value, Q
from django.utils import timezone

from .models import Job, Match, QueuePause

STATES = ("running", "failed", "paused", "queued", "done")
PAGE_SIZE = 25


def visible_jobs(user):
    return Job.objects.filter(
        owner=user, paper__trashed_at__isnull=True, state__in=STATES
    )


def dispatchable():
    pauses = QueuePause.objects.all()
    return Job.objects.filter(state="queued").exclude(
        Q(
            kind="download",
            owner_id__in=pauses.filter(scope="download").values("owner_id"),
        )
        | (
            ~Q(kind="download")
            & Q(owner_id__in=pauses.filter(scope="background").values("owner_id"))
        )
    )


def scoped(user, scope):
    jobs = visible_jobs(user)
    if scope == "download":
        return jobs.filter(kind="download")
    if scope == "background":
        return jobs.exclude(kind="download")
    raise ValueError("请指定任务队列")


def job_list(user, d):
    scope = d.get("scope")
    jobs = scoped(user, scope)
    state = d.get("state", "all")
    counts = dict.fromkeys(STATES, 0)
    counts.update(dict(jobs.order_by().values_list("state").annotate(n=Count("id"))))
    counts["all"] = sum(counts.values())
    if state not in counts:
        raise ValueError("未知任务状态")
    if state != "all":
        jobs = jobs.filter(state=state)
    page = min(
        max(1, int(d.get("page", 1))),
        max(1, (counts[state] + PAGE_SIZE - 1) // PAGE_SIZE),
    )
    start = (page - 1) * PAGE_SIZE
    order = Case(*(When(state=s, then=Value(i)) for i, s in enumerate(STATES)))
    rows = jobs.order_by(order, "-updated", "-id").values(
        "id",
        "kind",
        "state",
        "info",
        "model",
        "tokens",
        "created",
        "paper_id",
        "feed_id",
        "paper__title",
        "feed__name",
    )[start : start + PAGE_SIZE]
    return dict(
        counts=counts,
        paused=QueuePause.objects.filter(owner=user, scope=scope).exists(),
        page=page,
        size=PAGE_SIZE,
        rows=list(rows),
    )


def remove_job(job):
    if job.state == "running":
        raise ValueError("任务正在进行，请待本次请求结束后删除记录")
    if job.kind == "screen":
        # Otherwise a deleted, unscored task would be backfilled by the next sync.
        Match.objects.filter(
            paper_id=job.paper_id, feed_id=job.feed_id, rating="待确认", reason=""
        ).update(reason="已移除筛选任务")
    if job.kind == "sync" and job.state in ("queued", "paused"):
        # Skip today's scheduled run, leaving manual sync and future dates available.
        Job.objects.filter(pk=job.pk).update(
            state="cancelled", updated=timezone.now(), info=""
        )
    else:
        job.delete()


def retry_failed(jobs):
    # One logical task may have several failed attempts from older releases.
    ids = []
    seen = set()
    for j in jobs.filter(state="failed").order_by("-id"):
        key = (j.kind, j.paper_id, j.feed_id)
        if key in seen:
            continue
        seen.add(key)
        related = Job.objects.filter(
            owner_id=j.owner_id, kind=j.kind, paper_id=j.paper_id, feed_id=j.feed_id
        )
        if related.filter(
            Q(state__in=["queued", "running", "paused"]) | Q(id__gt=j.id)
        ).exists():
            continue
        ids.append(j.pk)
    if not ids:
        raise ValueError("没有可重试的失败任务，已有后续任务的记录会跳过")
    return jobs.filter(pk__in=ids, state="failed").update(
        state="queued", info="", tokens=0, model="", updated=timezone.now()
    )


@transaction.atomic
def control(user, d):
    scope = d.get("scope")
    jobs = scoped(user, scope)
    op = d.get("op")
    if op == "pause_queue":
        QueuePause.objects.get_or_create(owner=user, scope=scope)
    elif op == "resume_queue":
        QueuePause.objects.filter(owner=user, scope=scope).delete()
    elif op == "retry_failed":
        return {"count": retry_failed(jobs)}
    elif op == "clear_done":
        if d.get("confirmed") is not True:
            raise ValueError("请确认清理已完成记录")
        return {"count": jobs.filter(state="done").delete()[0]}
    else:
        job = jobs.get(id=d["id"])
        if op == "delete":
            if d.get("confirmed") is not True or job.state != d.get("state"):
                raise ValueError("任务状态已变化，请刷新后确认删除")
            remove_job(job)
        elif op == "retry":
            return {"count": retry_failed(jobs.filter(pk=job.pk))}
        elif (op, job.state) in (("pause", "queued"), ("resume", "paused")):
            job.state = "paused" if op == "pause" else "queued"
            job.save(update_fields=["state", "updated"])
        else:
            raise ValueError("当前状态无法执行此操作，请刷新后重试")
    return {}
